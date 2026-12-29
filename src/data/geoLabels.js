import { db } from '../db.js';
import { readBackLabel } from '../api/ai.js';
import { normalizeName } from './normalize.js';
import { onMap } from './mapWines.js';

const text = s => typeof s === 'string' && s.trim().length <= 320 ? s.trim() || null : null;

// Не переносим адрес заказчика или предприятия розлива в место производства.
export function labelEvidence(data, photoId = null) {
  return {
    producer: text(data.winery), brand: text(data.brand), bottler: text(data.bottler),
    productionAddress: text(data.production_address), bottlingAddress: text(data.bottling_address),
    photoId, readAt: new Date().toISOString(),
  };
}

export async function eligible(wine) {
  return !!wine && (onMap(wine, false) || !!await db.tastings.where('wineId').equals(wine.id).first());
}

const snapshot = wine => JSON.stringify([wine.pendingBackLabel, wine.name, wine.wineryName,
  wine.country, wine.region, wine.productionAddress, wine.bottlingAddress]);

async function currentPhoto(wine) {
  if (!wine?.pendingBackLabel || !await eligible(wine)) return null;
  const p = await db.photos.get(wine.pendingBackLabel);
  return p?.wineId === wine.id && p.kind === 'back_label' && !p.tastingId && !p.scanId && p.blob ? p : null;
}

// Очередь состоит только из явно отмеченных новых фото. Старые бэкапы такой отметки не содержат.
export async function enrichLabel(id) {
  const wine = await db.wines.get(id);
  if (!navigator.onLine || !wine?.pendingBackLabel || wine.labelRetryAt > Date.now()) return;
  const photo = await currentPhoto(wine);
  if (!photo) {
    await db.transaction('rw', db.wines, db.tastings, db.photos, async () => {
      const current = await db.wines.get(id);
      if (current?.pendingBackLabel === wine.pendingBackLabel && await eligible(current) && !await currentPhoto(current)) {
        await db.wines.update(id, { pendingBackLabel: null, updatedAt: new Date().toISOString() });
      }
    });
    return;
  }
  const response = await readBackLabel(photo.blob);
  await db.transaction('rw', db.wines, db.tastings, db.photos, async () => {
    const current = await db.wines.get(id);
    if (!current || snapshot(current) !== snapshot(wine) || !await currentPhoto(current)) return;
    const patch = { pendingBackLabel: null, labelRetryAt: null, labelRetries: 0, updatedAt: new Date().toISOString() };
    if (!response.ok && ['network','offline','ai_overloaded','daily_limit'].includes(response.error)) {
      patch.pendingBackLabel = photo.id;
      patch.labelRetries = (wine.labelRetries || 0) + 1;
      patch.labelRetryAt = response.error === 'offline' ? null :
        Date.now() + (response.error === 'daily_limit' ? 86400000 : 60000);
    } else if (response.ok && response.data?.status === 'ok') {
      const label = labelEvidence(response.data, photo.id);
      patch.geoLabel = label;
      // Ручное имя не перезаписываем. При расхождении сохраняем чтение отдельно.
      if (!current.wineryName?.trim() && label.producer) patch.wineryName = label.producer;
      if (!current.wineryName?.trim() || !label.producer ||
          normalizeName(current.wineryName) === normalizeName(label.producer)) {
        if (label.productionAddress) patch.productionAddress = label.productionAddress;
        if (label.bottlingAddress) patch.bottlingAddress = label.bottlingAddress;
      }
    }
    await db.wines.update(id, patch);
  });
}
