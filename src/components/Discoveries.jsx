import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ChevronDown, ChevronRight, Lightbulb } from 'lucide-react';
import { memoryQuestions } from '../ai/discoveries.js';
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
  return <section aria-label="Сравнение по шкалам" className="mt-3 space-y-3">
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
    <p className={muted}>Интенсивность из 100. Слева — первое вино, справа — второе.
      {!!(a.legacyTotal || b.legacyTotal) && ' На графике есть старые анкеты. Их исходные 70 пропущены.'}</p>
  </section>;
}

function Quiz({rows,questions}) {
  const [index,setIndex] = useState(0);
  const [answer,setAnswer] = useState(null);
  const question = questions[index];
  return <details className="mt-2">
    <summary className={'cursor-pointer py-3 text-sm font-semibold '+accent}>Проверить себя</summary>
    <p className={muted}>Вопрос {index+1} из {questions.length}</p>
    <p className="my-2 text-sm" aria-live="polite">{question.prompt}</p>
    <div className="space-y-1.5">
      {rows.map((r,i)=><button key={r.t.id} type="button" aria-pressed={i===answer}
        onClick={()=>setAnswer(i)}
        className="min-h-11 w-full rounded-xl border border-stone-200 px-3 py-2 text-left text-sm aria-pressed:border-current aria-pressed:text-wine-600 dark:border-stone-700 dark:aria-pressed:text-wine-200">
        {r.label}
      </button>)}
    </div>
    <p className="mt-2 text-sm font-medium" aria-live="polite">
      {answer!==null && (answer===question.correct ? 'Верно! ' : 'По твоим записям — ')+rows[question.correct].label+'.'}
    </p>
    {answer!==null && index+1<questions.length && <button type="button" className={'min-h-11 text-sm font-semibold '+accent}
      onClick={()=>{setIndex(index+1);setAnswer(null)}}>Ещё вопрос →</button>}
  </details>;
}

function Comparison({pair}) {
  const {rows,signal,question,kind} = pair;
  const quiz = memoryQuestions(pair);
  const passports = new Map(rows.filter(r=>r.passport).map(r=>[r.passport,r.estate]));
  return <>
    <p className="my-3 text-[15px] leading-relaxed">{pair.body}</p>
    <div className="grid grid-cols-2 gap-3 border-y border-stone-200 py-3 dark:border-stone-700">
      {rows.map(({t,w,label,estate,style,price,grape},i)=><div key={t.id} className="min-w-0">
        <Link className="block min-h-11" to={'/tasting/'+t.id}>
          <span className="flex items-center gap-1.5">
            <span className={dot(i)}/><strong className="text-xl tabular-nums">{formatMean(t.totalScore)}</strong>
            <ArrowUpRight aria-hidden className={'ml-auto size-4 '+accent}/>
          </span>
          <span className={'mt-1 block text-sm font-semibold '+accent}>{label}</span>
          <span className={muted}>{dateText(t.date)}</span>
        </Link>
        <div className={'mt-2 space-y-1 '+muted}>
          {estate && <p>{estate}</p>}
          <p>{[w.region,w.country].filter(Boolean).join(' · ')}</p>
          <p>{style}</p>
          {kind==='grape' && <p>{grape}</p>}
          {kind==='price' && <p>{price.toLocaleString('ru-RU')} ₽</p>}
        </div>
      </div>)}
    </div>
    <PairChart rows={rows}/>
    {signal && <div className="mt-3 space-y-2">
      <h4 className="text-sm font-semibold">Из заметок · {signal[0].label}</h4>
      {signal.map((x,i)=><p key={x.tastingId} className="flex gap-2 text-sm">
        <span className={'mt-1.5 '+dot(i)}/><span>«{x.quote}»</span>
      </p>)}
    </div>}
    <div className={'mt-3 text-sm leading-relaxed '+rose}>
      <h4 className={'mb-1 font-semibold '+accent}>На что обратить внимание</h4>
      {question}
    </div>
    {quiz.length>0 && <Quiz key={JSON.stringify(quiz)} rows={rows} questions={quiz}/>}
    {rows.some(r=>r.aromas.length>0) && <details>
      <summary className={'cursor-pointer py-3 text-sm font-medium '+accent}>Ароматы из дневника</summary>
      {rows.map(({t,aromas},i)=><p key={t.id} className="mb-2 flex gap-2 text-sm">
        <span className={'mt-1.5 '+dot(i)}/><span>{aromas.join(', ') || 'Нет отметок'}</span>
      </p>)}
    </details>}
    {[...passports].map(([id,name])=><Link key={id} to={'/winery/'+id}
      className={'flex min-h-11 items-center gap-2 border-t border-stone-200 py-2 text-sm dark:border-stone-700 '+accent}>
      Паспорт · {name}<ChevronRight aria-hidden className="ml-auto size-4 shrink-0"/>
    </Link>)}
  </>;
}

function Card({pair,primary}) {
  const [open,setOpen] = useState(primary);
  return <article className={panel}>
    <button className="w-full py-1 text-left" type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>
      <span className={'flex items-center gap-2 text-[13px] font-medium '+accent}>
        {dateText(pair.rows[0].t.date)}
        <ChevronDown aria-hidden className={'ml-auto size-4 '+(open?'rotate-180':'')}/>
      </span>
      <span className="mt-1 block text-lg leading-tight font-semibold">{pair.title}</span>
      {!open && <span className={'mt-1 block '+muted}>{names(pair)}</span>}
    </button>
    {open && <Comparison pair={pair}/>}
  </article>;
}

export default function Discoveries({pairs,selected}) {
  const [limit,setLimit] = useState(8);
  const first = pairs.find(p=>p.key===selected) || pairs[0];
  if (!first) return <section className={panel}>
    <h3 className="font-semibold">Жду пару для сравнения</h3>
    <p className={'mt-1 '+muted}>Когда у двух разных вин с твоими оценками найдётся связь, я покажу её здесь. Например, два вина из одного хозяйства.</p>
  </section>;
  const list = [first,...pairs.filter(p=>p!==first)];
  return <section aria-label="Сравнения вин" className="space-y-3">
    <p className={muted}>Сравнений — {list.length}. Для каждого вина беру последнюю дегустацию с оценкой. Нажми на название, чтобы открыть запись.</p>
    {list.slice(0,limit).map((pair,i)=><Card key={pair.key} pair={pair} primary={!i}/>)}
    {list.length>limit && <button className={'min-h-11 w-full text-sm font-medium '+accent}
      onClick={()=>setLimit(n=>n+8)}>Показать ещё · {list.length-limit}</button>}
  </section>;
}
