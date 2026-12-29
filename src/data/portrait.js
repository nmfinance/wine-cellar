import { db } from '../db.js';
import { readTasteInputs, readProfile, notesEnabled } from '../ai/profile.js';
import { formatTasteProfile, styleOf, composition } from '../ai/profileCore.js';
import { portraitHistory } from '../ai/portrait.js';
import { compareRows, tastingRows } from '../ai/discoveries.js';
import { storiesFor } from '../ai/estateStories.js';
import { questionBank, pairContext, validInsight, checkScales, fingerprint } from '../ai/study.js';
import { askSommelier, askPair } from '../api/ai.js';

export async function readPortrait() {
  const inputs = await readTasteInputs();
  const state = await readProfile(inputs);
  const {wines,tastings,feedback} = inputs;
  const months = portraitHistory(tastings,wines,state.data.notes,feedback);
  return {...state,wines,tastings,months};
}

// Сопоставления остаются на устройстве. В контекст диалога их не передаём.
export async function readSommelier() {
  const [state,wineries] = await Promise.all([readPortrait(), db.wineries.toArray()]);
  const rows = tastingRows(state.tastings,state.wines,wineries,state.data.notes);
  const pairs = compareRows(rows);
  const stories = storiesFor(rows);
  const wines = new Map(state.wines.map(w=>[w.id,w]));
  const [bank,checks] = await Promise.all([
    questionBank(pairs,stories),
    Promise.all((state.enabled ? state.tastings : []).map(async t=>
      (await checkScales(t)).map(c=>({...c,wine:wines.get(t.wineId)?.name,date:t.date})))),
  ]);
  if (state.enabled) await Promise.all(pairs.map(async pair=>{
    const context = pairContext(pair,state.data.notes);
    pair.cacheKey = 's4d:'+await fingerprint([1,pair.key,context]);
  }));
  return {...state,pairs,bank,stories,checks:checks.flat()};
}

const quizKey = 'tasteQuiz';
export async function quizLog() {
  return (await db.meta.get(quizKey))?.value || {};
}

export function saveAnswer(id,ok) {
  return db.transaction('rw',db.meta,async ()=>{
    const value = await quizLog();
    const prev = value[id];
    value[id] = {ok,attempts:(prev?.attempts || 0)+1,mistakes:(prev?.mistakes || 0)+Number(!ok),
      at:new Date().toISOString()};
    await db.meta.put({key:quizKey,value});
  });
}

export async function reviewScale(check,next) {
  const {id,key,stamp} = check;
  if (!Number.isInteger(next) || next<0 || next>100) throw new Error('range');
  const t = await db.tastings.get(id);
  if (!t || !(await checkScales(t)).some(x=>x.stamp===stamp && x.key===key)) throw new Error('changed');
  const value = key==='aromaIntensity' ? {aromaIntensity:next} : {taste:{...t.taste,[key]:next}};
  const updated = (await checkScales({...t,...value})).find(x=>x.key===key);
  return db.transaction('rw',db.tastings,db.meta,async ()=>{
    if (!await notesEnabled() || JSON.stringify(await db.tastings.get(id))!==JSON.stringify(t)) throw new Error('changed');
    const scaleReviews = {...t.scaleReviews,[key]:{stamp:updated?.stamp || stamp,confirmed:true}};
    await db.tastings.update(id,{...value,scaleReviews,updatedAt:new Date().toISOString()});
  });
}

export async function savedInsight(key) {
  return validInsight((await db.aiCache.get(key))?.data);
}

export async function explainPair(pair,notes,signal) {
  const context = pairContext(pair,notes);
  const key = pair.cacheKey;
  if (!key || !await notesEnabled() || signal.aborted) throw new Error('disabled');
  if (await savedInsight(key)) return;
  if (navigator.onLine===false) throw new Error('offline');
  const result = await askPair(context,signal);
  if (!result?.ok) throw new Error(result?.error || 'network');
  const data = validInsight(result.data);
  if (!data) throw new Error('bad_json');
  const current = await readSommelier();
  if (!current.pairs.some(p=>p.cacheKey===key)) throw new Error('changed');
  await db.transaction('rw',db.meta,db.aiCache,async ()=>{
    if (!await notesEnabled() || signal.aborted) throw new Error('disabled');
    await db.aiCache.put({id:key,kind:'s4d',data,createdAt:new Date().toISOString()});
  });
}

export function changePreference(key,answer) {
  if (!['like','dislike','skip','reset'].includes(answer)) throw new Error('answer');
  return db.transaction('rw',db.meta,async ()=>{
    if (!await notesEnabled()) throw new Error('disabled');
    const all = (await db.meta.get('tasteFeedback'))?.value || {};
    const history = all[key]?.history || [];
    const edit = {date:new Date().toISOString(),answer};
    await db.meta.put({key:'tasteFeedback',value:{...all,[key]:{...edit,history:[...history,edit]}}});
  });
}

// В задании сохраняется вопрос, без текста заметок и объяснения из профиля.
export function setLesson(task) {
  if (!task) return db.meta.delete('tasteLesson');
  const {id,title,question,reference,style} = task;
  return db.meta.put({key:'tasteLesson',value:{id,title,question,reference,style,token:crypto.randomUUID()}});
}

const chatKey = 'tasteConversation';
export async function conversation() {
  const saved = await db.meta.get(chatKey);
  return {version:saved?.version, turns:Array.isArray(saved?.turns) ? saved.turns : []};
}

export const clearConversation = () => db.meta.put({key:chatKey,turns:[],version:crypto.randomUUID()});

function cellarContext(wines) {
  return wines.filter(w=>w.status === 'cellar' && w.quantity > 0).slice(0,80).map(w=>({
    name:String(w.name || '').slice(0,120),year:w.year,style:styleOf(w),
    grapes:composition(w).names.slice(0,6).map(s=>s.slice(0,55)),
  }));
}

export async function sendQuestion(text,withCellar,signal) {
  const question = text.trim();
  if (!question || question.length > 1000) throw new Error('message');
  const [state,chat] = await Promise.all([readPortrait(),conversation()]);
  if (!state.enabled || signal.aborted || !await notesEnabled()) throw new Error('disabled');
  const context = {
    profile:formatTasteProfile(state.data),
    // В разговоре можно проверить единичное впечатление, пока оно не стало
    // рекомендацией. Только признаки из словаря, без названий вин и цитат.
    observations:state.data.notes.patterns.filter(g=>!g.answer && !g.mixed).slice(0,32)
      .map(g=>({style:g.style,trait:g.label,liked:!!g.like,wines:g.n,confidence:g.tier})),
    previous:chat.turns.filter(t=>withCellar || !t.withCellar).slice(-4)
      .map(t=>({question:t.question,answer:t.answer})),
    ...(withCellar && {cellar:cellarContext(state.wines)}),
    question,
  };
  if (navigator.onLine === false) throw new Error('offline');
  const result = await askSommelier(context,signal);
  if (!result?.ok) throw new Error(result?.error || 'network');
  const answer = typeof result.data?.answer === 'string' && result.data.answer.trim();
  if (!answer || answer.length > 2500) throw new Error('bad_json');
  await db.transaction('rw',db.meta,async ()=>{
    const current = await conversation();
    if (signal.aborted || !await notesEnabled() || current.version !== chat.version) throw new Error('changed');
    const turn = {question,answer,withCellar,date:new Date().toISOString()};
    await db.meta.put({key:chatKey,version:crypto.randomUUID(),turns:[...current.turns,turn].slice(-100)});
  });
  return answer;
}
