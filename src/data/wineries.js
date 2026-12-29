import { db } from '../db.js';
import { normalizeName } from './normalize.js';
import { askGeoCandidates, askWineryInfo } from '../api/ai.js';
import { geocodeWinery, countryCode, asPoint, pointRank } from '../api/geocode.js';

import { eligibleWines, hasPoint, trusted } from './mapWines.js';

const now = () => new Date().toISOString();

export async function ensureWineryInfo(wine) {
  if (!wine?.wineryName?.trim()) return null;
  const nameNormalized = normalizeName(wine.wineryName);
  const countryKey = c => countryCode(c) || normalizeName(c);
  let created = false;
  const winery = await db.transaction('rw', db.wines, db.wineries, async () => {
    const current = await db.wines.get(wine.id);
    if (!current || current.wineryName !== wine.wineryName || current.country !== wine.country) return;
    const matches = await db.wineries.where('nameNormalized').equals(nameNormalized).toArray();
    const match = matches.find(w => countryKey(w.country) === countryKey(wine.country) &&
      (nameNormalized || w.name === wine.wineryName));
    if (match) {
      if (current.wineryId !== match.id) await db.wines.update(wine.id, { wineryId: match.id, updatedAt: now() });
      return match;
    }
    created = true;
    const ts = now();
    const record = {
      id: crypto.randomUUID(),
      name: wine.wineryName,
      nameNormalized,
      region: wine.region ?? null,
      country: wine.country ?? null,
      lat: null,
      lng: null,
      geoStatus: 'manual_needed',
      aiSummary: null,
      known: false,
      founded: null,
      regionNote: null,
      portfolio: null,
      positioning: null,
      opinion: null,
      locationHint: null,
      infoStatus: 'loading',
      createdAt: ts,
      updatedAt: ts,
    };
    await db.wineries.add(record);
    await db.wines.update(wine.id, { wineryId: record.id, updatedAt: now() });
    return record;
  });
  if (!winery) return null;
  if (created) fillWineryInfo(winery).catch(() => console.warn('[winery] нет справки'));
  scheduleGeo(winery.id);
  return winery;
}

// Восстановленная или прерванная запись loading не означает, что запрос ещё идёт.
const passports = new Map();
export const isPassportLoading = id => passports.has(id);

function fillWineryInfo(winery) {
  if (passports.has(winery.id)) return passports.get(winery.id);
  const task = requestPassport(winery)
    .catch(async () => {
      await db.wineries.update(winery.id, { infoStatus: 'error', updatedAt: now() });
    })
    .finally(() => passports.delete(winery.id));
  passports.set(winery.id, task);
  return task;
}

async function requestPassport(winery) {
  const res = await askWineryInfo({
    wineryName: winery.name,
    region: winery.region,
    country: winery.country,
  });
  if (!res.ok || !res.data) {
    console.warn('[winery] S2 не удался:', res.error);
    await db.wineries.update(winery.id, { infoStatus: 'error', updatedAt: now() });
    return;
  }
  const d = res.data;
  // P22: S2 v3 — полный паспорт хранится как есть (passport), плоские поля
  // остаются для совместимости (WineryBlock, гео, старые экраны)
  await db.wineries.update(winery.id, {
    passport: {
      knownLevel: d.known_level ?? (d.known === true ? 'partial' : 'minimal'),
      identity: d.identity ?? null,
      terroir: d.terroir ?? null,
      vineyard: d.vineyard ?? null,
      cellar: d.cellar ?? null,
      wines: Array.isArray(d.wines) ? d.wines : [],
    },
    infoVersion: 3,
    known: d.known === true,
    founded: typeof d.identity?.founded === 'number' ? d.identity.founded : null,
    regionNote: d.identity?.appellation_zone ?? null,
    positioning: d.positioning ?? null,
    opinion: d.opinion ?? null,
    history: d.history ?? null,
    locationHint: d.location_hint ?? null,
    aiSummary: d.opinion ?? null, // совместимость со старым полем
    infoStatus: 'ready',
    updatedAt: now(),
  });
  if (d.known && d.location_hint) scheduleGeo(winery.id);
}

const locked = w => !w || w.geoStatus === 'manual' || trusted(w);
const unique = list => [...new Set(list.filter(Boolean))].sort();

function geoRequest(w, wines) {
  const regions = unique(wines.map(x => x.region?.trim()));
  const region = regions.length > 1 ? null : regions[0] || w.region;
  const addresses = unique(wines.map(x => x.productionAddress?.trim()));
  const inputs = JSON.stringify([w.name, w.country, region, addresses, w.known && w.locationHint,
    unique(wines.map(x => x.name))]);
  return { inputs, region, addresses };
}
const running = new Map();

export async function confirmLocation(w, candidate) {
  const point = candidate ? asPoint(candidate, candidate.display_name || candidate.name) : w;
  if (!hasPoint(point)) throw new Error('invalid point');
  await db.transaction('rw', db.wineries, async () => {
    const current = await db.wineries.get(w.id);
    if (!current || current.lat !== w.lat || current.lng !== w.lng || current.geoStatus !== w.geoStatus) {
      throw new Error('changed');
    }
    await db.wineries.update(w.id, {
      lat: point.lat, lng: point.lng, geoStatus: 'manual', geoAudit: undefined, geoSuggestion: undefined, needsGeocode: false,
      geoSource: { ...point.geoSource, label: point.geoSource?.label || w.geoAudit?.label || w.region,
        acceptedAt: now(), acceptedApproximation: !candidate }, updatedAt: now(),
    });
  });
}

async function locate(id) {
  const w = await db.wineries.get(id);
  if (locked(w)) return;
  const wines = (await eligibleWines()).filter(x => x.wineryId === id);
  if (!wines.length) return;
  const { inputs, region, addresses } = geoRequest(w, wines);
  // Для красной точки после аудита ищем только по новому адресу, саму метку не двигаем.
  if (w.geoAudit && addresses.length !== 1) {
    if (w.geoSuggestion) await db.wineries.update(id, { geoSuggestion: undefined, geoInputs: undefined });
    return;
  }
  if (w.geoVersion === 3 && !w.needsGeocode && w.geoInputs === inputs) return;
  const attempts = (w.geoRetries || 0) + 1;
  const expiredSuggestion = w.geoSuggestion && !addresses.includes(w.geoSuggestion.geoSource.query);
  let patch;
  try {
    if (!navigator.onLine) throw new Error('offline');
    const point = await geocodeWinery({ ...w, region }, wines, askGeoCandidates);
    patch = { geoVersion: 3, geoInputs: inputs, geoTriedAt: now(), needsGeocode: false, geoRetries: 0 };
    if (w.geoAudit) {
      patch.geoSuggestion = point?.geoSource.precision === 'address' ? point : undefined;
    } else if (point && (!hasPoint(w) || pointRank(point) > pointRank(w) ||
        (inputs !== w.geoInputs && pointRank(point) === pointRank(w)))) {
      Object.assign(patch, point);
    } else {
      patch.geoStatus = hasPoint(w) ? 'approximate' : 'manual_needed';
    }
  } catch {
    patch = { needsGeocode: true, geoRetries: attempts, geoTriedAt: now() };
    if (expiredSuggestion) patch.geoSuggestion = undefined;
  }
  await db.transaction('rw', db.wineries, db.wines, db.tastings, async () => {
    const current = await db.wineries.get(id);
    if (locked(current) || current.geoAudit?.version !== w.geoAudit?.version) return;
    const latest = (await eligibleWines()).filter(x => x.wineryId === id);
    if (!latest.length) return;
    if (geoRequest(current, latest).inputs !== inputs) {
      scheduleGeo(id);
      return;
    }
    await db.wineries.update(id, { ...patch, updatedAt: now() });
  });
  if (patch.needsGeocode && navigator.onLine && attempts < 3) {
    setTimeout(() => scheduleGeo(id), attempts * 60000);
  }
}

function scheduleGeo(id) {
  const pending = running.get(id);
  if (pending) {
    pending.repeat = true;
    return pending.task;
  }
  const state = {};
  state.task = (async () => {
    do {
      state.repeat = false;
      await locate(id);
    } while (state.repeat);
  })().catch(() => console.warn('[geo] повтор при запуске'))
    .finally(() => running.delete(id));
  running.set(id, state);
  return state.task;
}

export async function backfillGeocode() {
  if (!navigator.onLine) return;
  const ids = new Set();
  const existing = new Set(await db.wineries.toCollection().primaryKeys());
  for (const wine of await eligibleWines()) {
    if (wine.wineryId && existing.has(wine.wineryId)) ids.add(wine.wineryId);
    else if (wine.wineryName?.trim()) await ensureWineryInfo(wine);
  }
  for (const id of ids) await scheduleGeo(id);
}

export async function queueWine(wine) {
  if (!wine?.wineryName?.trim()) return;
  if (!wine.wineryId || !await db.wineries.get(wine.wineryId)) await ensureWineryInfo(wine);
  else scheduleGeo(wine.wineryId);
}



// «Обновить справку»: повторный S2 с перезаписью — дообогащение старых записей
export async function refreshWineryInfo(wineryId) {
  const winery = await db.wineries.get(wineryId);
  if (!winery) return;
  await db.wineries.update(wineryId, { infoStatus: 'loading', updatedAt: now() });
  await fillWineryInfo(winery);
}
