import { db } from '../db.js';
import { getScoreMode, wineScore } from './settings.js';

export const onMap = (wine, tasted) => wine.status === 'cellar' ||
  (wine.status === 'history' && wine.historyReason === 'drunk') || tasted;

export const hasPoint = w => Number.isFinite(w.lat) && Number.isFinite(w.lng) &&
  Math.abs(w.lat) <= 90 && Math.abs(w.lng) <= 180;

// У старых «точных» точек не было проверки типа объекта.
export const trusted = w => hasPoint(w) && (w.geoStatus === 'manual' ||
  (w.geoStatus === 'ok' && !!(w.geoAudit || w.geoSource?.verified)));

export async function eligibleWines() {
  const tasted = new Set(await db.tastings.orderBy('wineId').keys());
  return db.wines.filter(w => onMap(w, tasted.has(w.id))).toArray();
}

export async function mapEntries() {
  const eligible = await eligibleWines();
  const mode = await getScoreMode();
  const byId = new Map();
  for (const wine of eligible) {
    if (!wine.wineryId || wine.sitePending) continue;
    if (!byId.has(wine.wineryId)) byId.set(wine.wineryId, []);
    byId.get(wine.wineryId).push(wine);
  }
  const wineries = await db.wineries.filter(w => byId.has(w.id)).toArray();
  const found = new Set(wineries.map(w => w.id));
  const unlinked = eligible.filter(wine => wine.sitePending || !found.has(wine.wineryId));
  const entries = await Promise.all(wineries.map(async winery => {
    const wines = byId.get(winery.id);
    const ratings = await Promise.all(wines.map(w => wineScore(w, mode)));
    const scores = ratings.filter(s => s != null);
    const avg = !scores.length ? null : mode === 'best' ? Math.max(...scores) :
      scores.reduce((sum, score) => sum + score, 0) / scores.length;
    return { winery, wines: wines.map((wine,i) => ({ ...wine, score: ratings[i] })), avg, tastedCount: scores.length };
  }));
  return { entries, unlinked };
}
