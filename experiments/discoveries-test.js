import assert from 'node:assert/strict';
import { discoveries, memoryQuestions } from '../src/ai/discoveries.js';
import { sensoryChart } from '../src/ai/portrait.js';
import { prepareNotes, noteSummary } from '../src/ai/tasteNotes.js';
import { computeTasteProfileData } from '../src/ai/profileCore.js';

const wines = ['A','B'].map((id,i)=>({
  id,name:'Образец '+id,year:2022+i,wineryId:id,color:'orange',sparkling:false,sweetness:'dry',
  country:i?'Италия':'Армения',region:'Тест',wineryName:'Дом '+id,
}));
const tastings = wines.map(({id},i)=>({
  wineId:id,id:'t'+id,date:'2026-03-0'+(i+1),totalScore:8+i/10,
  aromas:['Мёд',i?'Персик':'Яблоко','мед'],taste:{body:70,tannins:40,balance:60,acidity:50,sweetness:25},
  finishLength:70,aromaIntensity:i?87:50,scores:{nose:2},
}));
const [a,b] = wines, [ta,tb] = tastings;
const find = (x={},y={},s={},t={})=>discoveries([{...ta,...s},{...tb,...t}],[{...a,...x},{...b,...y}])[0];
const pair=find();
assert.equal(pair.kind,'countries');
assert.deepEqual(pair.common,['мёд']);
assert.deepEqual(pair.rows.map(x=>x.t.id),['tB','tA']);
const [quiz]=memoryQuestions(pair);
assert.match(quiz.prompt,new RegExp(quiz.correct===0?'персик':'яблоко'));
assert.deepEqual(memoryQuestions({...pair,rows:[pair.rows[0],pair.rows[0]]}),[]);
const linked=discoveries(tastings,wines,wines.map(w=>({id:w.id,name:w.wineryName})))[0];
const [,estate,origin,score]=memoryQuestions(linked);
assert.ok(estate.prompt.includes(linked.rows[estate.correct].estate));
assert.ok(origin.prompt.includes(linked.rows[origin.correct].w.country));
assert.equal(score.correct,0);
// Подбор и вопрос не зависят от восстановленных шкал.
const edited=find({},{},{taste:null,aromaIntensity:70});
assert.equal(edited.body,pair.body);
assert.deepEqual(memoryQuestions(edited),memoryQuestions(pair));
const chart=sensoryChart([ta],[a],0);
assert.equal(chart.axes.find(x=>x.key==='body').n,0);
assert.equal(chart.axes.find(x=>x.key==='aromaIntensity').value,50);
assert.equal(find({},{},{changedFields:['body']}),undefined);
assert.equal(find({},{},{totalScore:null}),undefined);
assert.equal(find({},{},{totalScore:11}),undefined);
assert.equal(find({},{},{changedFields:['score.nose']}).kind,'countries');
const marked={changedFields:['score.nose','aromaIntensity']};
assert.equal(find({},{},marked).kind,'countries');
assert.equal(find({},{},marked,marked).kind,'scale');
assert.match(find({},{},marked,marked).body,/87 и 50 из 100/);
assert.equal(find({},{},{...marked,aromaIntensity:70},{...marked,aromaIntensity:100}).kind,'scale');
assert.equal(find({},{},{...marked,aromaIntensity:-1},marked).kind,'countries');
assert.equal(find({color:'white'}),undefined);
assert.equal(find({sparkling:true}),undefined);
assert.equal(find({sweetness:null},{sweetness:null}),undefined);
assert.equal(find({country:'Италия'}),undefined);
assert.equal(find({country:'Италия',sparkling:true}).kind,'region');
assert.equal(find({country:'Италия',sparkling:true},{},{aromas:[]}),undefined);
assert.equal(find({country:'Италия',wineryId:b.id}).kind,'estate');
assert.equal(find({country:'Италия',wineryId:b.id,geoAmbiguous:true}),undefined);
const branches=discoveries(tastings,[{...a,country:b.country},b],
  [{id:a.id,passportId:b.id,name:'Филиал'},{id:b.id,name:'Хозяйство'}]);
assert.equal(branches[0].kind,'estate');
assert.deepEqual(branches[0].rows.map(r=>r.passport),[b.id,b.id]);
assert.equal(find({country:'Италия',wineryId:b.id,name:b.name}).kind,'vintage');
assert.equal(find({country:'Италия',wineryId:b.id,name:b.name,nvFlag:true}),undefined);
assert.equal(find({country:'Италия',wineryId:b.id,name:b.name,year:b.year}),undefined);
assert.equal(find({grapes:['Pinot Noir']},{grapes:['Пино Неро']}).kind,'grape');
assert.notEqual(find({grapes:[{name:'Pinot Noir',percent:80}]},{grapes:['Пино Неро']}).kind,'grape');
const cheap={price:500,currency:'RUB'}, expensive={price:1500,currency:'RUB'};
assert.equal(find(cheap,expensive).kind,'price');
assert.notEqual(find(cheap,expensive,{place:'restaurant'}).kind,'price');
assert.notEqual(find(cheap,{...expensive,currency:'EUR'}).kind,'price');
assert.notEqual(find(cheap,{...expensive,source:'winelist'}).kind,'price');
assert.equal(find({},{},{totalScore:5,aromas:tb.aromas}).kind,'aroma');
assert.deepEqual(discoveries([ta],wines),[]);
assert.deepEqual(discoveries(tastings,[a]),[]);
const other={...tb,id:'other',date:'2026-03-03'};
assert.deepEqual(discoveries([tb,other],wines),[]);
assert.deepEqual(discoveries([ta,tb,other],wines).map(d=>d.rows[0].t.id),['other']);
assert.deepEqual(discoveries([ta,tb,{...other,changedFields:[]}],wines).map(d=>d.rows[0].t.id),['tB']);
assert.deepEqual(discoveries([...tastings].reverse(),[b,a]).map(d=>d.key),[pair.key]);

const same = [a,{...b,country:a.country}];
const sample=tastings.map((t,i)=>({...t,notesNow:i?'Питкость порадовала':'Не нравится питкость'}));
const docs=await prepareNotes(sample);
for(const [i,d] of docs.entries()) d.saved={signals:[{source:'now',trait:'drinkability',
  reaction:i?'like':'dislike',start:0,length:d.t.notesNow.length}]};
const styles=computeTasteProfileData(sample,same).styles;
const read = feedback=>discoveries(sample,same,[],noteSummary(docs,styles,feedback));
assert.equal(read()[0].kind,'contrast');
assert.deepEqual(read()[0].signal.map(s=>s.quote),[sample[1].notesNow,sample[0].notesNow]);
assert.deepEqual(read({drinkability:{answer:'skip'}}),[]);
assert.deepEqual(read({drinkability:{answer:'like'}}),[]);
assert.deepEqual(discoveries(sample,same),[]);
docs[0].saved.signals[0].reaction='like';
assert.equal(read()[0].kind,'reaction');
console.log('P24.4.1 wine pairs, history, scores, aromas, quizzes, note controls and repeats OK');
