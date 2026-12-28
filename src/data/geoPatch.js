import { db } from '../db.js';
import { downloadFile, getToken } from '../api/yadisk.js';

// Сами точки и ключи записей хранятся только в папке приложения владельца.
export const auditKey = 'wineryGeo:P23.1';
const digest = '1f243f1111e9a5db5ea4e917d5c8fdddf42429fd9cef2135d3963558dd39fc88';
const fields = ['lat', 'lng', 'geoStatus', 'needsGeocode'];
const snapshot = w => Object.fromEntries(fields.map(k => [k, w[k]]));
const matches = (w, values) => w && Object.entries(values).every(([k, v]) => w[k] === v);

export async function applyGeoPatch(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== digest) {
    throw new Error('Файл координат отличается от проверенного');
  }
  const { version, changes } = JSON.parse(new TextDecoder().decode(bytes));
  if (version !== 'P23.1' || !changes.length) throw new Error('Неизвестная версия координат');
  return db.transaction('rw', db.wineries, db.meta, async () => {
    if (await db.meta.get(auditKey)) return;
    const result = { moved: 0, pending: 0, relabeled: 0, skipped: 0, at: new Date().toISOString() };
    for (const { id, before, after, label } of changes) {
      const w = await db.wineries.get(id);
      if (!matches(w, before) || w.geoStatus === 'manual' || w.geoAudit) {
        result.skipped++;
        continue;
      }
      if (after.lat == null) result.pending++;
      else if (w.lat === after.lat && w.lng === after.lng) result.relabeled++;
      else result.moved++;
      await db.wineries.update(id, {
        ...after, needsGeocode: false, updatedAt: result.at,
        geoAudit: { version, label, previous: snapshot(w), applied: after },
      });
    }
    // На пустом устройстве дать возможность применить после восстановления.
    if (result.skipped < changes.length) await db.meta.put({ key: auditKey, value: result });
    return result;
  });
}

export async function undoGeoPatch() {
  return db.transaction('rw', db.wineries, db.meta, async () => {
    const result = (await db.meta.get(auditKey))?.value;
    if (!result || result.undone) return;
    let restored = 0;
    for (const w of await db.wineries.toArray()) {
      const audit = w.geoAudit;
      if (audit?.version !== 'P23.1' || w.geoStatus === 'manual' || !matches(w, audit.applied)) continue;
      // Не затрагивать справку и другие правки после применения.
      const original = Object.fromEntries(fields.map(k => [k, audit.previous[k]]));
      await db.wineries.update(w.id, {
        ...original, geoAudit: undefined, updatedAt: new Date().toISOString(),
      });
      restored++;
    }
    await db.meta.put({ key: auditKey, value: { ...result, undone: true, restored } });
  });
}

let running;
export function syncGeoPatch() {
  if (running) return running;
  running = (async () => {
    const token = getToken();
    if (!token || !navigator.onLine || await db.meta.get(auditKey) || !(await db.wineries.count())) return;
    const file = await downloadFile(token, 'app:/winery-geo-p231.json');
    return applyGeoPatch(await file.arrayBuffer());
  })().finally(() => { running = null; });
  return running;
}
