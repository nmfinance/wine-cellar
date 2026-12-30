import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, Lightbulb } from 'lucide-react';
import { PairInsight } from './Study.jsx';
import { sensoryChart } from '../ai/portrait.js';
import { formatMean } from '../ai/profileCore.js';
import { accent, muted, panel, rose, dateText } from './Portrait.jsx';

const colors = ['bg-wine-600 dark:bg-wine-400','bg-teal-700 dark:bg-teal-400'];
const dot = i => 'size-2.5 shrink-0 rounded-full '+colors[i];
const names = p => p.rows.map(r=>r.label).join(' и ');

export function DiscoveryPreview({pair,onOpen}) {
  return <button type="button" onClick={()=>onOpen(pair.key)} className={'block w-full text-left wrap-anywhere '+panel}>
    <span className={'flex items-center gap-1.5 text-sm font-semibold '+accent}>
      <Lightbulb className="size-4" aria-hidden/>Открытие сомелье
      <ChevronRight className="ml-auto size-4" aria-hidden/>
    </span>
    <span className="mt-1 block font-semibold">{pair.title}</span>
    <span className={'mt-1 block '+muted}>{names(pair)}</span>
    <span className="mt-2 block text-sm">{pair.body}</span>
  </button>;
}

function PairChart({rows}) {
  // Те же правила старых анкет, что у основного графика. Только общие оси.
  const [a,b] = rows.map(({t,w})=>sensoryChart([t],[w],0));
  const axes = a.axes.map((axis,i)=>({...axis,values:[axis.value,b.axes[i].value]}))
    .filter(axis=>axis.values.every(Number.isFinite));
  if (!axes.length) return null;
  return <details className="space-y-3 pb-1">
    <summary className={'cursor-pointer py-3 text-sm font-medium '+accent}>Сравнение по шкалам</summary>
    {axes.map(({key,title,values})=><div key={key} className="grid grid-cols-[2rem_1fr_2rem] items-center gap-x-2">
      <span className="text-right text-sm font-semibold tabular-nums">{values[0]}</span>
      <div>
        <p className="mb-1 text-center text-xs">{title}</p>
        <div className="flex gap-1" aria-hidden>
          {values.map((n,i)=><div key={i} className="flex h-1.5 flex-1 rounded-full bg-stone-100 first:justify-end dark:bg-stone-800">
            <div className={'rounded-full '+colors[i]} style={{width:n+'%'}}/>
          </div>)}
        </div>
      </div>
      <span className="text-sm font-semibold tabular-nums">{values[1]}</span>
    </div>)}
    <p className={muted}>Интенсивность из 100. Слева — вино А, справа — Б.
      {!!(a.legacyTotal || b.legacyTotal) && ' В старых анкетах пропущены неподтверждённые 70.'}</p>
  </details>;
}

export function PairList({pairs,onOpen}) {
  const [limit,setLimit] = useState(8);
  if (!pairs.length) return <section className={panel}>
    <h3 className="font-semibold">Жду пару для сравнения</h3>
    <p className={'mt-1 '+muted}>Когда у двух разных вин с твоими оценками найдётся связь, я покажу её здесь. Например, два вина из одного хозяйства.</p>
  </section>;
  return <section aria-label="Список сравнений">
    <div className="divide-y divide-stone-200 rounded-2xl bg-white px-4 dark:divide-stone-800 dark:bg-stone-900">
      {pairs.slice(0,limit).map(pair=><button key={pair.key} type="button" onClick={()=>onOpen(pair.key)}
        className="flex w-full items-center gap-2 py-3.5 text-left">
        <span className="min-w-0 flex-1">
          <span className={'block text-[13px] '+accent}>{dateText(pair.rows[0].t.date)}</span>
          <span className="my-1 block font-semibold">{pair.title}</span>
          <span className={muted}>{names(pair)}</span>
        </span>
        <ChevronRight className="size-4 shrink-0" aria-hidden/>
      </button>)}
    </div>
    {pairs.length>limit && <button className={'min-h-11 w-full text-sm font-medium '+accent}
      onClick={()=>setLimit(n=>n+8)}>Показать ещё · {pairs.length-limit}</button>}
    <p className={'mt-3 '+muted}>У каждого вина беру последнюю дегустацию с оценкой.</p>
  </section>;
}

export function PairDetail({pair,notes,onQuiz}) {
  if (!pair) return <p className={panel}>После изменения записей это сравнение больше недоступно.</p>;
  const {rows,signal,question,kind} = pair;
  const passports = new Map(rows.filter(r=>r.passport).map(r=>[r.passport,r.estate]));
  return <article>
    <h3 className="mb-4 text-xl leading-tight font-semibold">{pair.title}</h3>
    <div className="divide-y divide-stone-200 rounded-2xl bg-white px-4 dark:divide-stone-800 dark:bg-stone-900">
      {rows.map(({t,label,style,price,grape},i)=><Link key={t.id} to={'/tasting/'+t.id}
        className="flex min-h-14 items-center gap-2 py-3">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{label}</span>
          <span className={'mt-1 flex items-baseline gap-1.5 '+muted}>
            <span className={dot(i)}/>{i?'Б':'А'} · {dateText(t.date)}
          </span>
          <span className={muted}>{[style,kind==='grape' && grape,kind==='price' && price.toLocaleString('ru-RU')+' ₽'].filter(Boolean).join(' · ')}</span>
        </span>
        <strong className={'text-lg tabular-nums '+accent}>{formatMean(t.totalScore)}</strong>
        <ChevronRight className="size-4 shrink-0" aria-hidden/>
      </Link>)}
    </div>
    <section className={'my-4 '+rose}>
      <p className="text-[15px] leading-relaxed">{pair.body}</p>
      {signal && <div className="mt-3 space-y-2">
        <h4 className="text-sm font-semibold">Из заметок · {signal[0].label}</h4>
        {signal.map((x,i)=><p key={x.tastingId} className="flex gap-2 text-sm">
          <span className={'mt-1.5 '+dot(i)}/><span>«{x.quote}»</span>
        </p>)}
      </div>}
      <h4 className={'mt-3 mb-1 text-sm font-semibold '+accent}>На что обратить внимание</h4>
      <p className="text-sm leading-relaxed">{question}</p>
      {onQuiz && <button type="button" className={'mt-2 min-h-11 text-sm font-semibold '+accent}
        onClick={onQuiz}>Проверить себя <ChevronRight className="inline size-4" aria-hidden/></button>}
    </section>
    {notes && pair.cacheKey && <div className={'mb-4 '+panel}>
      <PairInsight key={pair.cacheKey} pair={pair} notes={notes}/>
    </div>}
    <div className="divide-y divide-stone-200 rounded-2xl bg-white px-4 dark:divide-stone-800 dark:bg-stone-900">
      <PairChart rows={rows}/>
      {rows.some(r=>r.aromas.length>0) && <details>
        <summary className={'cursor-pointer py-3 text-sm font-medium '+accent}>Ароматы из дневника</summary>
        {rows.map(({t,aromas},i)=><p key={t.id} className="mb-2 flex gap-2 text-sm">
          <span className={'mt-1.5 '+dot(i)}/><span>{i?'Б':'А'} · {aromas.join(', ') || 'Нет отметок'}</span>
        </p>)}
      </details>}
      {rows.some(r=>r.estate || r.w.region || r.w.country) && <details>
        <summary className={'cursor-pointer py-3 text-sm font-medium '+accent}>Происхождение вин</summary>
        {rows.map(({t,w,estate},i)=><p key={t.id} className="mb-2 text-sm">
          {i?'Б':'А'} · {[estate,w.region,w.country].filter(Boolean).join(' · ') || 'Нет данных'}
        </p>)}
      </details>}
      {[...passports].map(([id,name])=><Link key={id} to={'/winery/'+id}
        className={'flex min-h-11 items-center gap-2 py-2 text-sm '+accent}>
        Паспорт · {name}<ChevronRight aria-hidden className="ml-auto size-4 shrink-0"/>
      </Link>)}
    </div>
  </article>;
}
