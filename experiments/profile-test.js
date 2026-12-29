// P24.1. Чистое ядро и формат рекомендаций. Только вымышленные записи.
import assert from 'node:assert/strict';
import {
  computeTasteProfileData, formatTasteProfile, composition, tastedWines, grapeExperience,
  comparablePrices, formatMean,
} from '../src/ai/profileCore.js';

let wineSeq = 0;
const mkWine = (grape, { color = 'red', region = null, price = null, sweetness = 'dry' } = {}) => ({
  id: `w${++wineSeq}`,
  name: `${grape} test ${wineSeq}`,
  color,
  sweetness,
  region,
  price, currency:'RUB',
  grapes: [{ name: grape, percent: 100 }],
});

const wines = [
  // неббиоло — 6 вин, Пьемонт, бюджет 2800–4500
  ...Array.from({ length: 6 }, (_, i) =>
    mkWine('Неббиоло', { region: 'Пьемонт', price: [2800, 3200, 3500, 4000, 4200, 4500][i] })
  ),
  // санджовезе — 4 вина, Тоскана
  ...Array.from({ length: 4 }, (_, i) =>
    mkWine('Санджовезе', { region: 'Тоскана', price: [1800, 2000, 2200, 2500][i] })
  ),
  // темпранильо — 3 вина
  ...Array.from({ length: 3 }, (_, i) => mkWine('Темпранильо', { price: [1500, 1600, 1700][i] })),
  // мускат полусладкий — 1 вино
  mkWine('Мускат', { color: 'white', sweetness: 'semi-sweet', price: 900 }),
  // шардоне — 1 вино (одиночный, не должен попасть в профиль)
  mkWine('Шардоне', { color: 'white', price: 2100 }),
];

let tSeq = 0;
const mkTasting = (wineId, totalScore, extra = {}) => ({
  id: `t${++tSeq}`,
  wineId,
  totalScore,
  aromas: [],
  notesNow: null,
  ...extra,
});

const tastings = [
  // неббиоло 8+ с повторяющимися ароматами
  mkTasting('w1', 8.5, { aromas: ['вишня', 'дёготь'] }),
  mkTasting('w2', 9.0, { aromas: ['вишня', 'кожа'] }),
  mkTasting('w3', 8.2, { aromas: ['дёготь', 'роза'] }),
  mkTasting('w4', 8.8, { aromas: ['вишня', 'кожа'] }),
  mkTasting('w5', 8.0, { aromas: ['вишня'] }),
  mkTasting('w6', 8.6, { aromas: ['дёготь'] }),
  // санджовезе 6–7
  mkTasting('w7', 6.5),
  mkTasting('w8', 7.0),
  mkTasting('w9', 6.0),
  mkTasting('w10', 6.8),
  // темпранильо ~4 (стабильно не зашло)
  mkTasting('w11', 4.0, { notesNow: 'плоско и скучно' }),
  mkTasting('w12', 4.5),
  mkTasting('w13', 3.8),
  // мускат полусладкий — единичный провал, длинная заметка остаётся на устройстве
  mkTasting('w14', 3.0, { notesNow: 'приторно до зубной боли, совсем не моё это всё' }),
  // шардоне — одиночная нейтральная оценка (не паттерн)
  mkTasting('w15', 6.0),
];

const compute = computeTasteProfileData;
const data = compute(tastings, wines);
const text = formatTasteProfile(data);
const find = (d,kind,label) => d.comparisons.find(c => c.kind === kind && c.label === label);
assert.equal(data.winesCount,15);
assert.equal(data.tastingsCount,15);
assert.equal(data.ratedCount,15);
assert.equal(find(data,'solo','Неббиоло').n,6);
assert.ok(find(data,'solo','Неббиоло').supported);
assert.ok(find(data,'solo','Темпранильо').delta < 0);
assert.equal(find(data,'region','Пьемонт').n,6);
assert.equal(find(data,'solo','Мускат'),undefined);
assert.deepEqual(data.topAromas[0],['вишня',4]);
assert.ok(data.budget);
assert.match(text,/Неббиоло/);
assert.doesNotMatch(text,/мускат|приторно|скучно|единожды|test 1|w14/i);

const bottles = Array.from({length:7},(_,i) => ({
  ...mkWine('Test'), name:'Private name', sparkling:true,
  grapes:[{name:i<4 ? (i===1 ? 'Пино Неро':'Pinot Noir') : 'Мерло'}, {name:'Cabernet Sauvignon'}],
}));
bottles[0].grapes.reverse();
const reviews = bottles.map((w,i) => mkTasting(w.id,i < 4 ? 8.5 : 6.5,{
  date:'2026-01-02', notesNow:'Private note', aiQuestions:[{answer:'Private answer'}],
  place:'Private place', aiOpinion:{score:1}, aromas:['Вишня','вишня'],taste:{body:70},
}));
const sample = compute(reviews,bottles);
const pinot = find(sample,'blend','Пино Нуар');
assert.equal(pinot.n,4);
assert.equal(pinot.otherCount,3);
assert.equal(pinot.delta,2);
assert.ok(pinot.supported);
assert.equal(pinot.reference.length,3);
assert.equal(find(sample,'solo','Пино Нуар'),undefined);
assert.equal(sample.blends,7);
assert.deepEqual(sample.aromas,[['вишня',7]]);
assert.equal(sample.comparisons.some(x => x.kind === 'sense'),false);
assert.doesNotMatch(formatTasteProfile(sample),/Private/);
assert.equal(formatMean(8.325),'8,33');
assert.equal(composition({grapes:[{name:'Пино Неро / Chardonnay'}]}).blend,true);
assert.equal(composition({grapes:[{name:'Test',percent:60}]}).blend,true);
assert.equal(composition({grapes:[{name:'A',percent:100},{name:'B',percent:0}]}).blend,false);

const different = [mkWine('Пино Нуар'),{...mkWine('Пино Нуар',{sweetness:'sweet'}),sparkling:true}];
const extended = compute([...reviews,...different.map(w=>mkTasting(w.id,2))],[...bottles,...different]);
assert.equal(extended.styles.length,3);
assert.equal(find(extended,'blend','Пино Нуар').avg,8.5);
assert.doesNotMatch(grapeExperience(different[0],tastedWines(reviews,bottles)),/8\.5/);
assert.match(grapeExperience(bottles[0],tastedWines(reviews,bottles)),/Купажи/);

const repeat = compute([
  {...reviews[0],wouldRepeat:'yes'}, {...reviews[0],date:'2026-01-01',totalScore:5.5,wouldRepeat:'no'},
  {...reviews[0],date:'2026-01-03',totalScore:7,changedFields:[]},
  {...reviews[1],wouldRepeat:'unsure'}, {...reviews[2],wineId:'missing'},
],bottles);
assert.equal(repeat.ratedCount,2);
assert.equal(repeat.tastingsCount,4);
assert.equal(repeat.avgAll,7.75);
assert.deepEqual(repeat.repeat,{yes:1,no:0,unsure:1});
assert.equal(repeat.aromas[0][1],2);
assert.equal(compute([{...reviews[0],changedFields:[]}],bottles).avgAll,null);
assert.equal(compute([{...reviews[0],totalScore:null}],bottles).avgAll,null);
assert.equal(compute([],[]).avgAll,null);

const changed = reviews.map((t,i)=>({...t,changedFields:['score.overall','body'],taste:{body:i<4?85:30}}));
assert.equal(find(compute(changed,bottles),'sense','Полное тело').n,4);
const mixedPrices = [{...wines[0],currency:'EUR'},{...wines[1],source:'winelist'},wines[2],wines[3]];
assert.deepEqual(comparablePrices(mixedPrices,[{wineId:wines[2].id,place:'restaurant'}]),[4000]);
assert.equal(compute(tastings,mixedPrices).budget,null);
assert.equal(compute(reviews.slice(2),bottles).comparisons.some(g=>g.supported),false);
assert.deepEqual(compute([...reviews].reverse(),bottles).repeat,sample.repeat);
console.log('P24.1 OK — разные вина, купажи, группы сравнения, повторы, реакции, цены и конфиденциальность');
