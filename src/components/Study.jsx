import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { BookOpen, Check, Sparkles } from 'lucide-react';
import { explainPair, savedInsight, reviewScale, saveAnswer, quizLog } from '../data/portrait.js';
import { progressFor } from '../ai/study.js';
import { useOnline } from './OfflineBadge.jsx';
import { accent, muted, panel, rose, choice, dateText } from './Portrait.jsx';

const action = 'min-h-11 rounded-xl bg-wine-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 dark:bg-wine-200 dark:text-wine-900';
const link = 'min-h-11 py-2 text-left text-sm font-semibold '+accent;

function Source({url}) {
  return <a className={'inline-flex min-h-11 items-center text-sm underline '+accent}
    target="_blank" rel="noopener noreferrer" href={url}>Источник · {new URL(url).hostname.replace(/^www\./,'')} ↗</a>;
}

function Story({item}) {
  return <div className="pt-2">
    <h4 className="font-semibold">{item.estate}</h4>
    {item.rows.map(r=><Link className={'block py-1 text-sm '+accent} key={r.t.id}
      to={'/tasting/'+r.t.id}>{r.label} · {dateText(r.t.date)} →</Link>)}
    <p className="mt-1 text-[15px] leading-relaxed">{item.body}</p>
    <Source url={item.url}/>
  </div>;
}

function Stories({stories}) {
  const now = new Date();
  const day = Date.UTC(now.getFullYear(),now.getMonth(),now.getDate())/86400000;
  const today = stories[day%stories.length];
  return <section className={panel} aria-label="Истории хозяйств">
    <h3 className={'flex items-center gap-2 text-sm font-semibold '+accent}><BookOpen className="size-4"/>История дня</h3>
    <details>
      <summary className="cursor-pointer py-3 font-semibold">{today.estate} · {today.rows[0].label}</summary>
      <Story item={today}/>
    </details>
    {stories.length>1 && <details className="border-t border-current/10">
      <summary className={'cursor-pointer '+link}>Другие истории · {stories.length-1}</summary>
      {stories.filter(s=>s!==today).map(s=><details key={s.url}>
        <summary className="cursor-pointer py-3 text-sm font-semibold">{s.estate}</summary>
        <Story item={s}/>
      </details>)}
    </details>}
  </section>;
}

export function PairInsight({pair,notes}) {
  const online = useOnline();
  const saved = useLiveQuery(()=>savedInsight(pair.cacheKey),[pair.cacheKey]);
  const request = useRef(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  useEffect(()=>()=>request.current?.abort(),[]);
  async function ask() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      await explainPair(pair,notes,controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) setError(e.message==='daily_limit' ? 'На сегодня запросы закончились.' :
        'Не получилось разобрать пару. Попробуй ещё раз.');
    } finally {
      request.current = null;
      setBusy(false);
    }
  }
  return <section className="mt-3 border-t border-current/10 pt-3">
    <h4 className={'flex items-center gap-1.5 font-semibold '+accent}><Sparkles className="size-4"/>Разбор сомелье · ИИ</h4>
    {saved ? <div className="mt-2 space-y-3 text-[15px] leading-relaxed">
      <p>{saved.observation}</p>
      <p><b className="block text-sm">Возможное объяснение</b>{saved.hypothesis}</p>
      <p><b className="block text-sm">Как проверить</b>{saved.practice}</p>
      <p className={muted}>А — первое вино, Б — второе. Сверяй предположения с дневником.</p>
    </div> : saved===undefined ? <p className={muted}>Проверяю сохранённые разборы…</p> : <>
      <p className={'mt-1 '+muted}>{online
        ? 'Gemini получит стили, оценки, ароматы, реакции и фрагменты заметок с ответами по этой паре. Разбор сохранится для чтения без сети.'
        : 'Для нового разбора нужен интернет.'}</p>
      {error && <p role="alert" className={muted}>{error}</p>}
      {busy ? <button className={link} onClick={()=>request.current?.abort()}>Сравниваю… Отменить</button>
        : online && <button className={link} onClick={ask}>Разобрать пару с ИИ →</button>}
    </>}
  </section>;
}

function Review({check:c}) {
  const [value,setValue] = useState(c.value);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);
  async function save() {
    if (busy) return;
    setBusy(true);
    try { await reviewScale(c,value); }
    catch { setError(true); setBusy(false); }
  }
  return <div className="space-y-2 border-t border-current/10 py-3 text-sm">
    <Link className={'block font-semibold '+accent} to={'/tasting/'+c.id}>{c.wine} · {dateText(c.date)} →</Link>
    <p>«{c.quote}»</p>
    <p>{c.label} · {c.value} из 100{c.legacy?' · старая анкета':''}</p>
    <label className="block">Как ты помнишь это сейчас? <b>{value}</b>
      <input type="range" min="0" max="100" step="1" value={value} disabled={busy}
        className="block h-11 w-full accent-wine-600" onChange={e=>setValue(+e.target.value)}/>
    </label>
    <p className={muted}>Итоговая оценка сохранится. Если сомневаешься, вернись к вопросу позже.</p>
    <button className={choice} disabled={busy} onClick={save}>{value===c.value?'Оставить как есть':'Сохранить '+value+' из 100'}</button>
    {error && <p role="alert">Не удалось сохранить. Открой запись ещё раз.</p>}
  </div>;
}

function shuffled(items) {
  const copy = items.slice();
  for (let i=copy.length-1;i>0;i--) {
    const j = Math.floor(Math.random()*(i+1));
    [copy[i],copy[j]] = [copy[j],copy[i]];
  }
  return copy;
}

// Набор вопросов фиксирован до конца раунда. Оцениваем только первую попытку.
function Round({session,exit,start}) {
  const [index,setIndex] = useState(0);
  const [response,setResponse] = useState(null);
  const [mistakes,setMistakes] = useState([]);
  const [error,setError] = useState(false);
  const locked = useRef(false);
  const top = useRef(null);
  const current = session[index];
  const q = current?.q;
  useEffect(()=>{top.current?.focus(); top.current?.scrollIntoView({block:'start'});},[index,session]);
  async function answer(i) {
    if (locked.current) return;
    locked.current=true;
    setError(false);
    try {
      await saveAnswer(q.id,i===q.correct);
      setResponse(i);
      if (i!==q.correct) setMistakes(prev=>[...prev,q]);
    } catch {
      setError(true);
      locked.current=false;
    }
  }
  function next() {
    locked.current=false;
    setResponse(null);
    setIndex(index+1);
  }
  const done = response!==null;
  return <section className={panel} aria-label="Викторина">
    <div className="flex items-center justify-between gap-2">
      <h3 ref={top} tabIndex={-1} className={'text-sm font-bold outline-none '+accent}>
        {q?'Вопрос '+(index+1)+' из '+session.length:'Раунд завершён'}</h3>
      <button className={link} onClick={exit}>К открытиям</button>
    </div>
    {!q ? <div className="space-y-3 pb-2">
      <p className="text-xl font-semibold">Верно · {session.length-mistakes.length} из {session.length}</p>
      {mistakes.length ? <button className={action} onClick={()=>start(mistakes)}>Повторить ошибки · {mistakes.length}</button>
        : <p className={muted}>Все ответы верны. Прогресс сохранён.</p>}
    </div> : <>
      <div className="my-2 h-1 overflow-hidden rounded-full bg-stone-200 dark:bg-stone-700">
        <div className="h-full bg-wine-600 dark:bg-wine-400" style={{width:100*(index+Number(done))/session.length+'%'}}/>
      </div>
      <h4 className="my-4 text-lg font-semibold" aria-live="polite">{q.prompt}</h4>
      <div className="space-y-2 pb-3">
        {current.order.map(i=><button key={i} disabled={done} onClick={()=>answer(i)}
          className={'flex min-h-12 w-full items-center gap-2 rounded-xl border p-3 text-left font-medium '+
            (done && i===q.correct?'border-teal-600 bg-teal-500/10':i===response?'border-wine-400 bg-wine-400/10':'border-current/15')}>
          {done && i===q.correct && <Check className="size-5 shrink-0" aria-hidden/>}{q.options[i]}
        </button>)}
      </div>
      {error && <p role="alert">Не удалось записать ответ. Попробуй ещё раз.</p>}
      {done && <div role="status" className={rose}>
        <p className="font-semibold">{response===q.correct?'Верно!':'Правильный ответ — '+q.options[q.correct]+'.'}</p>
        <p className="mt-1 text-sm leading-relaxed">{q.why}</p>
        {q.url && <Source url={q.url}/>}
        <button className={'mt-3 block w-full '+action} onClick={next}>{index+1<session.length?'Ещё вопрос →':'Результат'}</button>
      </div>}
    </>}
  </section>;
}

export default function Study({state,children,quiz,startQuiz,exitQuiz}) {
  const log = useLiveQuery(quizLog,[]);
  const {bank,stories,checks} = state;
  const [round,setRound] = useState(null);
  const {fresh,wrong,passed} = progressFor(bank,log);
  function start(questions) {
    setRound({id:crypto.randomUUID(),session:questions.map(q=>({q,order:shuffled([0,1])}))});
    if (!quiz) startQuiz();
  }
  const playing = quiz && round && round.session.every(({q})=>bank.some(x=>x.id===q.id));
  const practice = [...shuffled(fresh),...shuffled(wrong)];
  return <>
    {playing && <Round key={round.id} session={round.session} exit={exitQuiz} start={start}/>}
    <div hidden={!!playing} className="space-y-3">
    {!!bank.length && <section className={rose} aria-label="Прогресс викторины">
      <h3 className="text-lg font-semibold">Викторина по дневнику</h3>
      <p className={'mb-3 mt-1 '+muted}>Верно · {passed.length} из {bank.length} · Новых вопросов — {fresh.length}</p>
      <div className="flex flex-wrap gap-2">
        <button className={action} disabled={!log} onClick={()=>start((practice.length?practice:shuffled(bank)).slice(0,5))}>
          {practice.length?'Начать раунд':'Пройти ещё раз'} · {Math.min(5,practice.length||bank.length)}
        </button>
        {!!wrong.length && <button className={link} onClick={()=>start(shuffled(wrong))}>Повторить ошибки · {wrong.length}</button>}
      </div>
    </section>}
    {!!checks.length && <details className={panel}>
      <summary className="cursor-pointer py-2 font-semibold">Сверить с дневником · {checks.length}</summary>
      <p className={'mb-2 '+muted}>Слова и шкала могут описывать разные впечатления. Проверь совпадение.</p>
      {checks.map(c=><Review key={c.stamp} check={c}/>)}
    </details>}
    {!!stories.length && <Stories stories={stories}/>}
    {children(pair=>start(bank.filter(q=>q.pair===pair.key)))}
    </div>
  </>;
}
