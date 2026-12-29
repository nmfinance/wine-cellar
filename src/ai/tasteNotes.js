import { declarations, knownGrape } from './grapes.js';

// Словарь одновременно задаёт допустимый ответ модели и подписи в профиле.
// При изменении смысла признаков или текста задания обновить версию разбора.
const version = 2;
export const traits = {
  food_pairing:'Гастрономичность', grape:'Сорт', grip_freshness:'Танинная терпкость и свежесть',
  sweet_grip:'Сочетание сладости и терпкости', graphite_cedar:'Оттенки графита или кедра',
  saline:'Солоноватая свежесть', zest:'Цедра', structure:'Структура', depth:'Глубина',
  elegant:'Элегантность', development:'Раскрытие в бокале', berry:'Ягодные ноты',
  balance:'Баланс', imbalance:'Дисбаланс', drinkability:'Лёгкость питья', complexity:'Сложность',
  freshness:'Свежесть', high_acid:'Выраженная кислотность', low_acid:'Низкая кислотность',
  sweet_nose:'Сладкие ноты в аромате', sweet_palate:'Сладость во вкусе', dry_palate:'Сухость во вкусе',
  soft_tannin:'Мягкие танины', firm_tannin:'Плотные танины', light_body:'Лёгкое тело',
  full_body:'Полное тело', alcohol:'Заметный алкоголь', oak:'Заметный дуб',
  fruit:'Фруктовые ноты', floral:'Цветочные ноты', mineral:'Минеральность',
  spice:'Пряность', vanilla:'Ваниль', toast:'Хлебные ноты', honey:'Медовые ноты',
  bitter:'Горчинка', creamy:'Сливочная текстура', bubbles:'Игра пузырьков',
  long_finish:'Долгое послевкусие', short_finish:'Короткое послевкусие',
  intense_nose:'Яркий аромат', muted_nose:'Сдержанный аромат', aeration:'Изменение после аэрации',
};

const clean = v => typeof v === 'string' ? v.trim() : '';
export function noteFields(t) {
  const fields = [];
  function add(source, value, question) {
    const text = clean(value);
    if (text) fields.push({ source, text, ...(clean(question) && { question:clean(question) }) });
  }
  add('now', t.notesNow);
  add('air', t.aerationNotes);
  if (Array.isArray(t.aiQuestions)) t.aiQuestions.forEach((q,i) => add('a'+i, q?.answer, q?.question));
  return fields;
}

async function fingerprint(fields, revision) {
  const bytes = new TextEncoder().encode(JSON.stringify([revision,fields]));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return Array.from(digest, n => n.toString(16).padStart(2,'0')).join('');
}

export async function prepareNotes(tastings) {
  const documents = tastings.map(t => ({t, fields:noteFields(t)})).filter(d => d.fields.length);
  return Promise.all(documents.map(async ({t,fields}) => {
    const stamp = await fingerprint(fields,version);
    const saved = t.tasteAnalysis?.stamp === stamp ? t.tasteAnalysis : null;
    // В ожидании обновления можно читать подтверждённый разбор P24.2.
    // Если исходный текст изменился, старые цитаты и выводы сразу исчезают.
    const old = saved ? saved.previous : t.tasteAnalysis;
    const previous = Array.isArray(old?.signals) && old.stamp === await fingerprint(fields,1)
      ? {stamp:old.stamp, signals:old.signals} : null;
    return {t, fields, stamp, saved, previous};
  }));
}

const allowed = s => s && typeof s.trait === 'string' && Object.hasOwn(traits,s.trait) &&
  (s.reaction === 'like' || s.reaction === 'dislike');

// Один отклик на несколько свойств оставляем целым. Короткое подтверждение
// наличия аромата без оценки само по себе ничего не говорит о предпочтениях.
function contextual(field) {
  if (!field.question) return null;
  const text = field.text.toLowerCase().replace(/[,.!?…]+/g,' ').replace(/\s+/g,' ').trim();
  if (/^(да|нет|да есть|есть|точно|да это так|да это верно подмечено|нет не чувствую)$/.test(text)) return 'neutral';
  // Только отсылка к вопросу. Если автор сам называет свойство, разбираем его обычным путём.
  const generic = /^(да|нет|есть|такое|это|мне|очень|точно|действительно|и|но|не|круто|нравится|понравилось|люблю|обожаю|отлично|неприятно)$/;
  if (!text.split(' ').every(word => generic.test(word)) ||
      !/(нравится|понравилось|люблю|обожаю|круто|отлично|неприятно)/.test(text)) return null;
  const negative = /(?:^| )(не (?:очень )?(?:нравится|понравилось|люблю)|неприятно)(?: |$)/.test(text);
  const reaction = negative ? 'dislike' : 'like';
  const question = field.question.toLowerCase();
  if (/(танин|терпк)/.test(question) && /свежест/.test(question)) return {trait:'grip_freshness',reaction};
  if (/графит/.test(question) && /кедр/.test(question)) return {trait:'graphite_cedar',reaction};
  return null;
}

function supplement(field, add) {
  const {source,text} = field;
  for (const claim of declarations(text)) add({...claim,source,trait:'grape'});
  const context = contextual(field);
  if (context && context !== 'neutral' && text.length <= 180) add({...context,source,quote:text});
  for (const sentence of text.split(/[.!?\n]|,\s*но\s+/i)) {
    const quote = sentence.trim();
    if (quote.length > 180 || /(?:^|\s)(не|нет|слишком|хуже|мало|совсем)\s|непитк|негастрономич|неудоб|меша|разочар|невкус|плох|ужас/i.test(quote)) continue;
    const easy = /(?:^|[\s,])питк(?:ое|ий|ая|ость|ие)(?:$|[\s,])/i.test(quote);
    const food = /гастрономичн/i.test(quote);
    if (!(easy && food) && !/(нравится|понравил|хорош|обожаю|отличн|люблю|таким и долж)/i.test(quote)) continue;
    if (easy) add({trait:'drinkability',source,quote,reaction:'like'});
    if (food) add({trait:'food_pairing',source,quote,reaction:'like'});
  }
}

// В базе только смещения в полях автора, без текста ответа модели.
// У сортов сохраняем также позицию названия для локального показа редких сортов.
export function parseSignals(items, index, fields) {
  if (!Array.isArray(items)) return null;
  const matches = items.filter(x => x?.index === index);
  if (matches.length !== 1) return null;
  const { signals } = matches[0];
  if (!Array.isArray(signals) || signals.length > 10) return null;
  const result = [];
  const seen = new Set();
  function add(signal) {
    if (!allowed(signal)) return false;
    const field = fields.find(f => f.source === signal.source);
    const quote = clean(signal.quote);
    if (!field || !quote || quote.length > 180 || !field.text.includes(quote)) return false;
    const context = contextual(field);
    if (context === 'neutral') return true;
    const {source} = signal;
    const {trait,reaction} = context || signal;
    const fragment = context && field.text.length <= 180 ? field.text : quote;
    const entry = {trait,reaction,source,start:field.text.indexOf(fragment),length:fragment.length};
    let grape = '';
    if (trait === 'grape') {
      const term = clean(signal.grape);
      const offset = quote.toLowerCase().indexOf(term.toLowerCase());
      if (!/^[\p{L}][\p{L} -]{1,48}$/u.test(term) || offset < 0 ||
          !/(люблю|обожаю|нравится|любим|предпочитаю|терпеть не могу|не переношу)/i.test(quote)) return true;
      if (/[\p{L}]/u.test(quote[offset-1] || '') || /[\p{L}]/u.test(quote[offset+term.length] || '')) return true;
      grape = knownGrape(term) || term.toLowerCase();
      // Учитываем отрицание даже при ошибочном знаке в ответе ИИ.
      const direct = declarations(field.text).find(d => knownGrape(d.grape) === grape && d.quote.includes(quote));
      if (direct) entry.reaction = direct.reaction;
      entry.grapeStart = offset;
      entry.grapeLength = term.length;
    }
    const key = [trait,entry.reaction,grape].join('|');
    if (!seen.has(key)) {
      seen.add(key);
      result.push(entry);
    }
    return true;
  }
  for (const signal of signals) if (!add(signal)) return null;
  for (const field of fields) supplement(field,add);
  return result;
}

// Короткий фрагмент может обрываться прямо перед оговоркой. Проверяем
// предложение автора при чтении, в том числе для уже сохранённых разборов.
function contradictsComplexity(text,start,quote) {
  const before = text.slice(0,start).split(/[.!?…\n]/).at(-1);
  const after = text.slice(start+quote.length).split(/[.!?…\n]/)[0];
  const sentence = (before+quote+after).toLowerCase().replace(/ё/g,'е');
  // «Сложный аромат, но простой вкус» допускает похвалу отдельному свойству.
  if (/(?:^|[^\p{L}])(?:сложн|многослойн|многогранн)/iu.test(quote)) return false;
  const direct = sentence.replace(/(?:^|[^\p{L}])не\s+(?:такое\s+)?(?:уж\s+)?(?:и\s+)?прост(?:ое|ой|ая|ые|ым|ую)(?!\p{L})/gu,' ');
  return /(?:^|[^\p{L}])(?:прост(?:ое|ой|ая|ые|ым|ую)|несложн\p{L}*|незамысловат\p{L}*|без сложности)(?!\p{L})/u.test(direct);
}

export function evidence(doc) {
  const result = [];
  const signals = doc.saved?.signals ?? doc.previous?.signals;
  if (!Array.isArray(signals)) return result;
  for (const s of signals) {
    if (!allowed(s)) continue;
    const field = doc.fields.find(f => f.source === s.source);
    if (!field || !Number.isInteger(s.start) || s.start < 0 || !Number.isInteger(s.length) ||
        s.length < 1 || s.length > 180 || s.start + s.length > field.text.length) continue;
    const quote = field.text.slice(s.start,s.start + s.length);
    if (s.trait === 'complexity' && s.reaction === 'like' && contradictsComplexity(field.text,s.start,quote)) continue;
    let grape;
    if (s.trait === 'grape') {
      if (!Number.isInteger(s.grapeStart) || s.grapeStart < 0 || !Number.isInteger(s.grapeLength) ||
          s.grapeLength < 2 || s.grapeStart + s.grapeLength > quote.length) continue;
      const term = quote.slice(s.grapeStart,s.grapeStart + s.grapeLength);
      grape = knownGrape(term) || term;
    }
    result.push({trait:s.trait, reaction:s.reaction, question:field.question, grape,
      afterAir:s.source === 'air', quote});
  }
  return result;
}

const tiers = ['Предположение','Наблюдение','Устойчивое предпочтение'];
const signalKey = signal => signal.grape ? 'grape|' + signal.grape.toLowerCase() : signal.trait;

// Состояние признаков в момент завершения разбора. Не копируем текст и названия вин.
export function snapshotCounts(documents) {
  const groups = new Map();
  for (const doc of documents) {
    for (const signal of evidence(doc)) {
      collect(groups,signalKey(signal),signal,{id:doc.t.wineId},doc.t,null);
    }
  }
  return new Map(ranked([...groups.values()]).map(({key,n,like,dislike})=>[key,{key,n,like,dislike}]));
}

export function snapshotFor(doc,counts) {
  const keys = new Set(evidence(doc).map(signalKey));
  return [...keys].map(key=>counts.get(key)).filter(Boolean);
}

function collect(groups, key, signal, wine, t, style) {
  const { trait,grape,reaction } = signal;
  if (!groups.has(key)) groups.set(key, {
    key, trait, grape, style, label:grape ? 'Сорт · ' + grape : traits[trait],
    styles:new Set(), like:new Set(), dislike:new Set(), examples:[],
  });
  const group = groups.get(key);
  group.styles.add(wine.style);
  group[reaction].add(wine.id);
  group.examples.push({...signal, tastingId:t.id, wineId:wine.id, name:wine.name, date:t.date, style:wine.style});
}

function ranked(groups) {
  return groups.map(g => {
    const n = new Set([...g.like,...g.dislike]).size;
    const mixed = g.like.size > 0 && g.dislike.size > 0;
    return {
      ...g, like:g.like.size, dislike:g.dislike.size, n, mixed, styles:[...g.styles].sort(),
      tier:mixed ? null : tiers[Math.min(n,3)-1],
      examples:g.examples.sort((a,b) => String(b.date).localeCompare(String(a.date))),
    };
  }).sort((a,b) => Number(a.mixed)-Number(b.mixed) || b.n-a.n || a.label.localeCompare(b.label,'ru'));
}

// У каждого вина один голос в своей группе и один в независимом общем подсчёте.
// Прямое высказывание о сорте не относится к стилю конкретной бутылки.
export function noteSummary(docs, styles, feedback) {
  const wines = new Map(styles.flatMap(g => g.examples.map(w => [w.id,{...w,style:g.style}])));
  const byStyle = new Map(), overall = new Map();
  let total = 0, done = 0, deferred = 0, updating = 0;
  for (const doc of docs) {
    const {t,saved,previous} = doc;
    const wine = wines.get(t.wineId);
    if (!wine) continue;
    total++;
    if (Array.isArray(saved?.signals)) done++;
    else {
      if (saved?.retryAt > Date.now()) deferred++;
      if (!previous) continue;
      updating++;
    }
    for (const signal of evidence(doc)) {
      const key = signalKey(signal);
      collect(overall,key,signal,wine,t,null);
      if (!signal.grape) collect(byStyle,wine.style+'|'+key,signal,wine,t,wine.style);
    }
  }
  const patterns = ranked([...byStyle.values()]);
  const all = ranked([...overall.values()]);
  const general = all.filter(g => g.styles.length >= 2 || g.grape);
  for (const group of [...all,...patterns]) {
    const answer = feedback?.[group.grape ? group.key : group.trait]?.answer;
    if (['like','dislike','skip'].includes(answer)) group.answer = answer;
  }
  return {total,done,deferred,updating,patterns,general,all};
}

// Одиночный прямой ответ о сорте передаём как слова автора, не как закономерность.
// За пределы устройства уходят только названия из словаря. Цитаты остаются локально.
export function noteAdvice(notes, style, grapes = []) {
  if (!notes) return '';
  const applies = g => !g.grape || (knownGrape(g.grape) && (!style || grapes.includes(g.grape)));
  const confirmed = (notes.all || []).filter(g => g.answer && g.answer !== 'skip' && applies(g));
  const global = notes.general.filter(g => !g.answer && !g.mixed && applies(g));
  const local = notes.patterns.filter(g => !g.answer && g.n >= 2 && !g.mixed && (!style || style === g.style));
  const lines = [];
  for (const g of confirmed) {
    lines.push('Пользователь уточнил лично · ' + (g.answer === 'like' ? 'нравится' : 'не нравится') + ' · ' + g.label);
  }
  for (const g of global.slice(0,8)) {
    const scope = g.grape ? 'Прямая оценка сорта' : 'В разных стилях';
    lines.push([scope,g.like ? 'нравится' : 'не нравится',g.label,'разных вин — ' + g.n,g.tier].join(' · '));
  }
  for (const g of local.slice(0,6)) {
    lines.push([g.style,g.like ? 'понравилось' : 'мешало',g.label,'разных вин — ' + g.n,g.tier].join(' · '));
  }
  if (!lines.length) return '';
  return ['Реакции из записей. Общие и стилевые выводы могут опираться на одни вина. Не складывай их.',
    'Наблюдения проверяй осторожно. Прямое мнение о сорте не гарантирует, что понравится любая бутылка.',
    ...lines].join('\n');
}
