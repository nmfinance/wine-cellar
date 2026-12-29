import { db } from '../db.js';
import { queueWine } from './wineries.js';
import { askScoreOpinion } from '../api/ai.js';
import { noteAdvice } from '../ai/tasteNotes.js';
import { readTasteInputs, readProfile, notesEnabled } from '../ai/profile.js';
import { composition, tastedWines, grapeExperience, repeatAnswers, styleOf } from '../ai/profileCore.js';

const now = () => new Date().toISOString();

// Ползунки идут с шагом 0,05. Складываем сотые, округляем только итог.
export function totalOf(scores = {}) {
  const cents = ['appearance', 'nose', 'taste', 'finish', 'overall']
    .reduce((sum, key) => sum + Math.round((scores?.[key] ?? 0) * 100), 0);
  return Math.round(cents / 10) / 10;
}

export const scoreText = n => Number(n).toFixed(2).replace(/(\.\d)0$/, '$1');

export async function addTasting(wineId, data, glass = null) {
  const ts = now();
  const tasting = {
    id: crypto.randomUUID(),
    wineId,
    date: ts,
    place: 'home',
    decantMinutes: null,
    colorNote: null,
    aromas: [],
    aromaIntensity: 0,
    taste: null,
    notesNow: null,
    aerationNotes: null,
    aerationPending: false,
    aiQuestions: [],
    aiOpinion: null,
    scores: { appearance: 0, nose: 0, taste: 0, finish: 0, overall: 0 },
    ...data,
    createdAt: ts,
    updatedAt: ts,
  };
  tasting.totalScore = data.totalScore ?? totalOf(tasting.scores);
  const wine = await db.transaction('rw', db.wines, db.tastings, db.photos, db.meta, async () => {
    const current = await db.wines.get(wineId);
    if (!current) throw new Error('missing wine');
    await db.tastings.add(tasting);
    // Завершение задания и сохранение ответа не могут разойтись при нехватке места.
    const task = tasting.aiQuestions?.find(q => q?.lessonToken && q.answer?.trim());
    if (task && (await db.meta.get('tasteLesson'))?.value?.token === task.lessonToken) {
      await db.meta.delete('tasteLesson');
    }
    if (glass) await db.photos.add({
      id: crypto.randomUUID(), wineId, tastingId: tasting.id, blob: glass,
      kind: 'glass', order: 99, createdAt: ts,
    });
    return current;
  });
  queueWine(wine).catch(() => console.warn('[geo] повтор при запуске'));
  return tasting;
}

export function listByWine(wineId) {
  return db.tastings.where('wineId').equals(wineId).sortBy('date');
}

export async function buildGrapeExperience(wine) {
  const input = await readTasteInputs();
  const rows = tastedWines(input.tastings, input.wines);
  const experience = grapeExperience(wine, rows);
  if (!input.enabled) return experience;
  const {data} = await readProfile(input);
  const context = noteAdvice(data.notes, styleOf(wine), composition(wine).names);
  return context ? experience + '\n' + context : experience;
}

// Отдельное поле дегустации не меняет баллы, списание или ответ сомелье.
export async function saveRepeatAnswer(tasting, answer) {
  if (answer !== null && !Object.hasOwn(repeatAnswers,answer)) throw new Error('invalid answer');
  await db.transaction('rw', db.tastings, async () => {
    const current = await db.tastings.get(tasting.id);
    if (!current || current.wineId !== tasting.wineId ||
        (current.wouldRepeat ?? null) !== (tasting.wouldRepeat ?? null)) throw new Error('tasting changed');
    await db.tastings.update(tasting.id, { wouldRepeat:answer, updatedAt:now() });
  });
}

// S4 вдогонку после сохранения: мгновенное сохранение не ждёт AI,
// результат приедет в tasting.aiOpinion через liveQuery
export function fireScoreOpinion(wine, tasting) {
  db.tastings.update(tasting.id, { aiOpinionPending: true }).catch(() => {});
  notesEnabled()
    .then(enabled => askScoreOpinion(wine, enabled ? tasting : {
      ...tasting, notesNow:null, aerationNotes:null, aiQuestions:[],
    }))
    .then(async (res) => {
      if (res.ok && typeof res.data?.ai_score === 'number') {
        await db.tastings.update(tasting.id, {
          aiOpinion: {
            score: res.data.ai_score,
            verdict: res.data.verdict === 'differs' ? 'differs' : 'match',
            comment: res.data.comment ?? null,
          },
          aiOpinionPending: false,
          updatedAt: now(),
        });
      } else {
        await db.tastings.update(tasting.id, { aiOpinionPending: false });
      }
    })
    .catch(() => db.tastings.update(tasting.id, { aiOpinionPending: false }));
}
