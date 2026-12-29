import { liveQuery } from 'dexie';
import { db } from '../db.js';
import { askNoteAnalysis } from '../api/ai.js';
import { notesEnabled, readTasteInputs } from '../ai/profile.js';
import { noteFields, prepareNotes, parseSignals, snapshotCounts, snapshotFor } from '../ai/tasteNotes.js';

const minute = 60_000;
const day = 1440 * minute;
const budgetKey = 'tasteNotesWindow';
const maxCalls = 12; // Оставляем запас общего лимита для сканов и обычных дегустаций.
const today = () => new Date().toISOString().slice(0,10);
const tomorrow = () => (Math.floor(Date.now()/day) + 1) * day;
const budget = state => state?.day === today() ? state : {key:budgetKey, day:today(), used:0};
export const pausedUntil = state => budget(state).used >= maxCalls ? tomorrow() : budget(state).until || 0;

export async function setNotesEnabled(value) {
  await db.meta.put({key:'tasteNotesEnabled', value});
  if (!value) request?.abort();
}

function unchanged(t, doc) {
  return t && t.wineId === doc.t.wineId &&
    JSON.stringify(noteFields(t)) === JSON.stringify(doc.fields) &&
    JSON.stringify(t.tasteAnalysis) === JSON.stringify(doc.t.tasteAnalysis);
}

// Ещё раз сверяем записи и настройку непосредственно перед отправкой и перед записью.
// Меняем только поле разбора, в том числе при одновременном ответе «Взял бы ещё раз?».
async function reserve(docs) {
  return db.transaction('rw',db.meta,db.tastings,async () => {
    const state = budget(await db.meta.get(budgetKey));
    if (!await notesEnabled() || pausedUntil(state) > Date.now()) return false;
    const rows = await db.tastings.bulkGet(docs.map(doc => doc.t.id));
    if (!rows.every((t,i) => unchanged(t,docs[i]))) return false;
    await db.meta.put({...state,used:state.used + 1});
    return true;
  });
}

async function commit(docs, response, signal, all) {
  await db.transaction('rw',db.tastings,db.meta,async () => {
    if (signal.aborted || !await notesEnabled()) return;
    const state = budget(await db.meta.get(budgetKey));
    // Сетевой сбой откладывает всю очередь. Ошибка одной записи не блокирует остальные.
    if (!response?.ok && !['safety','bad_json'].includes(response?.error)) {
      const failures = (state.failures || 0) + 1;
      const delay = [1,10,60,360][Math.min(3,failures-1)] * minute;
      const until = response?.error === 'daily_limit' ? tomorrow() : Date.now() + delay;
      await db.meta.put({...state,failures,until});
      return;
    }
    if (state.failures) await db.meta.put({...state,failures:0,until:0});
    const records = await db.tastings.bulkGet(all.map(doc=>doc.t.id));
    const valid = all.filter((doc,i)=>unchanged(records[i],doc));
    const updates = new Map();
    for (const [index,doc] of docs.entries()) {
      if (!valid.includes(doc)) continue;
      const signals = response.ok ? parseSignals(response.data?.items,index,doc.fields) : null;
      const failures = (doc.saved?.failures || 0) + 1;
      const retryAt = Date.now() + [2,60,360,1440][Math.min(3,failures-1)] * minute;
      const tasteAnalysis = signals ? {stamp:doc.stamp,signals,recordedAt:new Date().toISOString()} : {
        stamp:doc.stamp,failures,retryAt,...(doc.previous && {previous:doc.previous}),
      };
      updates.set(doc,tasteAnalysis);
    }
    // Снимок для всей успешно разобранной группы, включая новые ответы и без
    // удалённых или отредактированных во время запроса исходных данных.
    const counts = snapshotCounts(valid.map(d=>updates.has(d) ? {...d,saved:updates.get(d)} : d));
    for (const [doc,tasteAnalysis] of updates) {
      if (tasteAnalysis.signals) tasteAnalysis.snapshot = snapshotFor({...doc,saved:tasteAnalysis},counts);
      await db.tastings.update(doc.t.id,{tasteAnalysis});
    }
  });
}

let timer, running = false, wake = false, request;
const online = () => navigator.onLine !== false && !document.hidden;

// Очередь восстанавливается из самих записей после закрытия, перезагрузки и восстановления.
// За проход отправляем одну группу. Повтор проблемной записи всегда индивидуальный.
async function processBatch() {
  const inputs = await readTasteInputs();
  if (!inputs.enabled || !online()) return 0;
  const ids = new Set(inputs.wines.map(w => w.id));
  const all = await prepareNotes(inputs.tastings.filter(t => ids.has(t.wineId)));
  const pending = all.filter(d => !Array.isArray(d.saved?.signals));
  if (!pending.length) return 0;
  const pause = pausedUntil(inputs.noteBudget) - Date.now();
  if (pause > 0) return pause;
  const ready = pending.filter(d => !(d.saved?.retryAt > Date.now()));
  if (!ready.length) return Math.max(1000,Math.min(...pending.map(d => d.saved.retryAt)) - Date.now());
  const docs = [];
  let size = 0;
  for (const doc of ready) {
    size += JSON.stringify(doc.fields).length;
    if (docs.length && (doc.saved?.failures || size > 8000)) break;
    docs.push(doc);
    if (docs.length === 4 || doc.saved?.failures) break;
  }
  if (!online() || !await reserve(docs)) return 1500;
  request = new AbortController();
  try {
    const result = await askNoteAnalysis(docs,request.signal);
    await commit(docs,result,request.signal,all);
  } finally { request = null; }
  return 1500;
}

function schedule(delay = 1500) {
  clearTimeout(timer);
  if (!online()) return;
  if (running) { wake = true; return; }
  timer = setTimeout(async () => {
    if (!online()) return;
    running = true;
    let next;
    try {
      // Повторное чтение под Web Lock не даёт двум вкладкам оплатить одну группу.
      next = navigator.locks
        ? await navigator.locks.request('pogreb-taste-notes', processBatch)
        : await processBatch();
    } catch {
      console.warn('[taste] Повтор анализа записей отложен');
      next = minute;
    } finally { running = false; }
    // Не теряем изменение в другой вкладке во время чтения или ожидания сети.
    if (wake) { wake = false; schedule(); }
    else if (next) schedule(next);
  },Math.min(day,delay));
}

export function startNoteAnalysis() {
  liveQuery(async () => {
    const enabled = await notesEnabled();
    if (enabled) await db.tastings.toArray();
    return enabled;
  }).subscribe({
    next(enabled) {
      if (enabled) schedule();
      else {
        clearTimeout(timer);
        request?.abort();
      }
    },
    error() { console.warn('[taste] Не удалось проверить изменения записей'); },
  });
  const resume = () => schedule();
  window.addEventListener('online',resume);
  window.addEventListener('pageshow',resume);
  document.addEventListener('visibilitychange',resume);
}
