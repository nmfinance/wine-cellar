// Словарь одновременно задаёт допустимый ответ модели и подписи в профиле.
// При изменении смысла признаков или текста задания обновить версию разбора.
const version = 1;
export const traits = {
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

export async function prepareNotes(tastings) {
  const documents = tastings.map(t => ({t, fields:noteFields(t)})).filter(d => d.fields.length);
  return Promise.all(documents.map(async ({t,fields}) => {
    const bytes = new TextEncoder().encode(JSON.stringify([version,fields]));
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    const stamp = Array.from(digest, n => n.toString(16).padStart(2,'0')).join('');
    const saved = t.tasteAnalysis?.stamp === stamp ? t.tasteAnalysis : null;
    return {t, fields, stamp, saved};
  }));
}

const allowed = s => s && typeof s.trait === 'string' && Object.hasOwn(traits,s.trait) &&
  (s.reaction === 'like' || s.reaction === 'dislike');

// Принимаем только проверяемые цитаты автора, никогда текст вопроса или пересказ.
// В базе остаются смещения в исходной записи. Пустой массив означает нейтральное описание.
export function parseSignals(items, index, fields) {
  if (!Array.isArray(items)) return null;
  const matches = items.filter(x => x?.index === index);
  if (matches.length !== 1) return null;
  const { signals } = matches[0];
  if (!Array.isArray(signals) || signals.length > 6) return null;
  const result = [];
  for (const signal of signals) {
    if (!allowed(signal)) return null;
    const field = fields.find(f => f.source === signal.source);
    const quote = clean(signal.quote);
    const start = field?.text.indexOf(quote) ?? -1;
    if (!quote || start < 0 || quote.length > 180) return null;
    const { trait, reaction, source } = signal;
    if (!result.some(s => s.trait === trait && s.reaction === reaction)) {
      result.push({trait,reaction,source,start,length:quote.length});
    }
  }
  return result;
}

export function evidence(doc) {
  const result = [];
  if (!Array.isArray(doc.saved?.signals)) return result;
  for (const s of doc.saved.signals) {
    if (!allowed(s)) continue;
    const field = doc.fields.find(f => f.source === s.source);
    if (!field || !Number.isInteger(s.start) || s.start < 0 || !Number.isInteger(s.length) ||
        s.length < 1 || s.length > 180 || s.start + s.length > field.text.length) continue;
    result.push({trait:s.trait, reaction:s.reaction, question:field.question,
      afterAir:s.source === 'air', quote:field.text.slice(s.start,s.start + s.length)});
  }
  return result;
}

// Одна позиция на вино и признак. Противоположные оценки остаются видны обе.
// В сводку для советов идут только совпадения у разных вин одного стиля без возражений.
export function noteSummary(docs, styles) {
  const wines = new Map(styles.flatMap(g => g.examples.map(w => [w.id,{...w,style:g.style}])));
  const groups = new Map();
  let total = 0, done = 0, deferred = 0;
  for (const doc of docs) {
    const { t,saved } = doc;
    const wine = wines.get(t.wineId);
    if (!wine) continue;
    total++;
    if (!Array.isArray(saved?.signals)) {
      if (saved?.retryAt > Date.now()) deferred++;
      continue;
    }
    done++;
    for (const signal of evidence(doc)) {
      const { trait,reaction } = signal;
      const key = wine.style + '|' + trait;
      if (!groups.has(key)) groups.set(key, {
        key, style:wine.style, label:traits[trait], like:new Set(), dislike:new Set(), examples:[],
      });
      const group = groups.get(key);
      group[reaction].add(wine.id);
      group.examples.push({...signal, tastingId:t.id, name:wine.name, date:t.date});
    }
  }
  const patterns = [...groups.values()].map(g => ({
    ...g, like:g.like.size, dislike:g.dislike.size, n:new Set([...g.like,...g.dislike]).size,
    examples:g.examples.sort((a,b) => String(b.date).localeCompare(String(a.date))),
  })).sort((a,b) => b.n - a.n || a.label.localeCompare(b.label,'ru'));
  return {total,done,deferred,patterns};
}

export function noteAdvice(notes, style) {
  const groups = notes?.patterns.filter(g => g.n >= 2 && !(g.like && g.dislike) &&
    (!style || style === g.style)).slice(0,5) || [];
  if (!groups.length) return '';
  return ['Повторяющиеся реакции в записях. Учитывай только для указанного стиля.',
    ...groups.map(g => [g.style, g.like ? 'понравилось' : 'мешало', g.label,
      'разных вин — ' + g.n].join(' · '))].join('\n');
}
