import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sensoryChart, portraitHistory, leadingGroups } from '../src/ai/portrait.js';
import { noteSummary, noteAdvice, prepareNotes } from '../src/ai/tasteNotes.js';
import { computeTasteProfileData, formatTasteProfile } from '../src/ai/profileCore.js';
import { lessonChoices, matchesLesson } from '../src/ai/lessons.js';
import { buildSommelierPrompt } from '../src/ai/prompts.js';

const wines = Array.from({length:6},(_,i)=>({id:'wine'+i,name:'Sample '+i,color:'red',sweetness:'dry'}));
const tastings = wines.map(({id},i)=>({
  id:'t'+i, wineId:id, date:i<3?'2026-01-04':'2026-02-04', notesNow:'sample '+i,totalScore:i===4?6:9,
  taste:{acidity:i===0?0:100,sweetness:60},aromaIntensity:80,aromas:['Лимон','лимон'],
  ...(i>=2 && {changedFields:i===2?[]:['score.taste','acidity','aromaIntensity']}),
}));
const legacy = sensoryChart(tastings.slice(0,2),wines);
assert.equal(legacy.n,2);
assert.ok(legacy.axes.every(x=>x.value===null));
const repeated = [...tastings,{...tastings[3],id:'repeat',taste:{acidity:0}}];
const chart = sensoryChart(repeated,wines);
assert.equal(chart.n,4);
assert.deepEqual(chart.aromas,[['лимон',4]]);
assert.equal(chart.axes[0].n,2);
assert.equal(chart.axes[0].value,75);
assert.equal(chart.axes[3].value,null);
assert.equal(chart.axes[4].value,80);
assert.equal(sensoryChart(repeated,wines,0).n,5);
const docs = await prepareNotes(tastings);
for (const [i,doc] of docs.entries()) {
  doc.saved = {signals:[{source:'now',trait:'balance',reaction:i<3?'dislike':'like',start:0,length:6}]};
}
const data = computeTasteProfileData(tastings,wines);
const notes = noteSummary(docs,data.styles);
const events = (rows,stock=wines)=>portraitHistory(tastings,stock,noteSummary(rows,computeTasteProfileData(tastings,stock).styles)).flatMap(m=>m.events);
assert.equal(events(docs).filter(e=>e.kind==='shift').length,1);
assert.ok(!events(docs.slice(1)).some(e=>e.kind==='shift'));
assert.ok(!events(docs,wines.map((w,i)=>i===4?{...w,color:'white'}:w)).some(e=>e.kind==='shift'));
const duplicate = [...docs.slice(0,2),{...docs[2],t:{...docs[2].t,wineId:wines[0].id}}];
assert.ok(!events(duplicate).some(e=>e.kind==='steady'));
assert.equal(leadingGroups(notes).main.length,0);
const first = noteSummary(docs.slice(0,3),data.styles);
assert.deepEqual(sensoryChart(tastings,wines,8,'',first).reactions,[{key:'balance',label:'Баланс',positive:false,total:2}]);
assert.match(noteAdvice(first),/мешало · Баланс/);
for (const answer of ['like','skip','reset']) {
  data.notes = noteSummary(docs.slice(0,3),data.styles,{balance:{answer}});
  const profile = formatTasteProfile(data);
  if (answer==='like') {
    assert.match(profile,/уточнил лично · нравится · Баланс/);
    assert.doesNotMatch(profile,/мешало · Баланс/);
    assert.equal(leadingGroups(data.notes).main.length,1);
  } else if (answer==='skip') assert.doesNotMatch(profile,/Баланс/);
  else assert.match(profile,/мешало · Баланс/);
}
assert.equal(lessonChoices(data,tastings)[0].id,'balance');
const [next] = lessonChoices(data,[{...tastings[1],aiQuestions:[{lesson:'balance',answer:'ok'}]}]);
assert.notEqual(next.id,'balance');
assert.equal(matchesLesson(next,wines[1]),true);
assert.equal(matchesLesson({...next,style:'Другой стиль'},wines[1]),false);
const prompt = buildSommelierPrompt({question:'Test'});
assert.ok(readFileSync(new URL('../prompts.md',import.meta.url),'utf8').replaceAll('\r','').includes(prompt.split('{"question":')[0]));
console.log('P24.3 scales, legacy, missing values, distinct wines, shifts, corrections, lessons and prompt OK');
