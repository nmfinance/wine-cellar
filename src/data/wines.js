import { db } from '../db.js';
import { matchesQuery, normalizeName } from './normalize.js';

import { buildPromptS6 } from '../ai/prompts.js';
import { queueWine } from './wineries.js';

const now = () => new Date().toISOString();

export function listByStatus(status) {
  return db.wines.where('status').equals(status).toArray();
}

export function search(query) {
  if (!normalizeName(query)) return db.wines.toArray();
  return db.wines.filter((w) => matchesQuery([w.name, w.wineryName], query)).toArray();
}

// Каталог с поиском и фильтрами: внутри секции — ИЛИ, между секциями — И.
// filters: { colors, sweetness, special, countries, grapes, tasted } (массивы)
export async function listFiltered(status, query = '', filters = {}) {
  const f = {
    colors: [],
    sweetness: [],
    special: [],
    countries: [],
    grapes: [],
    tasted: [],
    ...filters,
  };
  const wines = await db.wines.where('status').equals(status).toArray();

  // статистика дегустаций нужна только для секции «Дегустации»
  let stats = null;
  if (f.tasted.length) {
    stats = new Map();
    await db.tastings.each((t) => {
      const cur = stats.get(t.wineId) ?? { count: 0, max: 0 };
      cur.count += 1;
      cur.max = Math.max(cur.max, t.totalScore ?? 0);
      stats.set(t.wineId, cur);
    });
  }

  return wines
    .filter((w) => {
      if (!matchesQuery([w.name, w.wineryName], query)) return false;
      if (f.colors.length && !f.colors.includes(w.color)) return false;
      if (f.sweetness.length && !f.sweetness.includes(w.sweetness)) return false;
      if (f.special.length && !f.special.some((key) => w[key])) return false;
      if (f.countries.length && !f.countries.includes(w.country)) return false;
      if (f.grapes.length && !(w.grapes ?? []).some((g) => f.grapes.includes(g.name)))
        return false;
      if (f.tasted.length) {
        const st = stats.get(w.id);
        const ok = f.tasted.some((key) =>
          key === 'none' ? !st : key === 'tasted' ? !!st : key === 'high' ? (st?.max ?? 0) >= 8 : false
        );
        if (!ok) return false;
      }
      return true;
    })
    .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
}

// Лента Истории: хронология по historyAt desc, с поиском и фильтром по причине
export async function listHistory(query = '', reason = 'all') {
  const wines = await db.wines.where('status').equals('history').toArray();
  return wines
    .filter((w) => matchesQuery([w.name, w.wineryName], query))
    .filter((w) => reason === 'all' || w.historyReason === reason)
    .sort((a, b) => (b.historyAt ?? '').localeCompare(a.historyAt ?? ''));
}

// Опции для секций «Страна» и «Сорт» — собираются из вин текущей вкладки
export async function facetOptions(status) {
  const wines = await db.wines.where('status').equals(status).toArray();
  const collator = new Intl.Collator('ru');
  const countries = [...new Set(wines.map((w) => w.country).filter(Boolean))].sort(
    collator.compare
  );
  const grapes = [
    ...new Set(wines.flatMap((w) => (w.grapes ?? []).map((g) => g.name)).filter(Boolean)),
  ].sort(collator.compare);
  return { countries, grapes };
}

export async function addWine(data) {
  const ts = now();
  const wine = {
    id: crypto.randomUUID(),
    status: 'cellar',
    source: 'manual',
    historyReason: null,
    historyAt: null,
    name: '',
    wineryName: '',
    wineryId: null,
    year: null,
    nvFlag: false,
    color: 'red',
    sweetness: null,
    sparkling: false,
    fortified: false,
    grapes: [],
    appellation: null,
    region: null,
    country: null,
    alcohol: null,
    quantity: 1,
    price: null,
    currency: 'RUB',
    location: null,
    locationFreeText: null,
    vivino: null,
    aiReference: null,
    confidence: null,
    notes: null,
    ...data,
    createdAt: ts,
    updatedAt: ts,
  };
  await db.wines.add(wine);
  return wine;
}

async function writePatch(id, patch) {
  const before = await db.wines.get(id);
  if (!before) throw new Error('missing wine');
  const relink = ['wineryName', 'country'].some(k => k in patch && before[k] !== patch[k]);
  const changes = { ...patch, updatedAt: now() };
  if (relink) Object.assign(changes, { wineryId: null, sitePending: false, geoAmbiguous: false, productionAddress: patch.productionAddress || null, bottlingAddress: null,
    geoLabel: null, pendingBackLabel: null, labelRetryAt: null });
  if (buildPromptS6(before) !== buildPromptS6({ ...before, ...changes })) changes.aiDeep = null;
  await db.wines.update(id, changes);
  return { ...before, ...changes };
}

const queueAfterSave = wine => queueWine(wine).catch(() => console.warn('[geo] повтор при запуске'));

export async function updateWine(id, patch) {
  const wine = await db.transaction('rw', db.wines, () => writePatch(id, patch));
  if (['wineryName', 'country', 'region', 'productionAddress', 'bottlingAddress', 'status', 'historyReason'].some(k => k in patch)) {
    await queueAfterSave(wine);
  }
  return wine;
}

// Не менять снимки дегустаций, даже если у них есть тот же wineId.
export const isBottlePhoto = p => !p.tastingId && !p.scanId && ['label', 'back_label'].includes(p.kind);

export async function saveWineWithPhotos(id, data, photos, removedIds = [], newBack = null) {
  if (!id && data.status === 'cellar' && data.quantity === 0) throw new Error('empty stock');
  const wine = await db.transaction('rw', db.wines, db.photos, async () => {
    const saved = id ? await writePatch(id, data) : await addWine(data);
    for (const pid of removedIds) {
      const current = await db.photos.get(pid);
      if (current?.wineId === saved.id && isBottlePhoto(current)) await db.photos.delete(pid);
    }
    let pending = saved.pendingBackLabel;
    if (pending && !photos.some((p, i) => i > 0 && p.existing && p.id === pending)) pending = null;
    for (const [order, p] of photos.entries()) {
      const kind = order === 0 ? 'label' : 'back_label';
      if (p.existing) {
        const current = await db.photos.get(p.id);
        if (current?.wineId !== saved.id || !isBottlePhoto(current)) throw new Error('photo changed');
        await db.photos.update(p.id, { order, kind });
      } else {
        const photoId = crypto.randomUUID();
        if (p === newBack && kind === 'back_label') pending = photoId;
        await db.photos.add({
          id: photoId, wineId: saved.id, tastingId: null,
          blob: p.blob, kind, order, createdAt: now(),
        });
      }
    }
    if (pending !== saved.pendingBackLabel) {
      const job = { pendingBackLabel: pending, labelRetryAt: null, labelRetries: 0 };
      await db.wines.update(saved.id, job);
      Object.assign(saved, job);
    }
    return saved;
  });
  await queueAfterSave(wine);
  return wine;
}

// Поздний ответ на первоначальный скан не заменяет ручную оценку или исправленное вино.
export async function saveScanRating(wine, vivino) {
  await db.transaction('rw', db.wines, async () => {
    const current = await db.wines.get(wine.id);
    if (!current || current.vivino || buildPromptS6(current) !== buildPromptS6(wine)) return;
    await db.wines.update(wine.id, { vivino, updatedAt: now() });
  });
}

// Выпили бутылку: quantity-1; на нуле вино уезжает в Историю
export async function drinkBottle(id, tastingId) {
  const saved = await db.transaction('rw', db.wines, db.tastings, async () => {
    const wine = await db.wines.get(id);
    if (!wine) throw new Error(`Вино ${id} не найдено`);
    if (tastingId) {
      const tasting = await db.tastings.get(tastingId);
      if (tasting?.wineId !== id) throw new Error('missing tasting');
      if (tasting.bottleDebited) return wine;
      if (wine.status !== 'cellar' || !wine.quantity) throw new Error('stock changed');
      await db.tastings.update(tastingId, { bottleDebited: true, updatedAt: now() });
    }
    const quantity = Math.max(0, (wine.quantity ?? 0) - 1);
    const patch = { quantity, updatedAt: now() };
    if (quantity === 0 && wine.status === 'cellar') {
      patch.status = 'history';
      patch.historyReason = 'drunk';
      patch.historyAt = now();
    }
    await db.wines.update(id, patch);
    return db.wines.get(id);
  });
  await queueAfterSave(saved);
  return saved;
}

// Каскадное удаление: вино + его фото + дегустации, одной транзакцией
export function deleteWineCascade(id) {
  return db.transaction('rw', [db.wines, db.photos, db.tastings], async () => {
    await db.photos.where('wineId').equals(id).delete();
    await db.tastings.where('wineId').equals(id).delete();
    await db.wines.delete(id);
  });
}

// Покупка задаёт остаток сразу. Сердечко возвращает предыдущий статус.
export async function moveTo(id, target) {
  const saved = await db.transaction('rw', db.wines, async () => {
    const wine = await db.wines.get(id);
    if (!wine) throw new Error('missing wine');
    const patch = { updatedAt: now(), historyAt: null, historyReason: null, wishlistReturn: null };
    if (target === 'wishlist') {
      if (wine.status === 'wishlist') return wine;
      patch.status = 'wishlist';
      patch.wishlistReturn = { status: wine.status, reason: wine.historyReason, at: wine.historyAt };
    } else if (target === 'unwish') {
      if (wine.status !== 'wishlist') return wine;
      const previous = wine.wishlistReturn;
      if (wine.quantity > 0 && previous?.status !== 'history') {
        patch.status = 'cellar';
      } else {
        patch.status = 'history';
        patch.historyAt = previous?.at || patch.updatedAt;
        patch.historyReason = previous?.reason ||
          (wine.source === 'scan' ? 'scanned' : wine.source === 'winelist' ? 'winelist' : 'saved');
      }
    } else if (target === 'cellar') {
      patch.status = 'cellar';
      patch.quantity = wine.quantity > 0 ? wine.quantity : 1;
    } else if (target === 'history') {
      Object.assign(patch, { status: 'history', historyReason: 'drunk', historyAt: patch.updatedAt });
    } else throw new Error('invalid status');
    await db.wines.update(id, patch);
    return { ...wine, ...patch };
  });
  if (saved.status !== 'wishlist') await queueAfterSave(saved);
  return saved;
}
