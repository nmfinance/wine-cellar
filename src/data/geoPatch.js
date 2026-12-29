import { db } from '../db.js';
import { diskMessage, downloadFile, getToken, retryable } from '../api/yadisk.js';

// Сами точки и ключи записей хранятся только в папке приложения владельца.
const patches = [
  { version: 'P23.1', file: 'winery-geo-p231.json', digest: '1f243f1111e9a5db5ea4e917d5c8fdddf42429fd9cef2135d3963558dd39fc88' },
  { version: 'P23.3', file: 'winery-geo-p233.json', digest: 'd75cba3003d69e9103d40043392190b81f505f93242fa93f0933c4b8b71b1ae9' },
  { version: 'P23.4', file: 'winery-geo-p234.json', digest: 'f108332cff381909142f0f4d33c0827daca16b851a0cc42abe6e3582dc489332' },
].map(p => ({ ...p, key: 'wineryGeo:' + p.version }));
const current = patches[patches.length - 1];
export const auditKey = current.key;
export const olderPatches = patches.slice(0, -1).reverse();
const fields = ['lat', 'lng', 'geoStatus', 'needsGeocode', 'geoAudit', 'geoSource'];
const snapshot = w => Object.fromEntries(fields.map(k => [k, w[k]]));
const matches = (w, values) => w && Object.entries(values).every(([k, v]) => w[k] === v);

export async function applyGeoPatch(bytes, patch = current) {
  const { key, digest } = patch;
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== digest) {
    throw new Error('invalid-geo-file');
  }
  const { version, changes } = JSON.parse(new TextDecoder().decode(bytes));
  if (version !== patch.version || !changes.length) throw new Error('Неизвестная версия координат');
  return db.transaction('rw', db.wineries, db.meta, async () => {
    for (const item of patches.slice(patches.indexOf(patch))) {
      if (await db.meta.get(item.key)) return;
    }
    const result = { moved: 0, pending: 0, relabeled: 0, skipped: 0, at: new Date().toISOString() };
    for (const { id, before, after, label, prior } of changes) {
      const w = await db.wineries.get(id);
      if (!matches(w, before) || w.geoStatus === 'manual' || (w.geoAudit?.version ?? null) !== (prior ?? null) || w.geoSource?.verified) {
        result.skipped++;
        continue;
      }
      if (after.lat == null) result.pending++;
      else if (w.lat === after.lat && w.lng === after.lng) result.relabeled++;
      else result.moved++;
      await db.wineries.update(id, {
        ...after, geoSource: undefined, geoSuggestion: undefined, geoInputs: undefined, geoUndo: null, geoReason: null, needsGeocode: false, updatedAt: result.at,
        geoAudit: { version, label, previous: snapshot(w), applied: after },
      });
    }
    // На пустом устройстве дать возможность применить после восстановления.
    if (result.skipped < changes.length) await db.meta.put({ key, value: result });
    return result;
  });
}

export async function undoGeoPatch(key = auditKey) {
  return db.transaction('rw', db.wineries, db.meta, async () => {
    const index = patches.findIndex(p => p.key === key);
    if (index < 0) return;
    for (const newer of patches.slice(index + 1)) {
      const record = (await db.meta.get(newer.key))?.value;
      if (record && !record.undone) return;
    }
    const result = (await db.meta.get(key))?.value;
    if (!result || result.undone) return;
    let restored = 0;
    for (const w of await db.wineries.toArray()) {
      const audit = w.geoAudit;
      if (audit?.version !== patches[index].version || w.geoStatus === 'manual' || !matches(w, audit.applied)) continue;
      // Не затрагивать справку и другие правки после применения.
      const original = Object.fromEntries(fields.map(k => [k, audit.previous[k]]));
      await db.wineries.update(w.id, {
        ...original, geoSuggestion: undefined, geoInputs: undefined, geoUndo: null, geoReason: null, updatedAt: new Date().toISOString(),
      });
      restored++;
    }
    await db.meta.put({ key, value: { ...result, undone: true, restored } });
  });
}

export function geoError(err) {
  if (err.stage) return diskMessage(err);
  if (err.status === 401) return 'Подключи Яндекс.Диск заново (401).';
  if (err.status === 404) return 'В папке приложения не найден winery-geo-p234.json (404).';
  if (err.status) return `Диск не отдал файл координат (код ${err.status}).`;
  if (err.message === 'invalid-geo-file') return 'Файл отличается от проверенного. Координаты не изменены.';
  if (err.message === 'missing-link') return 'Диск не вернул ссылку для скачивания.';
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return 'Истекло время ожидания файла с Диска.';
  if (err.name === 'QuotaExceededError') return 'На устройстве недостаточно места для записи точек.';
  if (err instanceof TypeError && !err.local) return 'Не удалось скачать файл с Диска. Проверь соединение.';
  return `Не удалось обработать координаты на устройстве (${err.name}).`;
}

async function downloadPatch(token, patch) {
  let bytes;
  for (let attempt = 0; ; attempt++) {
    try {
      const file = await downloadFile(token, 'app:/' + patch.file, 15000, attempt > 0);
      bytes = await file.arrayBuffer();
      break;
    } catch (err) {
      if (attempt || !navigator.onLine || !(retryable(err) || err.status === 403)) throw err;
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
  }
  if (getToken() !== token) return;
  return applyGeoPatch(bytes, patch).catch(err => { err.local = true; throw err; });
}

let running;
let lastFailure = '';
export const getGeoFailure = () => lastFailure;
export function subscribeGeoFailure(listener) {
  window.addEventListener('geo-sync-error', listener);
  return () => window.removeEventListener('geo-sync-error', listener);
}
export function syncGeoPatch() {
  if (running) return running;
  running = (async () => {
    const token = getToken();
    if (!token || !navigator.onLine || await db.meta.get(auditKey) || !(await db.wineries.count())) return;
    // Старая копия может не содержать предыдущих выпусков.
    for (const patch of patches) {
      if (getToken() !== token || !navigator.onLine) return;
      if (await db.meta.get(patch.key)) continue;
      if (patch === current) return downloadPatch(token, patch);
      const later = patches.slice(patches.indexOf(patch) + 1);
      const history = await db.meta.bulkGet(later.map(p => p.key));
      if (history.some(Boolean)) continue;
      try { await downloadPatch(token, patch); }
      catch { console.warn('[geo] пропущена загрузка', patch.version); }
    }
  })().catch(err => {
    lastFailure = geoError(err);
    window.dispatchEvent(new Event('geo-sync-error'));
    throw err;
  }).finally(() => { running = null; });
  return running;
}
