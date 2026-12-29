import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { discoveries, tastingRows, memoryQuestions } from '../src/ai/discoveries.js';
import { storiesFor } from '../src/ai/estateStories.js';
import { questionBank, progressFor, pairContext, validInsight, checkScales } from '../src/ai/study.js';
import { sensoryChart } from '../src/ai/portrait.js';
import { buildPairPrompt } from '../src/ai/prompts.js';

const wines=['А','Б'].map((name,i)=>({id:'wine'+i,name:'Проба '+name,wineryName:i?'Antinori':'Penfolds',
  color:'rose',sweetness:'dry',sparkling:true,country:i?'Италия':'Австралия'}));
const tastings=wines.map((w,i)=>({id:'taste'+i,wineId:w.id,date:'2026-07-0'+(i+1),totalScore:8.1,
  aromas:i?['лимон','яблоко']:[],notesNow:i?'Яркий аромат.':'Люблю свежесть',scores:{nose:1.5},
  aromaIntensity:i?18:70,taste:{acidity:80,tannins:40,sweetness:32,body:40,balance:60},finishLength:60}));
const [a,b]=tastings;
const [rose]=discoveries(tastings,wines);
assert.equal(rose.kind,'rose');
assert.equal(memoryQuestions(rose).length,1);
const [narrow]=discoveries([{...a,aromas:['цитрус','яблоко']},b],wines);
assert.equal(memoryQuestions(narrow).length,1);
const grouped=discoveries(tastings.map((t,i)=>({...t,totalScore:i?7:7.1,aromas:['яблоко','лимон','цитрус']})),wines);
assert.equal(grouped.length,0);
const samples=[0,1,2].map(i=>({...wines[0],name:'N'+i,id:'w'+i,wineryName:'E'+i}));
const duplicate=samples.map((w,i)=>({...a,wineId:w.id,id:'z'+i,aromas:['яблоко','персик','инжир']}));
assert.equal(discoveries(duplicate,samples).length,1);
assert.deepEqual(await checkScales(a),[]);
const [issue]=await checkScales(b);
assert.equal(issue.key,'aromaIntensity');
assert.equal(issue.legacy,true);
assert.deepEqual(await checkScales({...b,scaleReviews:{[issue.key]:{stamp:issue.stamp}}}),[]);
for(const notesNow of ['Не яркий аромат','Яркий аромат после аэрации','Яркая вишня','']) {
  assert.deepEqual(await checkScales({...b,notesNow}),[]);
}
assert.deepEqual(await checkScales({...b,changedFields:['score.taste']}),[]);
const current={...b,changedFields:['score.taste','aromaIntensity']};
assert.equal((await checkScales(current)).length,1);
assert.equal((await checkScales({...current,aromaIntensity:82,notesNow:'Слабый аромат'})).length,1);
assert.equal((await checkScales({...b,notesNow:'Мягкие танины',taste:{...b.taste,tannins:96}}))[0].key,'tannins');
const confirmed={...b,aromaIntensity:70,scaleReviews:{aromaIntensity:{confirmed:true}}};
assert.equal(sensoryChart([confirmed],wines,0).axes.find(x=>x.key==='aromaIntensity').value,70);
const stories=storiesFor(tastingRows(tastings,wines));
assert.equal(stories.length,2);
assert.equal(storiesFor(tastingRows(tastings,wines.map(w=>({...w,country:'Франция'})))).length,0);
assert.equal(storiesFor(tastingRows(tastings,wines.map(w=>({...w,geoAmbiguous:true})))).length,0);
assert.equal(storiesFor(tastingRows(tastings,wines.map(w=>({...w,wineryName:w.wineryName+' другой'})))).length,0);
const bank=await questionBank([rose],stories);
assert.equal(bank.length,3);
assert.equal(new Set(bank.map(q=>q.id)).size,3);
assert.ok(bank.every(q=>q.options[q.correct] && q.why && q.options[0]!==q.options[1]));
assert.ok(bank.filter(q=>q.url).every(q=>q.url.startsWith('https://')));
const record={[bank[0].id]:{ok:false},[bank[1].id]:{ok:true}};
const progress=progressFor(await questionBank([rose],stories),record);
assert.deepEqual([progress.wrong.length,progress.passed.length,progress.fresh.length],[1,1,1]);
assert.equal(progressFor(await questionBank([],[stories[0]]),record).wrong.length,0);
const context=pairContext(rose,{all:[]});
const source=readFileSync(new URL('../prompts.md',import.meta.url),'utf8').replaceAll('\r\n','\n');
assert.ok(source.includes(buildPairPrompt(context).split('Сравнение в JSON')[0]+'Сравнение в JSON'));
assert.equal(context.wines.length,2);
assert.match(buildPairPrompt(context),/Яркий аромат/);
assert.doesNotMatch(JSON.stringify(context),/wine0|taste1|Antinori|aromaIntensity/);
assert.doesNotMatch(JSON.stringify(pairContext(rose,{all:[{label:'Баланс',answer:'skip'}]})),/Яркий аромат/);
assert.equal(validInsight({observation:'Да'}),null);
const insight={observation:'Два вина',hypothesis:'Гипотеза',practice:'Задание'};
assert.equal(validInsight({...insight,practice:'https://example.net'}),null);
assert.deepEqual(validInsight({...insight,extra:'ignored'}),insight);
console.log('P24.4.2 comparisons, aroma groups, quiz, history, reviews, S4d OK');
