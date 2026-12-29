import { db } from '../db.js';
import { askDeepWine } from '../api/ai.js';
import { buildPromptS6 } from '../ai/prompts.js';

// Редактирование карточки может обогнать ответ. Проверяем те же входные данные,
// которые использовались при запросе, в одной транзакции с сохранением.
const requested = new Map();

export function ensureDeepInfo(wine) {
  if (!wine?.id || wine.aiDeep) return;
  if (!wine.grapes?.length && !wine.region && !wine.appellation) return;
  refreshDeepInfo(wine).catch(() => console.warn('[deep] справка не сохранена'));
}

export function refreshDeepInfo(wine) {
  const prompt = buildPromptS6(wine);
  const pending = requested.get(wine.id);
  if (pending?.prompt === prompt) return pending.task;
  const task = askDeepWine(wine).then(async res => {
    if (!res.ok) return res;
    return db.transaction('rw', db.wines, async () => {
      const current = await db.wines.get(wine.id);
      if (!current || buildPromptS6(current) !== prompt || requested.get(wine.id)?.task !== task) {
        return { ok: false, error: 'changed' };
      }
      await db.wines.update(wine.id, { aiDeep: res.data, updatedAt: new Date().toISOString() });
      return res;
    });
  }).finally(() => {
    if (requested.get(wine.id)?.task === task) requested.delete(wine.id);
  });
  requested.set(wine.id, { prompt, task });
  return task;
}
