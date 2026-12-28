import { db } from '../db.js';
import { normalizeName } from './normalize.js';
import { askGeoCandidates, askWineryInfo } from '../api/ai.js';
import { geocodeWinery, countryCode, asPoint } from '../api/geocode.js';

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

async function fillWineryInfo(winery) {
  const res = await askWineryInfo({
    wineryName: winery.name,
    region: winery.region,
    country: winery.country,
  });
  if (!res.ok) {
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
  console.debug('[winery] паспорт v3 сохранён:', winery.name);
}

const locked = w => !w || w.geoAudit || w.geoStatus === 'manual' || trusted(w);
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
      lat: point.lat, lng: point.lng, geoStatus: 'manual', geoAudit: undefined, needsGeocode: false,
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
  const inputs = JSON.stringify([...new Set(wines.map(x => x.productionAddress).filter(Boolean))].sort());
  if (w.geoVersion === 2 && !w.needsGeocode && w.geoInputs === inputs) return;
  const attempts = (w.geoRetries || 0) + 1;
  let patch;
  try {
    if (!navigator.onLine) throw new Error('offline');
    const point = await geocodeWinery(w, wines, askGeoCandidates);
    patch = { geoVersion: 2, geoInputs: inputs, geoTriedAt: now(), needsGeocode: false, geoRetries: 0 };
    if (point && (!hasPoint(w) || point.geoStatus === 'ok')) Object.assign(patch, point);
    else patch.geoStatus = hasPoint(w) ? 'approximate' : 'manual_needed';
  } catch {
    patch = { needsGeocode: true, geoRetries: attempts, geoTriedAt: now() };
  }
  await db.transaction('rw', db.wineries, db.wines, db.tastings, async () => {
    const current = await db.wineries.get(id);
    if (locked(current) || !(await eligibleWines()).some(x => x.wineryId === id)) return;
    await db.wineries.update(id, { ...patch, updatedAt: now() });
  });
  if (patch.needsGeocode && navigator.onLine && attempts < 3) {
    setTimeout(() => scheduleGeo(id), attempts * 60000);
  }
}

function scheduleGeo(id) {
  if (running.has(id)) return running.get(id);
  const task = locate(id).catch(() => console.warn('[geo] повтор при запуске'))
    .finally(() => running.delete(id));
  running.set(id, task);
  return task;
}

export async function backfillGeocode() {
  if (!navigator.onLine) return;
  const ids = new Set();
  for (const wine of await eligibleWines()) {
    if (wine.wineryId) ids.add(wine.wineryId);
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
