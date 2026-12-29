import { db } from '../db.js';
import { getPassport, linkSite } from './winerySites.js';
import { enrichLabel } from './geoLabels.js';
import { askGeoCandidates, askWineryInfo } from '../api/ai.js';
import { geocodeWinery, asPoint, pointRank, searchEvidence } from '../api/geocode.js';

import { eligibleWines, hasPoint, trusted } from './mapWines.js';

const now = () => new Date().toISOString();

export async function loadPassport(id) {
  const root = await getPassport(id);
  if (!root || root.infoStatus !== 'pending' || !navigator.onLine) return;
  await fillWineryInfo(root);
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
  await db.wineries.update(winery.id, { infoStatus: 'loading' });
  const res = await askWineryInfo({
    wineryName: winery.name,
    region: winery.region,
    country: winery.country,
  });
  if (!res.ok || !res.data) {
    console.warn('[winery] S2 не удался:', res.error);
    await db.wineries.update(winery.id, {
      infoStatus: res.error === 'offline' ? 'pending' : 'error', updatedAt: now(),
    });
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
  const evidence = searchEvidence(wines);
  const inputs = JSON.stringify([w.name, w.country, region, evidence, w.known ? w.locationHint || null : null]);
  return { inputs, region, addresses: evidence.addresses };
}

const pointFields = ['lat','lng','geoSource','geoStatus','geoAudit','geoReason'];
function previousPoint(w) {
  return Object.fromEntries(pointFields.map(k => [k, w[k] ?? null]));
}

export async function undoLocation(w) {
  await db.transaction('rw', db.wineries, async () => {
    const current = await db.wineries.get(w.id);
    if (!current?.geoUndo || current.updatedAt !== w.updatedAt) throw new Error('changed');
    const before = current.geoUndo;
    await db.wineries.update(w.id, {
      ...previousPoint(before), geoUndo: null, geoSuggestion: null, needsGeocode: false,
      geoVersion: 4, geoInputs: before.inputs, updatedAt: now(),
    });
  });
}

const running = new Map();

export async function confirmLocation(w, candidate) {
  const point = candidate ? asPoint(candidate, candidate.display_name || candidate.name) : w;
  if (!hasPoint(point)) throw new Error('invalid point');
  await db.transaction('rw', db.wineries, db.wines, db.tastings, async () => {
    const current = await db.wineries.get(w.id);
    if (!current || current.lat !== w.lat || current.lng !== w.lng || current.geoStatus !== w.geoStatus) {
      throw new Error('changed');
    }
    const wines = await siteWines(w.id);
    await db.wineries.update(w.id, {
      geoUndo: { ...previousPoint(current), inputs: geoRequest(current, wines).inputs },
      geoReason: null, lat: point.lat, lng: point.lng, geoStatus: 'manual', geoAudit: undefined, geoSuggestion: undefined, needsGeocode: false,
      geoSource: { ...point.geoSource, label: point.geoSource?.label || w.geoAudit?.label || w.region,
        acceptedAt: now(), acceptedApproximation: !candidate }, updatedAt: now(),
    });
  });
}

const siteWines = async id => (await eligibleWines()).filter(x =>
  x.wineryId === id && !x.sitePending && !x.pendingBackLabel);

async function locate(id, background) {
  const w = await db.wineries.get(id);
  if (locked(w)) return;
  const wines = await siteWines(id);
  if (!wines.length) return;
  const { inputs, region, addresses } = geoRequest(w, wines);
  // Для красной точки после аудита ищем только по новому адресу, саму метку не двигаем.
  if (w.geoAudit && addresses.length !== 1) {
    if (w.geoSuggestion) await db.wineries.update(id, { geoSuggestion: undefined, geoInputs: undefined });
    return;
  }
  if (!w.needsGeocode) {
    if (w.geoVersion === 4 && w.geoInputs === inputs) return;
    if (w.geoVersion === 3 && !wines.some(x => x.geoLabel)) {
      // Не запускать повторный обход старой коллекции из-за формата ключа.
      const legacy = [w.name, w.country, region, addresses, w.known && w.locationHint, unique(wines.map(x => x.name))];
      if (w.geoInputs === JSON.stringify(legacy)) return;
    }
  }
  const attempts = (inputs === w.geoInputs ? w.geoRetries || 0 : 0) + 1;
  const expiredSuggestion = w.geoSuggestion && !addresses.includes(w.geoSuggestion.geoSource?.query);
  let patch;
  try {
    if (!navigator.onLine) throw new Error('offline');
    const point = await geocodeWinery({ ...w, region }, wines, askGeoCandidates, background);
    patch = { geoVersion: 4, geoInputs: inputs, geoTriedAt: now(), needsGeocode: false, geoRetries: 0 };
    if (w.geoAudit) {
      patch.geoSuggestion = point?.geoSource.precision === 'address' ? point : undefined;
    } else if (point && (!hasPoint(w) || pointRank(point) > pointRank(w) ||
        (inputs !== w.geoInputs && pointRank(point) === pointRank(w)))) {
      Object.assign(patch, point, { geoUndo: { ...previousPoint(w), inputs }, geoReason: null });
    } else {
      patch.geoStatus = hasPoint(w) ? 'approximate' : 'manual_needed';
      patch.geoReason = hasPoint(w) ? null : 'Нет однозначного совпадения с местом производства';
    }
  } catch {
    patch = { needsGeocode: true, geoInputs: inputs, geoRetries: attempts, geoTriedAt: now() };
    if (expiredSuggestion) patch.geoSuggestion = undefined;
  }
  await db.transaction('rw', db.wineries, db.wines, db.tastings, async () => {
    const current = await db.wineries.get(id);
    if (locked(current) || current.geoAudit?.version !== w.geoAudit?.version) return;
    const latest = await siteWines(id);
    if (!latest.length) return;
    if (JSON.stringify(previousPoint(w)) !== JSON.stringify(previousPoint(current))) return;
    if (geoRequest(current, latest).inputs !== inputs) {
      scheduleGeo(id);
      return;
    }
    await db.wineries.update(id, { ...patch, updatedAt: now() });
  });
  if (patch.needsGeocode && navigator.onLine && attempts < 3) {
    setTimeout(() => scheduleGeo(id, true), attempts * 60000);
  }
}

function scheduleGeo(id, background = false) {
  const pending = running.get(id);
  if (pending) {
    pending.repeat = true;
    return pending.task;
  }
  const state = {};
  state.task = (async () => {
    do {
      state.repeat = false;
      await locate(id, background);
    } while (state.repeat);
  })().catch(() => console.warn('[geo] повтор при запуске'))
    .finally(() => running.delete(id));
  running.set(id, state);
  return state.task;
}

async function resolveWine(id, background) {
  const linked = await linkSite(id);
  if (linked?.active && navigator.onLine) {
    loadPassport(linked.site.id).catch(() => console.warn('[winery] нет справки'));
    await scheduleGeo(linked.site.id, background);
  }
}

// Сохранение ждёт только локальной привязки. Для распознавания нужен один
// новый снимок. Вторая вкладка повторно проверит задание уже после блокировки.
async function processLabel(id, background) {
  const run = () => enrichLabel(id);
  if (navigator.locks) await navigator.locks.request('pogreb-label-' + id, run);
  else await run();
  const wine = await db.wines.get(id);
  if (wine?.pendingBackLabel) {
    if (wine.labelRetryAt && wine.labelRetries < 3 && navigator.onLine) {
      scheduleLabelRetry(id, wine.labelRetryAt);
    }
    return;
  }
  await resolveWine(id, background);
}

const retryTimers = new Map();
function scheduleLabelRetry(id, at) {
  if (retryTimers.has(id)) return;
  retryTimers.set(id, setTimeout(() => {
    retryTimers.delete(id);
    processLabel(id, true).catch(() => console.warn('[geo] повтор при запуске'));
  }, Math.max(at - Date.now(), 1000)));
}

export async function queueWine(wine) {
  if (!wine) return;
  const report = () => console.warn('[geo] повтор при запуске');
  const linked = await linkSite(wine.id);
  if (wine.pendingBackLabel) {
    if (navigator.onLine) processLabel(wine.id, false).catch(report);
    return;
  }
  if (!linked?.active) return;
  loadPassport(linked.site.id).catch(report);
  scheduleGeo(linked.site.id);
}

export async function backfillGeocode() {
  if (!navigator.onLine) return;
  const ids = new Set();
  const existing = new Set(await db.wineries.toCollection().primaryKeys());
  for (const wine of await eligibleWines()) {
    if (wine.pendingBackLabel) await processLabel(wine.id, true);
    else if (!wine.sitePending && wine.wineryId && existing.has(wine.wineryId)) ids.add(wine.wineryId);
    else if (wine.wineryName?.trim()) await resolveWine(wine.id, true);
  }
  for (const id of ids) {
    loadPassport(id).catch(() => console.warn('[winery] нет справки'));
    await scheduleGeo(id, true);
  }
}

// «Обновить справку»: повторный S2 с перезаписью — дообогащение старых записей
export async function refreshWineryInfo(wineryId) {
  const winery = await getPassport(wineryId);
  if (!winery) return;
  await db.wineries.update(winery.id, { infoStatus: 'loading', updatedAt: now() });
  await fillWineryInfo(winery);
}
