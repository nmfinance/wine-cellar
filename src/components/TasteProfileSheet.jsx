import { useLayoutEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ChevronRight, X } from 'lucide-react';
import { readSommelier } from '../data/portrait.js';
import Discoveries, { DiscoveryPreview } from './Discoveries.jsx';
import { formatMean, formatTasteProfile, groupTitle, repeatAnswers } from '../ai/profileCore.js';
import { pluralize } from '../utils/plural.js';
import { Portrait, TasteChart } from './Portrait.jsx';
import TasteHistory from './TasteHistory.jsx';
import { Lesson, Conversation } from './Sommelier.jsx';
import TasteNotes from './TasteNotes.jsx';

const muted = 'text-[13px] leading-relaxed text-stone-600 dark:text-stone-400';
const heading = 'mt-5 mb-2 text-sm font-semibold';
const wineCount = n => n + ' ' + pluralize(n,'вино','вина','вин');

function Examples({ items }) {
  return items.map(x => <Link key={x.id} replace={false} to={'/wine/' + x.id}
    className="flex min-h-11 items-center gap-2 border-t border-stone-200 py-2 text-sm dark:border-stone-800">
    <span className="min-w-0 flex-1 wrap-anywhere">{[x.name,x.year].filter(Boolean).join(' ')}
      {x.repeat && <small className="block text-stone-500 dark:text-stone-400">Взял бы ещё раз? {repeatAnswers[x.repeat]}</small>}
    </span>
    <span className="tabular-nums">{formatMean(x.score)}</span><ChevronRight className="size-4" />
  </Link>);
}

function Pattern({ group:g }) {
  return <details className="mb-2 rounded-xl bg-stone-50 px-3 dark:bg-stone-800/60">
    <summary className="cursor-pointer py-3 text-sm">
      <span className="font-semibold">{groupTitle(g)}</span>
      <span className={'mt-1 block ' + muted}>{g.style}</span>
      <span className="mt-1 block font-medium tabular-nums">{wineCount(g.n)} · в среднем {formatMean(g.avg)}</span>
      <span className="block tabular-nums">Для сравнения · {wineCount(g.otherCount)} · {formatMean(g.baseline)}</span>
    </summary>
    <p className={muted}>{g.kind === 'blend' ? 'Сравниваем только купажи сходного стиля с известным составом.' :
      g.kind === 'aroma' ? 'Учитываем только вина, у которых ты отметил ароматы.' : 'Сравниваем вина одного стиля с заполненным признаком.'}</p>
    <div className="mt-2"><Examples items={g.examples} /></div>
    <p className={'my-2 ' + muted}>Остальные для сравнения</p>
    <Examples items={g.reference} />
  </details>;
}

function Profile({ state }) {
  const { data:d, personal, threshold } = state;
  const patterns = d.comparisons.filter(g => g.supported);
  const primary = patterns.find(g => g.kind === 'blend' || g.kind === 'solo') || patterns[0];
  const remaining = patterns.filter(g => g !== primary);
  const votes = d.repeat.yes + d.repeat.no + d.repeat.unsure;
  return <>
    <div className="flex items-start justify-between gap-3">
      <div>
        <p className="text-sm font-medium">{wineCount(d.winesCount)} · {d.tastingsCount} {pluralize(d.tastingsCount,'дегустация','дегустации','дегустаций')}</p>
        <p className={muted}>Купажей — {d.blends}. У каждого вина один голос.</p>
      </div>
      {d.ratedCount > 0 && <div className="text-right">
        <p className="text-xl font-semibold text-wine-600 tabular-nums dark:text-wine-400">{formatMean(d.avgAll)}</p>
        <p className="text-xs text-stone-500 dark:text-stone-400">средняя</p>
      </div>}
    </div>
    {!personal && <p className={'mt-3 ' + muted}>Для персональных советов в меню оценено {d.ratedCount} из {threshold} разных вин.</p>}
    {votes > 0 && <div className="mt-4 rounded-xl border border-stone-200 p-3 dark:border-stone-700">
      <p className="text-sm font-semibold">Взял бы ещё раз?</p>
      <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm">
        {Object.entries(repeatAnswers).map(([id,label]) => <span key={id}>{label} · {d.repeat[id]}</span>)}
      </p>
      <p className={'mt-1 ' + muted}>По последнему ответу для каждого вина. Пропуски не учитываются.</p>
    </div>}
    <TasteNotes state={state} />
    {d.ratedCount < 3 && <p className={'mt-4 ' + muted}>Для сравнения нужны две группы хотя бы по три похожих вина. Чтобы оценка учитывалась, измени хотя бы один балл при дегустации.</p>}
    {primary && <>
      <h3 className={heading}>Что выделяется</h3>
      <Pattern group={primary} />
      <p className={muted}>{primary.kind === 'blend'
        ? 'Оценка относится ко всему купажу. Чтобы проверить роль сорта, попробуй вина похожей сладости с разным составом.'
        : 'Совпадение ещё не объясняет твою оценку. Посмотри, что общего у этих вин.'}</p>
      {!!remaining.length && <details className="mt-2">
        <summary className="cursor-pointer py-2 text-sm font-medium text-wine-600 dark:text-wine-400">Другие наблюдения · {remaining.length}</summary>
        {remaining.map(g => <Pattern key={[g.style,g.kind,g.label].join('|')} group={g} />)}
      </details>}
    </>}
    {d.ratedCount >= 3 && !primary && <p className={'mt-4 ' + muted}>Пока мало сопоставимых вин для уверенных выводов. Можно изучить оценки по стилям.</p>}
    {!!d.styles.length && <>
      <h3 className={heading}>По стилям</h3>
      {d.styles.map(g => <details key={g.style} className="border-t border-stone-200 dark:border-stone-800">
        <summary className="cursor-pointer py-3 text-sm">
          <span className="float-right ml-2 font-semibold tabular-nums">{formatMean(g.avg)}</span>
          {g.style}
          <span className={'block ' + muted}>{wineCount(g.n)}{g.n !== g.rated && ' · с оценкой ' + g.rated}</span>
        </summary>
        <Examples items={g.examples} />
      </details>)}
    </>}
    {!!d.topAromas.length && <>
      <h3 className={heading}>Часто отмечал в винах с оценкой от 8</h3>
      <p className="text-sm">{d.topAromas.map(([a,n]) => a + ' (' + n + ')').join(' · ')}</p>
      <p className={'mt-1 ' + muted}>Это частота упоминаний. Отношение к аромату может быть разным.</p>
    </>}
    {d.budget && <p className="mt-4 text-sm">Цены вне ресторана · {d.budget}</p>}
    <details className="mt-3">
      <summary className="cursor-pointer py-3 text-sm font-medium">Как считается профиль</summary>
      <p className={muted}>Средняя по винам учитывает повторы одного вина один раз. В наблюдениях сравниваем две группы хотя бы по три вина со средней разницей от 0,5 балла. Единичный пример не определяет твой вкус. В новых записях учитываем только отмеченные характеристики и оценки, которые ты менял.</p>
    </details>
    {personal && <details>
      <summary className="cursor-pointer py-3 text-sm font-medium">Что получает сомелье при разборе меню</summary>
      <p className={'whitespace-pre-line ' + muted}>{formatTasteProfile(d)}</p>
    </details>}
  </>;
}

// Диалог поверх текущего экрана сохраняет уже выбранные фото винной карты.
export default function TasteProfileSheet({ visible, initialEvent, step }) {
  const state = useLiveQuery(readSommelier, []);
  const navigate = useNavigate();
  const location = useLocation();
  const [tab,setTab] = useState(initialEvent?.pair ? 'Открытия' : initialEvent ? 'История' : 'Портрет');
  const [selected,setSelected] = useState(initialEvent?.pair);
  const [initialPair,setInitialPair] = useState(initialEvent?.pair);
  const dialog = useRef(null);
  const body = useRef(null);
  const position = useRef({ top: 0 });
  const depth = Number(!!step.pair) + Number(!!step.quiz);
  const back = () => navigate(-1);
  const close = () => navigate(-1-depth);
  function openPair(pair) {
    if (initialPair) {
      setInitialPair(null);
      if (initialPair === pair) return;
    }
    if (step.pair === pair) return back();
    navigate(location, { state: { ...step, pair }, replace: !!step.pair });
  }
  function startQuiz() {
    position.current.beforeQuiz = body.current.scrollTop;
    navigate(location, { state: { ...step, quiz: true } });
  }
  useLayoutEffect(() => {
    if (!step.quiz && position.current.beforeQuiz != null) {
      body.current.scrollTop = position.current.beforeQuiz;
      delete position.current.beforeQuiz;
    }
  }, [step.quiz]);
  function show(label,key) {
    if (key) {
      setSelected(key);
      openPair(key);
    } else if (label !== tab) {
      setInitialPair(null);
      delete position.current.beforeQuiz;
      if (depth) navigate(-depth);
    }
    setTab(label);
    body.current.scrollTop=0;
  }
  useLayoutEffect(()=>{
    if (!visible) return;
    const node = dialog.current;
    const scroller = body.current;
    const before = document.body.style.overflow;
    node.showModal();
    position.current.focus?.focus({preventScroll:true});
    scroller.scrollTop = position.current.top;
    document.body.style.overflow = 'hidden';
    return ()=>{
      position.current.top = scroller.scrollTop;
      position.current.focus = document.activeElement;
      node.close();
      document.body.style.overflow = before;
    };
  },[visible]);
  const n = state?.data.tastingsCount;
  return <dialog ref={dialog} onCancel={e=>{e.preventDefault();back();}} aria-label="Мой вкус"
    className="fixed inset-0 mx-auto h-dvh max-h-dvh w-full max-w-[480px] bg-stone-50 text-stone-900 backdrop:bg-black/40 open:flex open:flex-col dark:bg-stone-950 dark:text-stone-100">
    <header className="shrink-0 px-4 pt-[max(12px,env(safe-area-inset-top))] pb-3">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-semibold tracking-tight">Мой вкус</h2>
        <button className="-mr-2 grid size-11 place-items-center" aria-label="Закрыть профиль" onClick={close}><X className="size-5" /></button>
      </div>
      {state && <p className={muted}>{n} {pluralize(n,'дегустация','дегустации','дегустаций')}
        {state.enabled ? ' · '+state.data.notes.total+' с заметками или ответами' : ' · анализ записей выключен'}</p>}
      <div className="mt-3 flex rounded-xl bg-stone-200/75 p-1 dark:bg-stone-800" role="group" aria-label="Раздел профиля">
        {['Портрет','Открытия','История'].map(label=><button type="button" key={label} aria-pressed={tab===label}
          className="min-h-11 flex-1 rounded-lg text-sm font-medium aria-pressed:bg-white aria-pressed:font-semibold aria-pressed:text-wine-600 aria-pressed:shadow-sm dark:aria-pressed:bg-stone-900 dark:aria-pressed:text-wine-200"
          onClick={()=>show(label)}>{label}</button>)}
      </div>
    </header>
    <div ref={body} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(24px,env(safe-area-inset-bottom))] wrap-anywhere">
      {!state ? <p role="status">Собираю портрет…</p> : <>
        <div hidden={tab!=='Портрет'} className="space-y-4">
          <Portrait state={state}/>
          {state.enabled && <Conversation state={state}/>}
          {state.pairs.length>0 && <DiscoveryPreview pair={state.pairs[0]} onOpen={pair=>show('Открытия',pair)}/>}
          <Lesson state={state}/>
          <TasteChart state={state}/>
          <section className="rounded-2xl bg-white p-4 dark:bg-stone-900">
            <h3 className="mb-3 font-semibold">Подробный разбор</h3>
            <Profile state={state}/>
          </section>
        </div>
        {tab==='Открытия' && <Discoveries state={state} selected={selected}
          expanded={step.pair ?? initialPair} onPair={openPair}
          quiz={step.quiz} startQuiz={startQuiz} exitQuiz={back}/>}
        <div hidden={tab!=='История'}><TasteHistory state={state} initial={initialEvent}/></div>
      </>}
    </div>
  </dialog>;
}
