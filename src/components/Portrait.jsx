import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Wine, ChevronDown } from 'lucide-react';
import { leadingGroups, reactionOf, traitName, sensoryChart } from '../ai/portrait.js';
import { acceptedScore, formatMean } from '../ai/profileCore.js';
import { changePreference } from '../data/portrait.js';
import { pluralize } from '../utils/plural.js';

export const accent = 'text-wine-600 dark:text-wine-200';
export const muted = 'text-[13px] leading-relaxed text-stone-600 dark:text-stone-400';
export const panel = 'rounded-2xl bg-white px-4 py-3 dark:bg-stone-900';
export const rose = 'rounded-2xl bg-wine-100/70 p-4 dark:bg-wine-900';
export const count = n=> n+' '+pluralize(n,'вино','вина','вин');
export const choice = 'min-h-11 rounded-xl border border-stone-200 px-3 text-sm font-medium aria-pressed:border-transparent aria-pressed:bg-wine-600 aria-pressed:text-white dark:border-stone-700 dark:aria-pressed:bg-wine-200 dark:aria-pressed:text-wine-900';
export const dateText = d => Number.isFinite(Date.parse(d)) ? new Date(d).toLocaleDateString('ru-RU',{day:'numeric',month:'long'}) : '';

export function Citation({item:x,state}) {
  const t = state.tastings.find(t=>t.id===x.tastingId);
  if (!t) return null;
  return <Link to={'/tasting/'+x.tastingId} className="block border-t border-current/10 py-3 text-sm wrap-anywhere">
    <span className={'flex items-baseline justify-between gap-2 font-semibold '+accent}>
      <span>{x.name || 'Вино без названия'} →</span>
      {acceptedScore(t) && <span className="shrink-0 tabular-nums">{formatMean(t.totalScore)}</span>}
    </span>
    <span className={'block '+muted}>{dateText(t.date)} · {x.style}</span>
    {x.question && <span className={'mt-1 block '+muted}>{x.question}</span>}
    {x.quote && <span className="mt-1 block">«{x.quote}»</span>}
  </Link>;
}

function Evidence({g,state}) {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);
  const update = async value=>{
    setBusy(true);
    setError(false);
    try { await changePreference(g.key,value); }
    catch { setError(true); }
    finally { setBusy(false); }
  };
  return <div className="pb-2">
    <p className="mb-1 text-sm font-semibold">{traitName(g)} · {count(g.n)}</p>
    {g.examples.map((x,i)=><Citation key={i} item={x} state={state} />)}
    <details className="mb-1">
      <summary className={'min-h-11 cursor-pointer py-3 text-sm font-medium '+accent}>{g.answer ? 'Изменить уточнение' : 'Не совсем так? Уточнить'}</summary>
      <p className={'mb-2 '+muted}>Уточнение относится к этому признаку во всех стилях. Заметки останутся как есть.</p>
      <div className="flex flex-wrap gap-1.5">
        {Object.entries({like:'Нравится',dislike:'Не нравится',skip:'Не учитывать',...(g.answer && {reset:'Как в записях'})}).map(([value,label])=>
          <button key={value} className={choice} aria-pressed={g.answer===value} disabled={busy || g.answer===value} onClick={()=>update(value)}>{label}</button>)}
      </div>
      {error && <p role="alert" className="text-sm">Не удалось сохранить уточнение. Попробуй снова.</p>}
    </details>
  </div>;
}

function reason(g) {
  if (g.answer === 'skip') return 'Исключено из советов';
  if (g.answer) return 'Ты уточнил · '+(g.answer==='like' ? 'нравится' : 'не нравится');
  if (g.mixed) return 'Разные впечатления · '+count(g.n);
  if (g.grape) return (g.like ? 'Тебе нравится сорт' : 'Сорт тебе не нравится')+' · из твоих слов';
  return (g.like ? g.tier : 'Может помешать')+' · '+count(g.n);
}

function intro(main,data) {
  if (main.length) {
    const [a,b] = main;
    if (a.answer || a.grape) return 'Ты сам отметил это предпочтение. Буду учитывать его при выборе, даже если отдельная бутылка тебя разочарует.';
    const shared = b && !b.answer && a.examples.find(x=>b.examples.some(y=>y.tastingId===x.tastingId));
    const phrasing = {
      drinkability:'Тебе нравится, когда вино легко пьётся.',
      balance:'Ты ценишь вина, в которых разные ощущения дополняют друг друга.',
      food_pairing:'В заметках ты несколько раз хвалил вино за то, как хорошо оно сочетается с едой.',
      freshness:'Ты не раз отмечал, как тебе нравится ощущение свежести в вине.',
      development:'Тебе интересно, как вино меняется в бокале.',
      complexity:'Тебе нравится разгадывать вино, в котором есть над чем подумать.',
    };
    const first = phrasing[a.trait] || 'В твоих записях мне несколько раз встретилось одно предпочтение — «'+traitName(a).toLowerCase()+'».';
    const second = shared ? ' Вспомни «'+shared.name+'». В этой дегустации ты отметил оба качества.' :
      b ? ' Ещё один ориентир при выборе — '+traitName(b).toLowerCase()+'.' :
      ' Из последних примеров — «'+a.examples[0].name+'».';
    return first+second;
  }
  const favorite = data.styles.filter(s=>s.rated>=2).sort((a,b)=>b.avg-a.avg)[0];
  if (favorite) return 'В категории «'+favorite.style+'» ты оценил '+count(favorite.rated)+'. Средняя оценка — '+formatMean(favorite.avg)+'. Что у этих вин общего?';
  return data.tastingsCount ? 'Я собираю твои впечатления. Расскажи в следующей заметке, что понравилось, а что помешало.' :
    'После первой дегустации здесь появятся твои впечатления. Оценки, заметки и ответы помогут мне понять твой вкус.';
}

export function Portrait({state,onPair}) {
  const {main} = leadingGroups(state.data.notes);
  // Ссылка на пример уместна только если оба вина подтверждают наблюдение.
  const example = state.pairs.find(p=>main.some(g=>p.rows.every(r=>g.examples.some(x=>x.tastingId===r.t.id))));
  return <section className={rose}>
      <Wine aria-hidden className={'float-right ml-2 size-12 rotate-12 rounded-full bg-wine-400/10 p-2 stroke-[1.3] '+accent}/>
      <p className={'text-[13px] font-semibold '+accent}>Наблюдение сомелье</p>
      <h3 className="mt-1 mb-2 text-xl leading-tight font-semibold tracking-tight">{main.length ?
        main.map((g,i)=>i && !g.grape ? traitName(g).toLowerCase() : traitName(g)).join(' и ') : 'Знакомлюсь с твоим вкусом'}</h3>
      <p className="text-[15px] leading-relaxed">{intro(main,state.data)}</p>
      {main.length>0 && <details>
        <summary className={'-mb-2 cursor-pointer py-3 text-sm font-semibold '+accent}>Почему я так думаю</summary>
        <div className="mt-2">{main.map(g=><Evidence key={g.key} g={g} state={state}/>)}</div>
      </details>}
      {example && <button className={'mt-2 min-h-11 text-sm font-semibold '+accent} onClick={()=>onPair(example.key)}>Посмотреть пример →</button>}
    </section>;
}

export function Preferences({state}) {
  const {rest} = leadingGroups(state.data.notes);
  if (!rest.length) return null;
  const render = g=><details key={g.key} className="border-t border-stone-200 first:border-0 dark:border-stone-800">
    <summary className="group flex min-h-14 cursor-pointer list-none items-center justify-between gap-2 py-2.5">
      <span className="min-w-0 text-[15px] font-medium wrap-anywhere">{traitName(g)}
        <span className={'block font-normal '+muted}>{reason(g)}</span></span>
      <ChevronDown aria-hidden className="size-4 shrink-0 group-open:rotate-180" />
    </summary>
    <Evidence g={g} state={state}/>
  </details>;
  return <section>
      <h3 className="mb-2 font-semibold">Что я учту при выборе</h3>
      <div className="rounded-2xl bg-white px-4 dark:bg-stone-900">
        {rest.slice(0,3).map(render)}
        {rest.length>3 && <details className="border-t border-stone-200 dark:border-stone-800">
          <summary className={'cursor-pointer py-3 text-sm '+accent}>Ещё впечатления · {rest.length-3}</summary>
          {rest.slice(3).map(render)}
        </details>}
      </div>
    </section>;
}

export function TasteChart({state}) {
  const [all,setAll] = useState(false);
  const [filter,setFilter] = useState('');
  const styles = state.data.styles.filter(s=>s.rated);
  const style = styles.some(s=>s.style===filter) ? filter : '';
  const {axes,aromas,n,nose,reactions,recovered,legacyTotal} = sensoryChart(state.tastings,state.wines,all?0:8,style,state.data.notes);
  const measured = axes.filter(x=>x.n);
  if (!state.data.ratedCount) return <p className={panel}>График появится после первой дегустации с оценкой.</p>;
  return <section aria-label="Графический портрет вкуса" className={panel}>
    <h3 className="font-semibold">Вкус в бокале</h3>
    <div className="my-2 flex flex-wrap gap-2">
      <button className={choice} aria-pressed={!all} onClick={()=>setAll(false)}>От 8 баллов</button>
      <button className={choice} aria-pressed={all} onClick={()=>setAll(true)}>Все оценки</button>
    </div>
    {styles.length>1 && <select aria-label="Стиль для графика" className="my-1 min-h-11 w-full rounded-lg bg-stone-100 px-2 text-base dark:bg-stone-800" value={style} onChange={e=>setFilter(e.target.value)}>
      <option value="">Все стили</option>
      {styles.map(s=><option key={s.style}>{s.style}</option>)}
    </select>}
    {!n ? <p className={muted}>В этой группе пока нет вин. Попробуй «Все оценки».</p> : <>
      <p className={'mt-2 '+muted}>{count(n)} · {measured.length ? 'средняя интенсивность по твоим отметкам. У каждого вина один голос.' : 'из твоих записей'}</p>
      {legacyTotal>0 && <details className={muted}>
        <summary className={'cursor-pointer py-3 font-medium '+accent}>По старым анкетам · {recovered} из {legacyTotal} значений</summary>
        <p>Раньше все шкалы начинались с 70. Я учёл только значения, которые отличаются от 70. Они видны только на графике и не влияют на рекомендации. В новых дегустациях учитываю даже 70, если ты сам двигал ползунок.</p>
      </details>}
      {measured.map(({title,key,low,high,n,value})=><div key={key} className="mt-4">
        <div className="mb-2 flex items-baseline justify-between gap-2 text-sm"><span>{title}</span>
          <span className={'shrink-0 tabular-nums '+muted}>{count(n)} · {value}/100</span></div>
        <div role="meter" aria-label={title} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}
          className="relative mx-1 h-1.5 rounded-full bg-stone-200 dark:bg-stone-700">
          <div className="h-full rounded-full bg-wine-400" style={{width:value+'%'}}/>
          <div className="absolute top-1/2 size-3 -translate-1/2 rounded-full bg-wine-600 dark:bg-wine-200" style={{left:value+'%'}}/>
        </div>
        <div className={'mt-1 flex justify-between '+muted}><span>{low}</span><span>{high}</span></div>
      </div>)}
      {reactions.length>0 && <div className="mt-3">
        <h4 className="mb-2 text-sm font-medium">Что повторяется в заметках</h4>
        {reactions.map(r=><div key={r.key} className="mb-3">
          <div className="mb-1 flex justify-between gap-2 text-sm">
            <span>{r.label}</span>
            <span className={'shrink-0 '+muted}>{r.positive?'Нравится':'Мешает'} · {r.total} из {n}</span>
          </div>
          <div aria-hidden className="h-2 rounded-full bg-stone-100 dark:bg-stone-800">
            <div className={'h-full rounded-full '+(r.positive ? 'bg-wine-400':'bg-amber-600 dark:bg-amber-400')} style={{width:100*r.total/n+'%'}}/>
          </div>
        </div>)}
      </div>}
      {aromas.length>0 && <div className="mt-3">
        <h4 className="mb-2 text-sm font-medium">Какие ароматы ты замечал</h4>
        {aromas.map(([name,total])=><div key={name} className="mb-2 flex items-center gap-2 text-sm">
          <span className="w-1/3 wrap-anywhere">{name}</span>
          <div aria-hidden className="h-2 flex-1 rounded-full bg-stone-100 dark:bg-stone-800"><div className="h-full rounded-full bg-wine-400" style={{width:(100*total/nose)+'%'}}/></div>
          <span className="shrink-0 tabular-nums">{total} из {nose}</span>
        </div>)}
        <p className={muted}>Частота упоминаний среди вин с отмеченными ароматами. Нравится ли аромат, я сверяю по твоим словам.</p>
      </div>}
      {measured.length<axes.length && <p className={'mt-3 '+muted}>Пока без отметок — {axes.filter(x=>!x.n).map(x=>x.title.toLowerCase()).join(', ')}. Шкала появится, когда ты сам сдвинешь ползунок в дегустации.</p>}
    </>}
  </section>;
}
