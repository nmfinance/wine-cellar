import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { pausedUntil, setNotesEnabled } from '../data/noteAnalysis.js';
import { pluralize } from '../utils/plural.js';

const muted = 'text-[13px] leading-relaxed text-stone-600 dark:text-stone-400';
const accent = 'text-wine-600 dark:text-wine-400';
const count = n => n + ' ' + pluralize(n,'вино','вина','вин');

function Observation({ group }) {
  const {like,dislike,n,label,style,examples} = group;
  const mixed = like > 0 && dislike > 0;
  return <details className="mb-2 rounded-xl bg-stone-50 px-3 text-sm dark:bg-stone-800/60">
    <summary className="cursor-pointer py-3">
      <span className="font-semibold">{label}</span>
      <span className={'mt-1 block ' + muted}>{style}</span>
      <span className="mt-1 block">{mixed ? 'Реакции различались' : like ? 'Понравилось' : 'Мешало'} · {count(n)}</span>
    </summary>
    {mixed && <p className={'pb-2 ' + muted}>Впечатления расходятся. Сомелье пока не использует этот вывод для рекомендаций.</p>}
    {examples.map((x,i) => <Link key={i} to={'/tasting/' + x.tastingId}
      className="block border-t border-stone-200 py-3 wrap-anywhere dark:border-stone-700">
      <span className={'block font-medium ' + accent}>{x.name} →</span>
      <span className={'block ' + muted}>{x.reaction === 'like' ? 'Понравилось' : 'Мешало'}
        {x.afterAir && ' · После аэрации'}</span>
      {x.question && <span className={'block ' + muted}>{x.question}</span>}
      <span className="block">«{x.quote}»</span>
    </Link>)}
  </details>;
}

function Progress({ notes, budget }) {
  const [online,setOnline] = useState(navigator.onLine !== false);
  useEffect(() => {
    const refresh = () => setOnline(navigator.onLine !== false);
    window.addEventListener('online',refresh);
    window.addEventListener('offline',refresh);
    return () => {
      window.removeEventListener('online',refresh);
      window.removeEventListener('offline',refresh);
    };
  },[]);
  const {done,total,deferred,patterns} = notes;
  if (!total) return <p className={muted}>После первой заметки или ответа на вопрос здесь появится разбор.</p>;
  const until = pausedUntil(budget);
  const status = done === total
    ? patterns.length ? '' : 'Явных реакций на свойства вина пока нет.'
    : !online ? 'Продолжу, когда появится интернет.'
    : until > Date.now() ? 'Разбор отложен. Продолжу автоматически после ' +
      new Date(until).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}) + '.'
    : done + deferred === total ? 'Не все ответы ИИ удалось проверить. Повторю автоматически.'
    : 'Сомелье читает записи…';
  return <p className={muted} role="status">Разобрано дегустаций с текстом · {done} из {total}. {status}</p>;
}

export default function TasteNotes({ state }) {
  const {enabled,noteBudget:budget,data:{notes}} = state;
  const [error,setError] = useState(false);
  const [pending,setPending] = useState(null);
  useEffect(() => { setPending(null); },[enabled]);
  const change = async e => {
    const checked = e.target.checked;
    setPending(checked);
    setError(false);
    try { await setNotesEnabled(checked); }
    catch {
      setPending(null);
      setError(true);
    }
  };
  const recurring = notes?.patterns.filter(g => g.n > 1) || [];
  const single = notes?.patterns.filter(g => g.n === 1) || [];
  const preview = !recurring.length && single.length ? single.shift() : null;
  const show = g => <Observation key={g.key} group={g} />;
  return <section aria-label="Из твоих записей" className="mt-5">
    <h3 className="mb-1 text-sm font-semibold">Из твоих записей</h3>
    {enabled ? <>
      <Progress notes={notes} budget={budget} />
      {recurring.length > 0 && <div className="mt-2">{recurring.slice(0,2).map(show)}</div>}
      {recurring.length > 2 && <details>
        <summary className={'cursor-pointer py-2 text-sm font-medium ' + accent}>Ещё наблюдения · {recurring.length - 2}</summary>
        {recurring.slice(2).map(show)}
      </details>}
      {preview && <>
        <p className={'my-2 ' + muted}>Пока это единичное впечатление. Для советов подожду совпадения у другого вина того же стиля.</p>
        {show(preview)}
      </>}
      {single.length > 0 && <details>
        <summary className={'cursor-pointer py-2 text-sm font-medium ' + accent}>{preview ? 'Другие впечатления' : 'Единичные впечатления'} · {single.length}</summary>
        <p className={'mb-2 ' + muted}>Одна бутылка даёт повод присмотреться. Для советов нужны совпадения хотя бы у двух разных вин одного стиля.</p>
        {single.map(show)}
      </details>}
    </> : <p className={muted}>Анализ записей выключен. Оценки и ответы о повторе по-прежнему учитываются.</p>}
    <details>
      <summary className={'cursor-pointer py-2 ' + muted}>Как ИИ читает заметки</summary>
      <p className={muted}>В Gemini передаются тексты заметок, в том числе после аэрации, и заполненные ответы вместе с вопросами. ИИ может ошибиться. Раскрой наблюдение, чтобы сверить его со своими словами.</p>
      <p className={'mt-2 ' + muted}>Для советов по стилю нужны совпадающие реакции хотя бы на два разных вина. Цитаты остаются в дегустациях и в запрос на разбор меню не попадают.</p>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" checked={pending ?? enabled} disabled={pending !== null} onChange={change} className="size-4 accent-wine-600" />
        Анализировать заметки и ответы
      </label>
      <p className={muted}>При отключении прошлые разборы сохранятся на устройстве и перестанут влиять на профиль. Новые тексты не будут отправляться и для разбора оценки.</p>
      {error && <p role="alert" className="text-sm text-red-600">Не удалось сохранить настройку.</p>}
    </details>
  </section>;
}
