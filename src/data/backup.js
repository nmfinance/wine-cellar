import { db } from '../db.js';
import * as yd from '../api/yadisk.js';

// Бэкап в папку приложения Яндекс.Диска:
//   app:/backups/{timestamp}/db.json — вся база БЕЗ blob'ов
//   app:/photos/{photoId}.jpg        — блобы, общая папка, append-only
//   app:/photos-index.json           — индекс для старых версий приложения
const TABLES = ['wines', 'photos', 'tastings', 'wineries', 'racks', 'restaurantScans', 'aiCache', 'meta'];
const KEEP_BACKUPS = 5;

export class RestoreError extends Error {}

async function uploadPhoto(token, photo) {
  const path = `app:/photos/${photo.id}.jpg`;
  if (!(photo.blob instanceof Blob) || !photo.blob.size) {
    throw new Error('missing-local');
  }
  for (let attempt = 0; ; attempt++) {
    try {
      await yd.uploadFile(token, path, photo.blob, false);
      return;
    } catch (err) {
      if (err.status === 409) {
        if (await yd.matchesRemoteBlob(token, path, photo.blob)) return;
        throw new Error('unverified-photo');
      }
      if (!yd.retryable(err) || !navigator.onLine) throw err;
      if (err.status === 423 || !err.status) {
        try {
          if (await yd.matchesRemoteBlob(token, path, photo.blob)) return;
        } catch (check) {
          if (check.status === 401) throw check;
        }
      }
      if (attempt >= 2) throw err;
      await new Promise(resolve => setTimeout(resolve, attempt ? 4500 : 1500));
    }
  }
}

async function syncLegacyIndex(token, listing) {
  // При недоступном или неизвестном формате индекса оставляем его как есть.
  try {
    const file = await yd.downloadFile(token, 'app:/photos-index.json', 15000);
    if (!Array.isArray(await file.json())) return;
  } catch (err) {
    if (err.status !== 404 || err.transfer) throw err;
  }
  const ids = [...listing.keys()].filter(name => name.endsWith('.jpg')).map(name => name.slice(0, -4));
  await yd.uploadFile(token, 'app:/photos-index.json', new Blob([JSON.stringify(ids)], { type: 'application/json' }));
}

const hasCollection = dump =>
  ['wines', 'racks', 'restaurantScans', 'wineries'].some(table => dump[table].length);

function validateDump(dump) {
  const invalid = () => {
    throw new RestoreError('Копия повреждена или несовместима.');
  };
  if (!dump || typeof dump !== 'object' || Array.isArray(dump)) invalid();
  // До P22.4 сохранялись только восемь массивов, без описания формата.
  const legacy = !Object.hasOwn(dump, '_backup');
  if (Object.keys(dump).some(key => key !== '_backup' && !TABLES.includes(key))) invalid();
  if (!legacy && (dump._backup?.format !== 1 || dump._backup.schema !== db.verno)) invalid();
  const ids = {};
  for (const table of TABLES) {
    const rows = dump[table];
    if (!Array.isArray(rows) || (!legacy && dump._backup.counts?.[table] !== rows.length)) invalid();
    const keys = new Set();
    for (const row of rows) {
      const key = row?.[table === 'meta' ? 'key' : 'id'];
      if (typeof key !== 'string' || !key.trim() || keys.has(key)) invalid();
      keys.add(key);
    }
    ids[table] = keys;
  }
  for (const wine of dump.wines) {
    if (typeof wine.name !== 'string' ||
        !['cellar', 'wishlist', 'history'].includes(wine.status)) invalid();
  }
  for (const t of dump.tastings) if (!ids.wines.has(t.wineId)) invalid();
  for (const p of dump.photos) {
    if (!/^[\w-]+$/.test(p.id) || (p.wineId != null && !ids.wines.has(p.wineId)) ||
        (p.tastingId != null && !ids.tastings.has(p.tastingId))) invalid();
  }
  for (const scan of dump.restaurantScans) {
    if (!Array.isArray(scan.photoIds) || scan.photoIds.some(id => !ids.photos.has(id))) invalid();
  }
}

const now = () => new Date().toISOString();

async function readStatus() {
  return (await db.meta.get('backupStatus'))?.value ?? null;
}

async function writeStatus(value) {
  await db.meta.put({ key: 'backupStatus', value });
}

let activeBackup;
export function runBackup(token, onProgress = null) {
  if (!activeBackup) {
    activeBackup = performBackup(token, onProgress).catch(async err => {
      const previous = await readStatus();
      await writeStatus({ ...previous, status: 'error', errorAt: now(), error: yd.diskMessage(err) });
      throw err;
    }).finally(() => { activeBackup = null; });
  }
  return activeBackup;
}

async function performBackup(token, onProgress) {
  // 1. дамп базы без блобов
  const dump = {};
  await db.transaction('r', db.tables, async () => {
    for (const name of TABLES) dump[name] = await db.table(name).toArray();
  });
  // На чистом устройстве после OAuth нельзя вытеснять настоящие копии пустыми.
  if (!hasCollection(dump)) return { status: 'empty' };
  const photos = dump.photos;
  dump.photos = photos.map(({ blob, ...meta }) => meta);
  dump._backup = {
    format: 1, schema: db.verno,
    counts: Object.fromEntries(TABLES.map(t => [t, dump[t].length])),
  };
  validateDump(dump);
  const counts = {
    wines: dump.wines.length,
    tastings: dump.tastings.length,
    photos: dump.photos.length,
  };

  const ts = now().slice(0, 23).replaceAll(':', '-');
  onProgress?.({ phase: 'db' });
  await yd.mkdir(token, 'app:/backups');

  // Источник истины — сами файлы. Старый индекс оставляем для прошлых версий.
  await yd.mkdir(token, 'app:/photos');
  onProgress?.({ phase: 'listing' });
  let listing = await yd.photoListing(token);
  const failures = [];
  let uploaded = false;
  const failed = (p, err) => {
    if (err.status === 401) throw err;
    const reason = err.message === 'missing-local' ? 'файл недоступен на устройстве'
      : err.message === 'unverified-photo' ? 'не удалось подтвердить совпадение фото на Диске'
      : err.status === 423 ? 'файл временно занят на Диске (423)'
      : err.status === 507 ? 'нет места на Диске'
      : err.status ? `ошибка Диска ${err.status}`
      : err.name === 'TimeoutError' ? 'истекло время ожидания' : 'ошибка передачи';
    failures.push({ id: p.id, reason });
  };
  let done = 0;
  for (const p of photos) {
    try {
      if (!listing.has(`${p.id}.jpg`)) {
        await uploadPhoto(token, p);
        uploaded = true;
      }
    } catch (err) {
      failed(p, err);
    }
    onProgress?.({ phase: 'photos', done: ++done, total: photos.length });
  }
  if (uploaded) listing = await yd.photoListing(token);
  const missing = new Set(failures.map(f => f.id));
  for (const p of photos) {
    if (missing.has(p.id)) continue;
    const remote = listing.get(`${p.id}.jpg`);
    if (!(p.blob instanceof Blob) || !p.blob.size) {
      failed(p, new Error('missing-local'));
    } else if (!remote || !await yd.matchesBlob(remote, p.blob)) {
      failed(p, new Error('unverified-photo'));
    }
  }
  const failedPhotos = failures.length;
  if (failedPhotos) {
    // Отдельный файл не участвует в восстановлении и ротации полных копий.
    await yd.uploadFile(token, 'app:/collection-partial.json', new Blob([
      JSON.stringify({ ...dump, _partial: { at: now(), failures } }),
    ], { type: 'application/json' }));
  }
  if (uploaded) {
    try {
      await syncLegacyIndex(token, listing);
    } catch (err) {
      if (err.status === 401) throw err;
      console.warn('[backup] индекс фото не обновлён');
    }
  }
  // Не показываем неполный снимок как готовую копию.
  if (failedPhotos) {
    const partial = { at: now(), counts, failedPhotos, failures, status: 'partial' };
    await writeStatus(partial);
    return partial;
  }
  const folder = `app:/backups/${ts}`;
  await yd.mkdir(token, folder);
  const file = new Blob([JSON.stringify(dump)], { type: 'application/json' });
  await yd.uploadFile(token, `${folder}/db.json`, file, false);
  if (!await yd.matchesRemoteBlob(token, `${folder}/db.json`, file)) throw new Error('unverified-db');

  // Ошибка очистки не делает проверенную копию неудачной.
  await rotateBackups(token, ts, listing).catch(() => console.warn('[backup] очистка отложена'));

  const status = {
    at: now(),
    counts,
    failedPhotos,
    status: 'ok',
  };
  await writeStatus(status);
  return status;
}

// И старые папки до минут, и новые с секундами и миллисекундами.
const snapshotName = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}(?:-\d{2}(?:\.\d{3})?)?$/;

export async function listBackups(token) {
  const items = await yd.listDir(token, 'app:/backups');
  const snapshots = [];
  for (const item of items) {
    if (item.type !== 'dir' || !snapshotName.test(item.name)) continue;
    const entries = await yd.listDir(token, `app:/backups/${item.name}`);
    const file = entries.find(f => f.type === 'file' && f.name === 'db.json' && f.size > 0);
    if (file) snapshots.push({ name: item.name, modified: item.modified, onlyDb: entries.length === 1 });
  }
  return snapshots.sort((a, b) => b.name.localeCompare(a.name));
}

async function rotateBackups(token, latest, photos) {
  const snapshots = await listBackups(token);
  if (snapshots.length <= KEEP_BACKUPS || snapshots[0].name !== latest) return;
  let kept = 1;
  for (const entry of snapshots.slice(1)) {
    const path = `app:/backups/${entry.name}`;
    // Не считать повреждённый или посторонний снимок за полноценную копию.
    const response = await yd.downloadFile(token, `${path}/db.json`);
    let dump;
    try {
      dump = await response.json();
      validateDump(dump);
    } catch (err) {
      if (err instanceof RestoreError || err instanceof SyntaxError) continue;
      throw err;
    }
    if (!hasCollection(dump) || dump.photos.some(p => !photos.get(`${p.id}.jpg`)?.size)) continue;
    kept++;
    if (kept > KEEP_BACKUPS && entry.onlyDb) await yd.deleteResource(token, path);
  }
}

// Защищаем правки в другой вкладке даже без изменения числа вин.
// У нового фото новый id. Содержимое кэша не учитываем.
async function collectionState() {
  const wines = await db.wines.toArray();
  const data = [wines];
  for (const table of [db.tastings, db.wineries, db.racks, db.restaurantScans, db.photos]) {
    data.push(await table.toArray());
  }
  return { count: wines.length, revision: JSON.stringify(data) };
}

export async function restoreBackup(token, name, onProgress = null, confirmReplace = null) {
  onProgress?.({ phase: 'db' });
  const dump = await (
    await yd.downloadFile(token, `app:/backups/${name}/db.json`)
  ).json();

  validateDump(dump);
  if (!hasCollection(dump)) {
    throw new RestoreError('В копии нет данных коллекции.');
  }
  // Все запросы и декодирование выполняются до открытия транзакции записи.
  let done = 0;
  for (const m of dump.photos) {
    onProgress?.({ phase: 'photos', done, total: dump.photos.length });
    try {
      const file = await yd.downloadFile(token, `app:/photos/${m.id}.jpg`);
      const blob = await file.blob();
      const image = new Image();
      image.src = URL.createObjectURL(blob);
      try {
        await image.decode();
      } finally {
        URL.revokeObjectURL(image.src);
      }
      m.blob = blob;
    } catch (err) {
      if (err.status === 401) throw err;
      throw new RestoreError(`Не удалось загрузить или открыть фото ${done + 1} из ${dump.photos.length}.`);
    }
    done++;
  }
  onProgress?.({ phase: 'db' });
  const { count: current, revision } = await db.transaction('r', db.tables, collectionState);
  if (!dump.wines.length && current) throw new RestoreError('В копии нет вин.');
  if (confirmReplace && !confirmReplace(current, dump.wines.length, dump.tastings.length, done)) {
    return { cancelled: true };
  }
  await db.transaction('rw', db.tables, async () => {
    if ((await collectionState()).revision !== revision) {
      throw new RestoreError('Коллекция изменилась. Повтори попытку.');
    }
    // Старая копия не должна снова разрешить передачу заметок на этом устройстве.
    const disabled = (await db.meta.get('tasteNotesEnabled'))?.value === false;
    for (const t of TABLES) {
      await db.table(t).clear();
      if (dump[t].length) await db.table(t).bulkAdd(dump[t]);
    }
    if (disabled) await db.meta.put({key:'tasteNotesEnabled',value:false});
  });
  return { failedPhotos: 0 };
}

// Автобэкап при запуске: токен есть, онлайн, последний успешный > 24 ч назад
export async function maybeAutoBackup() {
  const token = yd.getToken();
  if (!token || navigator.onLine === false) return;
  const st = await readStatus();
  const fresh =
    st?.at && st.status === 'ok' && Date.now() - new Date(st.at).getTime() < 24 * 3600_000;
  if (fresh) return;
  try {
    console.debug('[backup] автобэкап…');
    await runBackup(token);
    console.debug('[backup] автобэкап готов');
  } catch (err) {
    console.warn('[backup] автобэкап не удался:', err.message);
  }
}
