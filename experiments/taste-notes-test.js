import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepareNotes, parseSignals, noteSummary, noteAdvice } from '../src/ai/tasteNotes.js';
import { buildNotePrompt } from '../src/ai/prompts.js';
import worker from '../worker/src/index.js';

const input = [
  {wineId:'w',notesNow:'  Очень нравится баланс $&.  ',place:'private',aiOpinion:{comment:'private'},
    aiQuestions:[{question:'private',answer:' '},{question:'Как аромат?',answer:'Люблю сладкий аромат'}]},
  {wineId:'w',aerationNotes:'Теперь мне нравится баланс'},
  {wineId:'v',notesNow:'Отличный баланс, но мешает сладость'},
  {wineId:'z',notesNow:'Отличный баланс'},
  {wineId:'no-text',notesNow:' ',aiQuestions:[{question:'private'}]},
];
const docs = await prepareNotes(input);
assert.equal(docs.length,4);
const prompt = buildNotePrompt(docs);
const template = readFileSync(new URL('../src/ai/prompts.js',import.meta.url),'utf8').split('const NOTE_TEMPLATE = `')[1].split('`;')[0];
assert.ok(readFileSync(new URL('../prompts.md',import.meta.url),'utf8').includes(template));
assert.doesNotMatch(prompt,/private|wineId|aiOpinion|{{ENTRIES}}/);
assert.match(prompt,/баланс \$&/);
assert.equal(docs[0].fields.length,2);
assert.equal(docs[0].fields[1].source,'a1');
const signal = {trait:'balance',reaction:'like',source:'now',quote:'нравится баланс'};
const parse = (...signals) => parseSignals([{index:0,signals}],0,docs[0].fields);
assert.equal(parse(signal,signal).length,1);
assert.deepEqual(parse(),[]);
for (const patch of [{trait:'guess'},{reaction:'neutral'},{source:'air'},{quote:'выдумка'},
  {source:'a1',quote:'Как аромат?'},{quote:''},{trait:'__proto__'}]) {
  assert.equal(parse({...signal,...patch}),null);
}
assert.equal(parseSignals([{index:0,signals:[]},{index:0,signals:[]}],0,[]),null);
assert.equal(parseSignals([{index:1,signals:[]}],0,[]),null);
assert.equal(parseSignals(null,0,[]),null);
const results = [
  [signal,{trait:'sweet_nose',reaction:'like',source:'a1',quote:'Люблю сладкий аромат'}],
  [{...signal,source:'air'}],
  [{...signal,quote:'Отличный баланс'},{trait:'sweet_palate',reaction:'dislike',source:'now',quote:'мешает сладость'}],
  [{...signal,quote:'Отличный баланс'}],
];
const readings = docs.map((doc,index) => ({...doc, saved:{stamp:doc.stamp,
  signals:parseSignals([{index,signals:results[index]}],index,doc.fields)}}));
const styles = [{style:'Игристые',examples:[{id:'w'},{id:'v'}]},{style:'Тихие',examples:[{id:'z'}]}];
const summary = noteSummary(readings,styles);
assert.equal(summary.done,4);
assert.equal(summary.patterns[0].n,2);
assert.equal(summary.patterns[0].examples.length,3);
assert.equal(summary.patterns[0].examples[0].quote,'нравится баланс');
assert.ok(summary.patterns.some(g => g.label === 'Сладкие ноты в аромате' && g.like === 1));
assert.ok(summary.patterns.some(g => g.label === 'Сладость во вкусе' && g.dislike === 1));
assert.equal(noteAdvice(noteSummary(readings.slice(0,2),styles)),'');
assert.equal(summary.general.length,1);
assert.equal(summary.general[0].n,3);
assert.equal(summary.general[0].tier,'Устойчивое предпочтение');
assert.equal(summary.patterns[0].tier,'Наблюдение');
assert.match(noteAdvice(summary,'Тихие'),/В разных стилях · нравится · Баланс/);
assert.doesNotMatch(noteAdvice(summary,'Тихие'),/Игристые · понравилось/);
assert.match(noteAdvice(summary),/Баланс · разных вин — 2/);
assert.doesNotMatch(noteAdvice(summary),/аромат|сладость|баланс|\$&/);
readings[1].saved.signals[0].reaction = 'dislike';
assert.equal(noteAdvice(noteSummary(readings,styles)),'');
const again = {...input[0],tasteAnalysis:readings[0].saved, totalScore:5, wouldRepeat:'no'};
for (const patch of [{},{notesNow:'Очень нравится баланс $&.'},{aiOpinion:{comment:'Другое'}}]) {
  assert.ok((await prepareNotes([{...again,...patch}]))[0].saved);
}
for (const patch of [{notesNow:'Иначе'},{aiQuestions:[]},{aerationNotes:'Теперь нравится'}]) {
  assert.equal((await prepareNotes([{...again,...patch}]))[0].saved,null);
}

// P24.2.1. Учитываем отношение к теме вопроса, но не подменяем им текст автора.
const read = (text,question,signals=[]) => parseSignals([{index:0,signals}],0,[
  {text,question,source:'a0'},
]);
const q = 'Понравились танины в сочетании со свежестью?';
assert.equal(read('Мне нравится!',q)[0].reaction,'like');
assert.equal(read('Да, очень круто, мне нравится',q)[0].trait,'grip_freshness');
assert.equal(read('Мне не нравится',q)[0].reaction,'dislike');
assert.equal(read('Мне нравится вишня',q).length,0);
assert.deepEqual(read('Да',q,[{...signal,quote:'Да',source:'a0'}]),[]);
assert.deepEqual(read('Нет',q),[]);
assert.equal(read('Да, мне нравится','Чувствуешь графит или кедр?')[0].trait,'graphite_cedar');
assert.deepEqual(read('Питкое и гастрономичное').map(s=>s.trait),['drinkability','food_pairing']);
assert.deepEqual(read('Мне не нравится это питкое и гастрономичное вино'),[]);
const reply = 'Люблю Рислинг, но не нравится сладость';
const negative = {trait:'sweet_palate',reaction:'dislike',source:'a0',quote:'не нравится сладость'};
const direct = read(reply,'Какое вино?',[negative]);
assert.equal(direct.length,2);
const grape = noteSummary([{t:{wineId:'w'}, fields:[{source:'a0',text:reply}], saved:{signals:direct}}],styles);
assert.equal(grape.general[0].grape,'Рислинг');
assert.equal(grape.general[0].tier,'Предположение');
assert.equal(grape.patterns[0].dislike,1);
assert.match(noteAdvice(grape),/нравится · Сорт · Рислинг/);
assert.doesNotMatch(noteAdvice(grape),/Люблю|сладость/);
assert.equal(noteAdvice(grape,'Игристые',['Мерло']),'');
assert.match(noteAdvice(grape,'Игристые',['Рислинг']),/Сорт · Рислинг/);
assert.equal(read('Не люблю Sangiovese')[0].reaction,'dislike');
assert.equal(read('Не люблю Мерло','Что думаешь?',[
  {source:'a0',quote:'люблю Мерло',trait:'grape',grape:'Мерло',reaction:'like'},
])[0].reaction,'dislike');
assert.deepEqual(read('Здесь Санджовезе'),[]);
assert.equal(read('Сорт не назван','Что понравилось?',[{...signal,trait:'grape',grape:'Рислинг',source:'a0',quote:'Сорт не назван'}]).length,0);
const before = await prepareNotes([{...input[0],tasteAnalysis:readings[0].saved}]);
assert.equal(before[0].saved.stamp,readings[0].stamp);
assert.equal(before[0].previous,null);
assert.equal(noteSummary(readings,styles).general[0].tier,null);
assert.equal(noteSummary(readings,styles).general[0].mixed,true);

// Предыдущая версия доступна до нового результата, в том числе при неудачном запросе.
const v1bytes = new TextEncoder().encode(JSON.stringify([1,docs[0].fields]));
const v1stamp = Buffer.from(await crypto.subtle.digest('SHA-256',v1bytes)).toString('hex');
const previous = {stamp:v1stamp,signals:readings[0].saved.signals};
const [upgrade] = await prepareNotes([{...input[0],tasteAnalysis:previous}]);
assert.equal(upgrade.saved,null);
assert.deepEqual(upgrade.previous,previous);
assert.equal(noteSummary([upgrade],styles).updating,1);
const retry = {stamp:upgrade.stamp,failures:1,retryAt:Date.now()+10000,previous};
const [deferred] = await prepareNotes([{...input[0],tasteAnalysis:retry}]);
assert.equal(noteSummary([deferred],styles).deferred,1);
assert.deepEqual(deferred.previous,previous);
const [edited] = await prepareNotes([{...input[0],tasteAnalysis:retry,notesNow:'Исправленная запись'}]);
assert.equal(edited.previous,null);
assert.equal(edited.saved,null);
assert.equal(noteSummary([edited],styles).patterns.length,0);

// Реальный обработчик Worker, локальная подмена только сети Gemini и KV.
const savedFetch = globalThis.fetch;
try {
  const mock = {items:results.map((signals,index)=>({index,signals}))};
  globalThis.fetch = async (_,init) => {
    const body = JSON.parse(init.body);
    assert.deepEqual(body.contents[0].parts,[{text:prompt}]);
    assert.equal(body.generationConfig.temperature,0.3);
    return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(mock)}]}}]});
  };
  const res = await worker.fetch(new Request('https://example.test/ai',{method:'POST',
    headers:{'X-App-Key':'test'},body:JSON.stringify({kind:'s4',prompt})}),
    {APP_KEY:'test',GEMINI_MODELS:'test',POGREB_LIMITS:{get:async()=>null,put:async()=>{}}});
  assert.deepEqual((await res.json()).data,mock);
} finally { globalThis.fetch = savedFetch; }
console.log('P24.2 prompt, Worker contract, quotes, evidence, negatives, distinct wines, styles and fingerprints OK');
