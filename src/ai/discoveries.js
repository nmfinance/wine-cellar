import { acceptedScore, composition, styleOf, formatMean } from './profileCore.js';
import { traitName } from './portrait.js';
import { knownGrape } from './grapes.js';

const text = v => typeof v === 'string' ? v.trim().replace(/\s+/g,' ') : '';
const norm = v => text(v).toLowerCase().replace(/ё/g,'е');
const known = v => /\p{L}/u.test(text(v)) && !/^(?:неизвестн\S*|нет данных|не указан\S*|unknown|n\/a)$/iu.test(text(v));
const same = (v,w) => known(v) && norm(v) === norm(w);
// Родовое и частное название не дают двух независимых совпадений.
const family = v => /^(лимон|лайм|цитрус(ы)?|грейпфрут|апельсин|мандарин|цедра)$/.test(norm(v)) ? 'цитрус' : norm(v);
const distinct = values => [...new Set(values.map(family))];
const vintage = w => !w.nvFlag && /^\d{4}$/.test(w.year) ? String(w.year) : '';
const byDate = (a,b) => String(b.date || '').localeCompare(String(a.date || '')) ||
  String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || String(b.id).localeCompare(String(a.id));

// Здесь нужны именно два явных ответа. Восстановленные отметки остаются на графике.
const scales = [
  ['aromaIntensity','Интенсивность аромата','Какой аромат дольше оставался в памяти? Совпало ли это с силой первого впечатления?'],
  ['body','Тело','Вспомни вес вина во рту. Что помогало более плотному или более лёгкому вину сохранять баланс?'],
  ['acidity','Кислотность','Что поддерживало ощущение свежести в каждом бокале?'],
  ['tannins','Танины','Как различались ощущения на дёснах после глотка? В каком вине терпкость дольше сохранялась?'],
  ['sweetness','Сладость','В каком вине сладость в аромате совпала с ощущением на языке?'],
];
function marked(t,key) {
  const n = key==='aromaIntensity' ? t[key] : t.taste?.[key];
  if (Array.isArray(t.changedFields) && t.changedFields.includes(key) && Number.isFinite(n) && n>=0 && n<=100) return n;
}

function strongestDifference(a,b) {
  let best;
  for (const [key,label,question] of scales) {
    const first = marked(a,key), second = marked(b,key);
    if (first===undefined || second===undefined) continue;
    const diff = Math.abs(first-second);
    if (diff>=25 && (!best || diff>best.diff)) best = {label,question,first,second,diff};
  }
  return best;
}

// Цитаты уже прошли проверку источника и актуальности в noteSummary.
// Личные поправки относятся к профилю, их нельзя превращать в слова о двух бутылках.
function reactions(notes) {
  const index = new Map();
  for (const group of notes?.all || []) {
    if (group.answer || group.grape) continue;
    for (const x of group.examples) {
      if (!index.has(x.tastingId)) index.set(x.tastingId,new Map());
      const byTrait = index.get(x.tastingId);
      const prev = byTrait.get(group.key);
      if (prev && prev.reaction !== x.reaction) byTrait.set(group.key,null);
      else if (!byTrait.has(group.key)) byTrait.set(group.key,{...x,label:traitName(group)});
    }
  }
  return index;
}

function row(t,w,estates,signals) {
  const {names,blend} = composition(w);
  const site = estates.get(w.wineryId);
  const estate = estates.get(site?.passportId) || site;
  const year = vintage(w);
  const name = text(w.name);
  const aromaLabels = new Map();
  for (const v of Array.isArray(t.aromas) ? t.aromas : []) {
    if (known(v) && !aromaLabels.has(norm(v))) aromaLabels.set(norm(v),text(v).toLowerCase());
  }
  return {t,w,year,aromas:[...aromaLabels.values()],families:distinct([...aromaLabels.values()]),
    style:styleOf(w),label:[name,year].filter(Boolean).join(' '),
    grape:!blend && names.length === 1 ? knownGrape(names[0]) : null,
    estate:text(estate?.name) || text(w.wineryName),passport:estate?.id,signals:signals.get(t.id),
    aromaKeys:aromaLabels,country:known(w.country)?norm(w.country):'',region:known(w.region)?norm(w.region):'',
    price:w.source !== 'winelist' && t.place !== 'restaurant' && w.currency === 'RUB' &&
      Number.isFinite(w.price) && w.price > 0 ? w.price : null};
}

function sharedReaction(a,b) {
  for (const [key,x] of a.signals || []) {
    const y = b.signals?.get(key);
    if (x && y && x.reaction !== y.reaction) return [x,y];
  }
  for (const [key,x] of a.signals || []) {
    const y = b.signals?.get(key);
    if (x && y) return [x,y];
  }
}

// Условия выбора не читают старые ползунки. Визуализация шкал строится отдельно.
function compare(a,b) {
  const x = a.w, y = b.w;
  const sameCountry = a.country === b.country && !!a.country;
  const abroad = !sameCountry && !!a.country && !!b.country;
  const projectA = a.passport || x.wineryId, projectB = b.passport || y.wineryId;
  const sameEstate = !abroad && !x.geoAmbiguous && !y.geoAmbiguous && (projectA && projectB
    ? projectA === projectB : sameCountry && same(a.estate,b.estate));
  const region = sameCountry && a.region === b.region && !!a.region;
  const style = a.style === b.style && x.color === y.color && ['red','rose','white','orange'].includes(x.color)
    && !a.style.includes('неизвестна');
  const gap = Math.abs(Math.round(a.t.totalScore*100) - Math.round(b.t.totalScore*100));
  const high = Math.min(a.t.totalScore,b.t.totalScore) >= 8;
  if (!sameEstate && !region && !style) return null;
  const common = [];
  for (const [k,v] of a.aromaKeys) if (b.aromaKeys.has(k)) common.push(v);
  const facets = distinct(common);
  const shared = facets.slice(0,3).map(k=>common.find(v=>family(v)===k)).join(', ');
  const signal = sharedReaction(a,b);
  const contrast = signal && signal[0].reaction !== signal[1].reaction;
  const tint = x.color === 'orange' && !x.sparkling && !x.fortified;
  const pair = (kind,rank,title,body,question) => ({
    kind,rank,title,body,question,common,facets,signal,rows:[a,b],key:JSON.stringify([a.t.id,b.t.id]),
  });
  if (sameEstate && same(x.name,y.name)) {
    if (!a.year || !b.year || a.year === b.year || !style) return null;
    return pair('vintage',100,'Одно вино, два урожая',
      'Ты попробовал «'+text(x.name)+'» двух лет — '+a.year+' и '+b.year+'.',
      'Какая черта сохранилась в обоих бокалах? На впечатление могут влиять и возраст вина, и условия подачи.');
  }
  if (sameEstate) return pair('estate',95,'Два вина одного хозяйства',
    (a.estate || b.estate || 'Одна винодельня')+' · '+(gap<=30 ? 'ты поставил почти одинаковые оценки.' :
      'разница в твоих оценках — '+(gap/100).toLocaleString('ru-RU')+' из 10.'),
    'Если убрать этикетки, как бы ты узнал почерк винодельни? Сравни ароматы и ощущения после глотка.');
  if (a.grape && a.grape === b.grape && abroad && style) return pair('grape',90,'Один сорт в двух странах',
    'В обеих карточках указан один сорт — '+a.grape+'. Страны разные — '+x.country+' и '+y.country+'.',
    'Есть ли общий аромат? Подумай, что ещё, кроме места, могло повлиять на различия двух вин.');
  if (region && x.color && x.color===y.color && (common.length || signal) &&
      x.sparkling !== y.sparkling && [x,y].every(w=>typeof w.sparkling === 'boolean' && !w.fortified)) {
    return pair('region',85,'Тихое и игристое из одного региона',
      text(x.region)+' · '+(shared ? 'в обоих винах ты отметил похожие ноты — '+shared+'.' : 'в обеих записях ты упомянул «'+signal[0].label.toLowerCase()+'».'),
      'Вспомни первый глоток. Где свежесть ощущалась сильнее и как долго она сохранялась?');
  }
  if (!style) return null;
  if (contrast) return pair('contrast',84,'Один признак, разные реакции',
    'В обеих записях есть «'+signal[0].label.toLowerCase()+'». В одном вине эта черта понравилась, в другом помешала.',
    'Перечитай две записи. С какими другими ощущениями эта черта сочеталась лучше?');
  const difference = gap<=30 && strongestDifference(a.t,b.t);
  if (difference) return pair('scale',83,'Близкие оценки, разные ощущения',
    'Ты оценил вина с разницей не больше 0,3 балла. '+difference.label+' по твоим отметкам — '+
      difference.first+' и '+difference.second+' из 100.',difference.question);
  if (gap<=30 && a.price && b.price && Math.max(a.price,b.price)>=2*Math.min(a.price,b.price)) {
    return pair('price',82,'Близкие оценки при разной цене',
      'Цены за бутылку отличаются как минимум вдвое. Разница оценок в пределах 0,3 из 10.',
      'Какую бутылку ты бы выбрал ещё раз, если бы не видел цен?');
  }
  if (high && !gap && abroad && x.sparkling && y.sparkling && x.color==='rose') {
    return pair('rose',81,'Два розовых игристых с одной оценкой',
      'Оба получили '+formatMean(a.t.totalScore)+' из 10. Попробуй вспомнить, чем каждое заслужило эту оценку.',
      'Как различались свежесть, плотность и характер пузырьков? Сравни свои отметки на графике.');
  }
  if (high && gap<=40 && abroad && (common.length || tint)) return pair('countries',80,
    tint ? 'Два оранжевых из разных стран' : 'Две страны, близкие оценки',
    'Оба вина получили от 8 баллов.'+(shared ? ' Общие ноты — '+shared+'.' : ''),
    tint ? 'Что запомнилось в каждом — аромат, терпкость или свежесть? Сравни ощущения во рту с первым впечатлением от аромата.'
      : 'За что ты высоко оценил каждое вино? Попробуй вспомнить, как менялся аромат в бокале.');
  if (signal) return pair('reaction',75,'В двух заметках есть общее',
    '«'+signal[0].label+'» — '+(signal[0].reaction==='like' ? 'эту черту ты похвалил дважды.' : 'эта черта дважды тебе помешала.'),
    'Какие ещё ощущения ты описал рядом? Два примера дают повод присмотреться к сочетанию.');
  if (facets.length >= 2 && (gap>=100 || facets.length>=3)) return pair('aroma',gap>=150?76:60,
    gap>=150 ? 'Похожие ароматы, разные оценки' : 'Знакомые ароматы',
    'В двух записях совпали ноты — '+shared+'.',
    'Вспомни, какая нота звучала первой и что осталось после глотка. Где сочетание понравилось больше?');
  return null;
}

// Каждое вино представлено последней оценённой дегустацией. По одной
// наиболее содержательной паре с более ранними винами, без зеркальных дублей.
export function tastingRows(tastings,wines,wineries=[],notes) {
  const catalog = new Map(wines.map(w=>[w.id,w]));
  const estates = new Map(wineries.map(w=>[w.id,w]));
  const signals = reactions(notes);
  const seen = new Set(), rows = [];
  for (const t of tastings.filter(acceptedScore).sort(byDate)) {
    const w = catalog.get(t.wineId);
    if (!w || !known(w.name) || seen.has(w.id)) continue;
    seen.add(w.id);
    rows.push(row(t,w,estates,signals));
  }
  return rows;
}

export function discoveries(...inputs) {
  return compareRows(tastingRows(...inputs));
}

export function compareRows(rows) {
  const counts = new Map(), used = new Set(), results = [];
  for (const r of rows) for (const f of r.families) counts.set(f,(counts.get(f)||0)+1);
  for (let i=0;i<rows.length;i++) {
    let best, priority = -Infinity;
    for (let j=i+1;j<rows.length;j++) {
      const p = compare(rows[i],rows[j]);
      if (!p) continue;
      // Не повторяем одну и ту же подсказку про набор ароматов.
      const signature = [...p.facets].sort().join('|');
      if (p.kind==='aroma' && used.has(signature)) continue;
      const rarity = p.facets.reduce((n,k)=>n+1/counts.get(k),0);
      const weak = p.kind==='countries' && p.facets.length===1 && counts.get(signature)>=4;
      const weight = p.rank + Math.min(3,rarity) + (p.signal ? 4 : 0) - (weak ? 12 : 0);
      if (weight>priority) {best=p; priority=weight;}
    }
    if (best) {
      if (best.kind==='aroma') used.add([...best.facets].sort().join('|'));
      results.push(best);
    }
  }
  // Сначала показываем свежий пример каждой темы, затем остальные сравнения.
  const themes = new Set(), featured = [], more = [];
  for (const p of results) {
    if (themes.has(p.title)) more.push(p);
    else { themes.add(p.title); featured.push(p); }
  }
  return [...featured,...more];
}

// Ответ проверяется только по отмеченным данным этой пары.
export function memoryQuestions({rows}) {
  const [a,b] = rows;
  if (same(a.label,b.label)) return [];
  const questions = [];
  const pick = [...String(a.t.id)].reduce((n,c)=>n+c.charCodeAt(0),0)%2;
  for (const i of [pick,1-pick]) {
    const other = rows[1-i];
    const note = rows[i].aromas.find(v=>!other.families.includes(family(v)));
    if (note && other.aromas.length) {
      questions.push({prompt:'В какой из двух записей ты отметил аромат «'+note+'»?',correct:i,
        why:'Аромат «'+note+'» ты отметил только в записи «'+rows[i].label+'». В другой записи ты отметил '+other.aromas.slice(0,3).join(', ')+'.'});
      break;
    }
  }
  if (a.passport && b.passport && a.passport!==b.passport && known(a.estate) && known(b.estate) &&
      !same(a.estate,b.estate) && !a.w.geoAmbiguous && !b.w.geoAmbiguous) {
    questions.push({prompt:'Какое вино в дневнике связано с хозяйством «'+rows[1-pick].estate+'»?',correct:1-pick,
      why:'По паспортам хозяйств '+a.label+' — '+a.estate+', '+b.label+' — '+b.estate+'.'});
  }
  if (a.region && b.region && a.region!==b.region && (a.country===b.country || pick===0)) {
    questions.push({prompt:'У какого вина указан регион «'+rows[pick].w.region+'»?',correct:pick,
      why:'Запомни пару регионов. '+a.label+' — '+a.w.region+', '+b.label+' — '+b.w.region+'.'});
  } else if (a.country && b.country && a.country!==b.country) {
    questions.push({prompt:'У какого вина указана страна «'+rows[pick].w.country+'»?',correct:pick,
      why:'В дневнике '+a.label+' — '+a.w.country+', '+b.label+' — '+b.w.country+'.'});
  }
  if (formatMean(a.t.totalScore)!==formatMean(b.t.totalScore)) questions.push({
    prompt:'Какое вино ты оценил выше в этой паре?',correct:Number(b.t.totalScore>a.t.totalScore),
    why:'По последним оценкам '+a.label+' — '+formatMean(a.t.totalScore)+', '+b.label+' — '+formatMean(b.t.totalScore)+'. Разница — '+formatMean(Math.abs(b.t.totalScore-a.t.totalScore))+' из 10.'});
  return questions;
}
