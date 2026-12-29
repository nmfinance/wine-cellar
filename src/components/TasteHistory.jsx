import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { milestones } from '../ai/portrait.js';
import { readSommelier } from '../data/portrait.js';
import { DiscoveryPreview } from './Discoveries.jsx';
import { accent, muted, rose, panel, choice, Citation, dateText } from './Portrait.jsx';

const caption = (month,format='long') => new Date(month+'-15').toLocaleDateString('ru-RU',{month:format}).replace('.','');

function Event({event:e,state,primary}) {
  return <article className={primary ? rose : panel}>
    <p className={'text-[13px] font-semibold '+accent}>{dateText(e.date)} · {milestones[e.kind]}</p>
    <h3 className="my-1 text-lg leading-tight font-semibold">{e.title}</h3>
    <p className="text-[15px]">{e.body}</p>
    {!!e.examples.length && <details open={primary}>
      <summary className={'cursor-pointer py-3 text-sm font-medium '+accent}>На чём основан вывод</summary>
      <div className="border-l border-wine-400/40 pl-3">
        {e.examples.map((x,i)=><Citation key={i} item={x} state={state}/>)}
      </div>
    </details>}
    {e.recordedAt && e.kind!=='new' && <p className={muted}>Записано при разборе {new Date(e.recordedAt).toLocaleDateString('ru-RU')}
      {e.atAnalysis && ' · тогда отмечено вин — '+e.atAnalysis.n}</p>}
  </article>;
}

export default function TasteHistory({state,initial}) {
  const {months} = state;
  const [selected,setSelected] = useState(initial?.month);
  const month = months.find(m=>m.month===selected) || months.at(-1);
  if (!month) return <p className={muted}>История начнётся с первой дегустации.</p>;
  const year = month.month.slice(0,4);
  const events = initial ? [...month.events].sort((a,b)=>Number(b.key===initial.key)-Number(a.key===initial.key)) : month.events;
  const years = [...new Set(months.map(m=>m.month.slice(0,4)))];
  const options = months.filter(m=>m.month.startsWith(year));
  return <section className="space-y-3">
    <div className="flex items-center justify-between gap-3">
      {years.length > 1 ? <select aria-label="Год" className="min-h-11 rounded-lg bg-white px-2 dark:bg-stone-900" value={year}
        onChange={e=>setSelected(months.filter(m=>m.month.startsWith(e.target.value)).at(-1).month)}>
        {years.map(y=><option key={y}>{y}</option>)}
      </select> : <strong>{year} год</strong>}
      <span className={muted}>По датам дегустаций</span>
    </div>
    <div role="group" aria-label="Месяц" className="flex flex-wrap gap-1">
      {options.map(m=><button key={m.month} type="button" className={choice+' min-w-12 flex-1 bg-white px-1 capitalize dark:bg-stone-900'}
        aria-label={caption(m.month)} aria-pressed={m===month} onClick={()=>setSelected(m.month)}>{caption(m.month,'short')}</button>)}
    </div>
    <p className={muted} aria-live="polite"><span className="capitalize">{caption(month.month)}</span> · дегустаций за месяц {month.entries.length} · всего {month.count}</p>
    {events.slice(0,3).map((event,i)=><Event key={event.key} event={event} state={state} primary={!i}/>)}
    {events.length>3 && <details key={month.month} className="space-y-3">
      <summary className={'cursor-pointer py-3 text-sm font-medium '+accent}>Ещё за месяц · {events.length-3}</summary>
      {events.slice(3).map(event=><Event key={event.key} event={event} state={state}/>)}
    </details>}
    {!month.events.length && <p className={panel}>Новых выводов пока нет. Продолжаю собирать впечатления.</p>}
    {!!month.entries.length && <details className={panel}>
      <summary className="cursor-pointer py-1 font-medium">Дегустации месяца · {month.entries.length}</summary>
      {month.entries.map(x=><Citation key={x.tastingId} state={state} item={x}/>)}
    </details>}
    <p className={muted}>До P24.3 история восстановлена по дневнику. Правки и удаление записей отражаются в истории. Повторение признака укрепляет вывод. О возможной перемене я скажу, только если реакции на похожие вина за два периода различаются.</p>
  </section>;
}

// После сохранения показываем ровно одно наблюдение по этой записи.
export function TasteUpdate({id,onOpen}) {
  const event = useLiveQuery(async ()=>{
    const {months,pairs} = await readSommelier();
    const pair = pairs.find(p=>p.rows[0].t.id===id) || pairs.find(p=>p.rows[1].t.id===id);
    if (pair) return {pair};
    return months.flatMap(m=>m.events).find(e=>e.tastingId===id && ['shift','steady','broader','repeat','mixed'].includes(e.kind)) || null;
  },[id]);
  if (!event) return null;
  if (event.pair) return <div className="mx-4 my-3">
    <DiscoveryPreview pair={event.pair} onOpen={pair=>onOpen({pair})}/>
  </div>;
  return <button className={'mx-4 mb-3 block text-left text-sm '+rose} onClick={()=>onOpen({key:event.key,month:event.examples.at(-1)?.month})}>
    <span className={'block font-semibold '+accent}>Сомелье · {milestones[event.kind]} →</span>
    {event.title}. {event.body}
  </button>;
}
