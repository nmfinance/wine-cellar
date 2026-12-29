// P24.1. Чистый расчёт по текущим записям. За пределы устройства идёт
// только formatTasteProfile, без wineId, ссылок, ответов и заметок.
import { noteAdvice } from './tasteNotes.js';

const colors = { white:'Белые', red:'Красные', rose:'Розовые', orange:'Оранжевые' };
const sweetness = { dry:'сухие', semidry:'полусухие', semisweet:'полусладкие', sweet:'сладкие' };
const clean = s => typeof s === 'string' ? s.trim().replace(/\s+/g,' ') : '';
const key = s => clean(s).toLowerCase().replace(/ё/g,'е');
const decimal = new Intl.NumberFormat('ru-RU', { minimumFractionDigits:2, maximumFractionDigits:2 });
export const formatMean = score => score == null ? '—' : decimal.format(score);

const mean = a => a.length ? a.reduce((sum,n) => sum + n, 0) / a.length : null;
const scoreMean = rows => mean(rows.map(x => x.score).filter(Number.isFinite));
const acceptedScore = t => Number.isFinite(t.totalScore) && t.totalScore >= 0 && t.totalScore <= 10 &&
  (!Array.isArray(t.changedFields) || t.changedFields.some(k => typeof k === 'string' && k.startsWith('score.')));
export const repeatAnswers = { yes:'Да', unsure:'Не уверен', no:'Нет' };

// Официальные варианты названия Pinot Noir — plantgrape.fr/fr/varietes/varietes-a-fruits/218
const synonyms = new Map([
  ['пино неро','Пино Нуар'], ['pinot nero','Пино Нуар'], ['pinot noir','Пино Нуар'], ['пино нуар','Пино Нуар'],
  ['chardonnay','Шардоне'], ['merlot','Мерло'], ['cabernet sauvignon','Каберне Совиньон'],
  ['sauvignon blanc','Совиньон Блан'], ['pinot meunier','Пино Менье'],
]);

export function composition(wine) {
  const values = new Map();
  let partial = false;
  const grapes = Array.isArray(wine.grapes) ? wine.grapes : [wine.grapes];
  for (const g of grapes) {
    const name = clean(typeof g === 'string' ? g : g?.name);
    if (!name || Number(g.percent) === 0 && g.percent != null && g.percent !== '') continue;
    if (Number(g.percent) > 0 && Number(g.percent) < 100) partial = true;
    if (/\b\d{1,2}(?:[.,]\d+)?\s*%/.test(name)) partial = true;
    for (const raw of name.split(/[,;+\/]/)) {
      const part = clean(raw.replace(/\d+(?:[.,]\d+)?\s*%/g, ''));
      const label = synonyms.get(key(part)) || part;
      if (label) values.set(key(label), label);
    }
  }
  const names = [...values.values()].sort((a,b) => a.localeCompare(b,'ru'));
  const blend = names.length > 1 || (names.length === 1 && partial);
  return { names, blend };
}

function family(w) {
  if (w.fortified) return 'Креплёные';
  if (w.sparkling) return 'Игристые';
  return colors[w.color] ? colors[w.color] + ' тихие' : 'Другие тихие';
}
export function styleOf(w) {
  const sugar = sweetness[key(w.sweetness).replace(/[- ]/g,'')];
  return family(w) + (sugar ? ' · ' + sugar : ' · сладость неизвестна');
}

const senses = {
  acidity:['Низкая кислотность','Средняя кислотность','Высокая кислотность'],
  body:['Лёгкое тело','Среднее тело','Полное тело'],
  tannins:['Мягкие танины','Умеренные танины','Жёсткие танины'],
  sweetness:['Сухость во вкусе','Умеренная сладость','Выраженная сладость'],
  balance:['Слабый баланс','Умеренный баланс','Гармоничность'],
  finishLength:['Короткое послевкусие','Среднее послевкусие','Долгое послевкусие'],
};
function observations(records) {
  const out = {};
  for (const [k,labels] of Object.entries(senses)) {
    const values = records.filter(t => t.changedFields?.includes(k))
      .map(t => k === 'finishLength' ? t[k] : t.taste?.[k])
      .filter(n => Number.isFinite(n) && n >= 0 && n <= 100);
    if (values.length) out[k] = labels[Math.min(2, Math.floor(mean(values) * 3 / 100))];
  }
  return out;
}

function groupBy(rows, id) {
  const groups = new Map();
  for (const x of rows) {
    const k = id(x);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(x);
  }
  return groups;
}

// Одно вино даёт один голос. Дата дегустации важнее даты редактирования.
export function tastedWines(tastings, wines) {
  const history = groupBy(tastings, t => t.wineId);
  const rows = [];
  for (const wine of wines) {
    const records = history.get(wine.id);
    if (!records?.length) continue;
    records.sort((a,b) => (b.date || '').localeCompare(a.date || '') ||
      (b.createdAt || '').localeCompare(a.createdAt || '') || String(b.id).localeCompare(String(a.id)));
    const reaction = records.find(t => Object.hasOwn(repeatAnswers,t.wouldRepeat));
    const { names, blend } = composition(wine);
    rows.push({
      wine, style:styleOf(wine), names, blend, count:records.length,
      score:mean(records.filter(acceptedScore).map(t => t.totalScore)),
      aromas:[...new Map(records.flatMap(t => t.aromas ?? []).map(clean).filter(Boolean)
        .map(a => [key(a),a.toLowerCase()])).values()],
      repeat:reaction?.wouldRepeat || null,
      venue:records.every(t => t.place === 'restaurant') ? 'restaurant' :
        records.every(t => t.place === 'home') ? 'home' : null,
      senses:observations(records),
    });
  }
  return rows;
}

function counts(values) {
  return [...groupBy(values, key).values()].map(a => [a[0], a.length])
    .sort(([a,n],[b,m]) => m - n || a.localeCompare(b,'ru'));
}

export function comparablePrices(wines, tastings) {
  const restaurant = new Set(tastings.filter(t => t.place === 'restaurant').map(t => t.wineId));
  return wines.filter(w => w.source !== 'winelist' && !restaurant.has(w.id) &&
    w.currency === 'RUB' && Number.isFinite(w.price) && w.price > 0).map(w => w.price).sort((a,b) => a-b);
}

function reactions(rows) {
  const result = { yes:0, no:0, unsure:0 };
  for (const row of rows) if (row.repeat) result[row.repeat]++;
  return result;
}

const examples = rows => rows.map(x => ({
  id:x.wine.id, name:x.wine.name, year:x.wine.year, score:x.score, repeat:x.repeat,
})).sort((a,b) => (b.score ?? -1) - (a.score ?? -1));

function summary(rows) {
  const scored = rows.filter(x => x.score != null);
  return { n:rows.length, rated:scored.length, avg:scoreMean(scored), repeat:reactions(rows),
    examples:examples(rows) };
}

// Сравнение с остальными винами того же стиля, без пересечения групп.
// При отсутствии отметки о текстуре или аромате позиция не участвует в сравнении.
function compare(rows, style) {
  const groups = new Map();
  function add(row, kind, label, available) {
    const id = kind + '|' + key(label);
    if (!groups.has(id)) groups.set(id, {kind,label,available,selected:new Set()});
    groups.get(id).selected.add(row);
  }
  for (const row of rows) {
    if (row.score == null) continue;
    for (const grape of row.names) {
      add(row, row.blend ? 'blend' : 'solo', grape, r => r.names.length && r.blend === row.blend);
    }
    const region = clean(row.wine.region);
    if (region) add(row,'region',[region, clean(row.wine.country)].filter(Boolean).join(' · '), r => clean(r.wine.region));
    for (const [field,label] of Object.entries(row.senses)) add(row,'sense',label,r => r.senses[field]);
    for (const aroma of row.aromas) add(row,'aroma',aroma,r => r.aromas.length);
    if (row.venue) add(row,'venue',row.venue === 'home' ? 'Дома' : 'В ресторане', r => r.venue);
  }
  const observations = [];
  for (const {kind,label,available,selected} of groups.values()) {
    if (selected.size < 2) continue;
    const others = rows.filter(r => r.score != null && !selected.has(r) && available(r));
    const info = summary([...selected]);
    const baseline = scoreMean(others);
    const delta = baseline == null ? null : info.avg - baseline;
    const consistent = baseline != null && info.examples.filter(x =>
      (x.score - baseline) * delta > 0).length >= Math.ceil(info.n * 2 / 3);
    const supported = info.n >= 3 && others.length >= 3 && Math.abs(delta) >= 0.5 && consistent;
    observations.push({ ...info, kind,label,style,baseline,delta,otherCount:others.length,supported,
      reference:supported ? examples(others) : [] });
  }
  return observations;
}

export function computeTasteProfileData(tastings, wines) {
  const rows = tastedWines(tastings,wines);
  const styles = [];
  const comparisons = [];
  for (const [style,group] of groupBy(rows, x => x.style)) {
    styles.push({style, ...summary(group)});
    comparisons.push(...compare(group,style));
  }
  styles.sort((a,b) => b.n - a.n || a.style.localeCompare(b.style,'ru'));
  comparisons.sort((a,b) => Number(b.supported) - Number(a.supported) || b.n - a.n ||
    Math.abs(b.delta) - Math.abs(a.delta) || a.label.localeCompare(b.label,'ru'));
  const prices = comparablePrices(rows.map(x => x.wine), tastings);
  const budget = prices.length >= 5
    ? [0.25,0.75].map(p => prices[Math.round((prices.length - 1) * p)]).join('–') + ' ₽' : null;
  const high = rows.filter(x => x.score >= 8);
  return {
    winesCount:rows.length, ratedCount:rows.filter(x => x.score != null).length,
    tastingsCount:rows.reduce((n,x) => n + x.count,0), avgAll:scoreMean(rows), repeat:reactions(rows),
    blends:rows.filter(x => x.blend).length, styles, comparisons, budget,
    grapes:counts(rows.flatMap(r => r.names)), aromas:counts(rows.flatMap(r => r.aromas)),
    topAromas:counts(high.flatMap(r => r.aromas)).filter(([,n]) => n >= 2).slice(0,4),
  };
}

export const groupTitle = g => ({
  blend:'Купажи · ' + g.label, solo:'Один указанный сорт · ' + g.label,
  region:'Регион · ' + g.label, aroma:'Аромат · ' + g.label,
})[g.kind] || g.label;

export function formatTasteProfile(d) {
  const lines = [
    'Профиль вкуса. Оценено разных вин — ' + d.ratedCount + '. Средний балл — ' + formatMean(d.avgAll) + '.',
  ];
  const { yes, no, unsure } = d.repeat;
  if (yes + no + unsure) lines.push('Взял бы ещё раз по последнему ответу для каждого вина — да ' +
    yes + ', нет ' + no + ', не уверен ' + unsure + '. Пропуски не учитываются.');
  for (const g of d.styles.filter(s => s.rated >= 2).slice(0,8)) {
    const r = g.repeat;
    const votes = r.yes + r.no + r.unsure;
    let line = g.style + ' — ' + formatMean(g.avg) + ' из 10. Оценено вин — ' + g.rated + '.';
    if (votes) line += ' Взял бы снова — да ' + r.yes + ', нет ' + r.no + ', не уверен ' + r.unsure + '.';
    lines.push(line);
  }
  for (const g of d.comparisons.filter(c => c.supported && c.kind !== 'venue').slice(0,6)) {
    lines.push([g.style,groupTitle(g),formatMean(g.avg) + ' (' + g.n + '), остальные сопоставимые ' +
      formatMean(g.baseline) + ' (' + g.otherCount + ')'].join(' · '));
  }
  const reactions = noteAdvice(d.notes);
  if (reactions) lines.push(reactions);
  if (d.budget) lines.push('Покупки вне ресторана, средняя половина цен — ' + d.budget + '.');
  lines.push('Учитывай только повторяющиеся наблюдения. Не переноси выводы о купаже на отдельный сорт, ' +
    'об игристом на тихое. Отмеченный аромат не означает симпатию. Наблюдения на одних и тех же винах могут пересекаться. Отказ от повтора не доказывает нелюбовь к стилю.');
  return lines.join('\n');
}

// Опыт для S3 ограничиваем сравнимыми винами и одной ролью сорта.
export function grapeExperience(wine, rows) {
  const { names, blend } = composition(wine);
  if (!names.length) return 'Состав неизвестен. Спроси об ощущениях без предположений о сорте.';
  const group = rows.filter(x => x.style === styleOf(wine) && x.blend === blend &&
    x.names.some(g => names.some(n => key(n) === key(g))));
  if (!group.length) return 'В истории пока нет сопоставимых вин. Предложи ориентир.';
  const avg = scoreMean(group);
  const aromas = counts(group.flatMap(r => r.aromas)).filter(([,n]) => n >= 2).slice(0,3);
  return [styleOf(wine), blend ? 'Купажи с общим сортом' : 'Один указанный сорт',
    'разных вин — ' + group.length, avg == null ? null : 'средняя ' + avg.toFixed(2),
    aromas.length ? 'часто замечал ' + aromas.map(([a]) => a).join(', ') : null].filter(Boolean).join('. ');
}
