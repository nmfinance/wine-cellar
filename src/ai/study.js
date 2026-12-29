import { memoryQuestions } from './discoveries.js';
import { noteFields } from './tasteNotes.js';
import { oldForm } from './portrait.js';
import { acceptedScore } from './profileCore.js';

export async function fingerprint(input) {
  const bytes = new TextEncoder().encode(JSON.stringify(input));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return [...hash].map(n=>n.toString(16).padStart(2,'0')).join('');
}

// Ключ зависит от вопроса и фактов. Порядок кнопок живёт только в сеансе.
export async function questionBank(pairs,stories) {
  const items = pairs.flatMap(pair=>memoryQuestions(pair).map(q=>({
    ...q,pair:pair.key,options:pair.rows.map(r=>r.label),
  })));
  for (const {prompt,answer,other,url,body} of stories) {
    items.push({prompt,correct:0,options:[answer,other],url,why:body});
  }
  return Promise.all(items.map(async q=>({...q,id:await fingerprint(q)})));
}

export function progressFor(bank,log) {
  const wrong = [], fresh = [], passed = [];
  for (const q of bank) {
    const record = log?.[q.id];
    if (record?.ok===true) passed.push(q);
    else if (record?.ok===false) wrong.push(q);
    else fresh.push(q);
  }
  return {wrong,fresh,passed};
}

// Сверка фиксирует только явные описания самой характеристики.
// «Яркая вишня», «кислый аромат» и изменения после аэрации сюда не попадают.
const rules = [
  ['aromaIntensity','Интенсивность аромата',/яркий (?:аромат|нос)|мощный аромат|интенсивный аромат|аромат (?:очень )?яркий/,/слабый аромат|аромат (?:очень )?слабый|едва уловимый аромат/],
  ['acidity','Кислотность',/высокая кислотность|кислотность (?:очень )?высокая/,/низкая кислотность|кислотность (?:очень )?низкая/],
  ['body','Тело',/полнотелое вино|плотное тело|полное тело/,/легкое тело|легкотелое вино/],
  ['tannins','Танины',/мощные танины|жесткие танины/,/мягкие танины|танины (?:очень )?мягкие/],
];

export function scaleValue(t,key) {
  return key==='aromaIntensity' ? t.aromaIntensity : t.taste?.[key];
}

export async function checkScales(t) {
  if (!acceptedScore(t)) return [];
  const legacy = oldForm(t);
  const fragments = noteFields(t).filter(f=>f.source!=='air').flatMap(f=>f.text.split(/[.!?;,\n]+/))
    .map(x=>x.trim()).filter(Boolean);
  const checks = [];
  for (const [key,label,high,low] of rules) {
    if (!legacy && !(Array.isArray(t.changedFields) && t.changedFields.includes(key))) continue;
    const value = scaleValue(t,key);
    if (!Number.isFinite(value) || value<0 || value>100 || (value>25 && value<75)) continue;
    const quote = fragments.find(line=>{
      const s = line.toLowerCase().replace(/ё/g,'е');
      if (/(^|\s)(не|нет|без|если|чем|после|стал[оаи]?|был[оаи]?)(\s|$)/.test(s)) return false;
      return (value<=25 ? high : low).test(s);
    });
    if (!quote) continue;
    const stamp = await fingerprint([t.id,key,value,quote]);
    if (t.scaleReviews?.[key]?.stamp!==stamp) checks.push({id:t.id,key,label,value,quote,stamp,legacy});
  }
  return checks;
}

// S4d. Разбор ограничен двумя записями. При ручных исключениях используем
// только уже отфильтрованные реакции, чтобы не вернуть исключённую тему из текста.
export function pairContext(pair,notes) {
  const controls = notes.all.filter(g=>g.answer).map(g=>({trait:g.label,answer:g.answer}));
  const wines = pair.rows.map(({t,w,style,aromas,signals},i)=>({
    side:i?'Б':'А',style,color:w.color,score:t.totalScore,aromas:aromas.slice(0,20),
    reactions:[...(signals?.values() || [])].filter(Boolean).slice(0,8).map(x=>({
      trait:x.label,reaction:x.reaction,
    })),
    fields:controls.length ? [] : noteFields(t).slice(0,8).map(f=>({
      source:f.source,question:f.question?.slice(0,250),text:f.text.slice(0,600),
    })),
  }));
  return {wines,controls};
}

export function validInsight(data) {
  const out = {};
  for (const key of ['observation','hypothesis','practice']) {
    const value = data?.[key];
    if (typeof value!=='string' || !value.trim() || value.length>700 || /https?:|www\./i.test(value)) return null;
    out[key] = value.trim();
  }
  return out;
}
