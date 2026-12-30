import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, ChevronDown, MessagesSquare, Send } from 'lucide-react';
import { Link } from 'react-router-dom';
import { db } from '../db.js';
import { lessonChoices } from '../ai/lessons.js';
import { setLesson, sendQuestion, clearConversation, conversation } from '../data/portrait.js';
import { accent, panel, muted, choice } from './Portrait.jsx';

export function Lesson({state}) {
  const active = useLiveQuery(()=>db.meta.get('tasteLesson'));
  const [picked,pick] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);
  const options = lessonChoices(state.data,state.tastings);
  const task = active?.value || options.find(x=>x.id===picked) || options[0];
  const ref = state.wines.find(w=>w.id===task.reference);
  const latest = state.tastings.filter(t=>t.aiQuestions?.some(q=>q.lesson && q.answer))
    .sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)))[0];
  async function save(next) {
    setBusy(true);
    setError(false);
    try { await setLesson(next); pick(''); }
    catch { setError(true); }
    finally { setBusy(false); }
  }
  return <section className={panel} aria-label="Задание сомелье">
    <h3 className={'flex items-center gap-2 text-sm font-semibold '+accent}><BookOpen className="size-4" aria-hidden/>
      {active ? 'Твоё задание' : 'Задание сомелье'}</h3>
    <p className="mt-2 font-semibold">{task.title}</p>
    {task.why && <p className={'mt-1 '+muted}>{task.why}</p>}
    {ref && <Link replace={false} className={'block py-2 text-sm '+accent} to={'/wine/'+ref.id}>Для сравнения · {ref.name} →</Link>}
    <p className="my-2 text-sm leading-relaxed">{task.question}</p>
    <p className={muted}>{active ? 'Ждёт в форме дегустации' : 'Появится в форме дегустации'} · {task.style || 'любое вино'}{task.reference && ' · другая бутылка'}.</p>
    <div className="mt-2 flex flex-wrap items-center gap-3">
      {active ? <button className={'min-h-11 text-sm '+accent} disabled={busy} onClick={()=>save(null)}>Отложить задание</button> : <>
        <button className="min-h-11 rounded-xl bg-wine-600 px-4 text-sm font-medium text-white dark:bg-wine-400 dark:text-stone-950" disabled={busy} onClick={()=>save(task)}>Возьму задание</button>
        <button className={'min-h-11 text-sm font-medium '+accent} disabled={busy}
          onClick={()=>pick(options[(options.indexOf(task)+1)%options.length].id)}>Другое</button>
      </>}
    </div>
    {latest && <Link to={'/tasting/'+latest.id} className={'block py-2 text-sm '+accent}>Последнее выполненное задание →</Link>}
    {error && <p role="alert" className="text-sm">Не удалось сохранить задание. Повтори попытку.</p>}
  </section>;
}

const errors = {
  offline:'Без сети доступны прежние ответы. Отправь вопрос, когда появится интернет.',
  daily_limit:'На сегодня запросы закончились. Попробуй завтра.',
  bad_json:'Не удалось разобрать ответ. Отправь вопрос ещё раз.',
  changed:'Переписка изменилась в другом окне. Проверь её перед повторной отправкой.',
};

export function Conversation({state}) {
  const chat = useLiveQuery(conversation);
  const [question,setQuestion] = useState('');
  const [cellar,setCellar] = useState(false);
  const [error,setError] = useState('');
  const [pending,setPending] = useState(false);
  const request = useRef(null);
  const answer = useRef(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  const turns = chat?.turns || [];
  const suggestion = state.data.styles.some(s=>s.style.startsWith('Оранжевые') && s.rated>=2)
    ? 'Что меня зацепило в оранжевых?' : 'Что общего у вин, которые я высоко оценил?';
  const send = async e=>{
    e.preventDefault();
    if (request.current || !question.trim()) return;
    const controller = new AbortController();
    request.current = controller;
    setError('');
    setPending(true);
    try {
      await sendQuestion(question,cellar,controller.signal);
      setQuestion('');
      requestAnimationFrame(()=>answer.current?.scrollIntoView({block:'nearest'}));
    } catch (e) {
      if (!controller.signal.aborted) setError(errors[e.message] || 'Ответ не получен. Проверь связь и повтори отправку.');
    } finally { request.current = null; setPending(false); }
  };
  async function clear() {
    if (!window.confirm('Удалить историю диалога на этом устройстве? Заметки и уточнения сохранятся.')) return;
    try { await clearConversation();setError(''); }
    catch { setError('Не удалось удалить переписку.'); }
  }
  const message = t=><div key={t.date} className="my-2 space-y-2 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
    <p className="ml-4 rounded-2xl rounded-br-sm bg-wine-100 p-3 dark:bg-wine-900">{t.question}</p>
    <p className="mr-3 rounded-2xl rounded-bl-sm bg-stone-100 p-3 dark:bg-stone-800">{t.answer}</p>
  </div>;
  return <details className={'group '+panel}>
    <summary className={'flex min-h-11 cursor-pointer list-none items-center gap-2 font-semibold '+accent}>
      <MessagesSquare aria-hidden className="size-5"/>Обсудить с сомелье <ChevronDown aria-hidden className="ml-auto size-4 group-open:rotate-180"/>
    </summary>
    {turns.length>1 && <details>
      <summary className={'cursor-pointer py-3 '+muted}>Раньше · {turns.length-1}</summary>
      {turns.slice(0,-1).map(message)}
    </details>}
    <div ref={answer} aria-live="polite">{turns.length>0 && message(turns.at(-1))}</div>
    <form onSubmit={send}>
      {!question && <button className={'mb-2 block text-left '+choice} type="button" onClick={()=>setQuestion(suggestion)}>{suggestion}</button>}
      <textarea className="block w-full rounded-xl border border-stone-300 bg-transparent p-3 text-base dark:border-stone-700" rows={2} maxLength={1000}
        value={question} onChange={e=>setQuestion(e.target.value)} aria-label="Вопрос сомелье" placeholder="Например, что попробовать дальше?" disabled={pending}/>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-wine-600" checked={cellar} disabled={pending} onChange={e=>setCellar(e.target.checked)}/>
        Учесть вина в погребе
      </label>
      <p className={muted}>В Gemini уйдут вопрос, сводка вкуса и до четырёх предыдущих пар реплик. {cellar ? 'Также названия, годы, стили и сорта до 80 вин из погреба. ' : 'Реплики с подбором из погреба пропускаются. '}Последние 100 ответов хранятся здесь и входят в бэкап.</p>
      {error && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <button className="flex min-h-11 items-center gap-2 rounded-xl bg-wine-600 px-4 text-sm font-medium text-white disabled:opacity-50 dark:bg-wine-400 dark:text-stone-950" disabled={!question.trim() || pending}>
          <Send className="size-4" aria-hidden/>{pending?'Думаю…':'Отправить'}
        </button>
        {pending ? <button type="button" className="min-h-11 text-sm" onClick={()=>request.current?.abort()}>Отмена</button> :
          !!turns.length && <button className={'min-h-11 '+muted} type="button" onClick={clear}>Очистить диалог</button>}
      </div>
    </form>
  </details>;
}
