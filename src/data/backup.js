import { db } from '../db.js';
import * as yd from '../api/yadisk.js';

// Бэкап в папку приложения Яндекс.Диска:
//   app:/backups/{timestamp}/db.json — вся база БЕЗ blob'ов
//   app:/photos/{photoId}.jpg        — блобы, общая папка, append-only
//   app:/photos-index.json           — список залитых photoId (дедуп)
const TABLES = ['wines', 'photos', 'tastings', 'wineries', 'racks', 'restaurantScans', 'aiCache', 'meta'];
const KEEP_BACKUPS = 5;

export class RestoreError extends Error {}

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

export async function runBackup(token, onProgress = null) {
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

  const ts = now().slice(0, 19).replaceAll(':', '-');
  onProgress?.({ phase: 'db' });
  await yd.mkdir(token, 'app:/backups').catch(() => {});

  // 2. фото, которых ещё нет в индексе
  await yd.mkdir(token, 'app:/photos').catch(() => {});
  let indexed = [];
  try {
    indexed = await (await yd.downloadFile(token, 'app:/photos-index.json')).json();
  } catch {
    // индекса ещё нет — первая заливка
  }
  const indexSet = new Set(Array.isArray(indexed) ? indexed : []);
  const toUpload = photos.filter((p) => p.blob && !indexSet.has(p.id));
  let failedPhotos = photos.filter(p => !p.blob && !indexSet.has(p.id)).length;
  let done = 0;
  for (const p of toUpload) {
    try {
      await yd.uploadFile(token, `app:/photos/${p.id}.jpg`, p.blob);
      indexSet.add(p.id);
    } catch (err) {
      if (err.status === 401) throw err;
      failedPhotos++;
      console.warn('[backup] фото не залилось:', p.id, err.message);
    }
    done++;
    onProgress?.({ phase: 'photos', done, total: toUpload.length });
  }
  if (toUpload.length) {
    await yd.uploadFile(
      token,
      'app:/photos-index.json',
      new Blob([JSON.stringify([...indexSet])], { type: 'application/json' })
    );
  }
  // Не показываем неполный снимок как готовую копию.
  if (failedPhotos) {
    const partial = { at: now(), counts, failedPhotos, status: 'partial' };
    await writeStatus(partial);
    return partial;
  }
  await yd.mkdir(token, `app:/backups/${ts}`);
  await yd.uploadFile(
    token,
    `app:/backups/${ts}/db.json`,
    new Blob([JSON.stringify(dump)], { type: 'application/json' })
  );

  // 3. ротация: старые папки сверх KEEP_BACKUPS
  const dirs = (await yd.listDir(token, 'app:/backups'))
    .filter((i) => i.type === 'dir')
    .map((i) => i.name)
    .sort();
  for (const name of dirs.slice(0, Math.max(0, dirs.length - KEEP_BACKUPS))) {
    await yd.deleteResource(token, `app:/backups/${name}`).catch(() => {});
  }

  const status = {
    at: now(),
    counts,
    failedPhotos,
    status: 'ok',
  };
  await writeStatus(status);
  return status;
}

export async function listBackups(token) {
  const items = await yd.listDir(token, 'app:/backups');
  return items
    .filter((i) => i.type === 'dir')
    .map((i) => ({ name: i.name, modified: i.modified }))
    .sort((a, b) => b.name.localeCompare(a.name));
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
  const current = await db.wines.count();
  if (!dump.wines.length && current) throw new RestoreError('В копии нет вин.');
  if (confirmReplace && !confirmReplace(current, dump.wines.length, dump.tastings.length, done)) {
    return { cancelled: true };
  }
  await db.transaction('rw', db.tables, async () => {
    if ((await db.wines.count()) !== current) {
      throw new RestoreError('Коллекция изменилась. Повтори попытку.');
    }
    for (const t of TABLES) {
      await db.table(t).clear();
      if (dump[t].length) await db.table(t).bulkAdd(dump[t]);
    }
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
    await writeStatus({
      ...(st ?? {}),
      status: 'error',
      error: err.status === 401 ? 'unauthorized' : String(err.message),
      errorAt: now(),
    });
  }
}
