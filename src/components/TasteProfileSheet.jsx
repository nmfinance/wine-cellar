import { useLayoutEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ChevronRight, MessagesSquare, X } from 'lucide-react';
import { readSommelier } from '../data/portrait.js';
import { PairDetail, PairList } from './Discoveries.jsx';
import { makeRound, Quiz, Reviews, Stories } from './Study.jsx';
import { StudyMenu, TasteMenu, titles } from './SommelierMenu.jsx';
import { formatMean, formatTasteProfile, groupTitle, repeatAnswers } from '../ai/profileCore.js';
import { pluralize } from '../utils/plural.js';
import { accent, panel, Preferences, TasteChart } from './Portrait.jsx';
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

// Вкладки меняют корневой экран. Каждая вложенная страница — один шаг назад.
// При чтении карточки маршрутизатор сохраняет диалог и последний видимый шаг.
export default function TasteProfileSheet({ visible, initialEvent, step }) {
  const state = useLiveQuery(readSommelier, []);
  const navigate = useNavigate();
  const location = useLocation();
  const [round,setRound] = useState(null);
  const dialog = useRef(null);
  const body = useRef(null);
  const positions = useRef(new Map());
  const tab = step.tab ?? (initialEvent?.pair ? 'pair' : initialEvent ? 'history' : 'taste');
  const trail = step.trail ?? [];
  const page = trail.at(-1) ?? tab;
  const parent = trail.at(-2) ?? tab;
  const nested = trail.length > 0 || tab === 'pair';
  const back = () => navigate(-1);
  const close = () => navigate(-1-trail.length);

  function remember() {
    positions.current.set(page,{top:body.current.scrollTop,focus:document.activeElement});
  }
  function go(next,params) {
    remember();
    positions.current.delete(next);
    navigate(location,{state:{...step,...params,trail:[...trail,next]}});
  }
  function switchTab(next) {
    if (tab===next) { body.current.scrollTop=0; return; }
    remember();
    navigate(location,{replace:true,state:{sommelier:step.sommelier,tab:next}});
  }
  function start(questions) {
    setRound(makeRound(questions));
    if (page!=='round') go('round');
  }

  useLayoutEffect(()=>{
    if (!visible) return;
    const node = dialog.current;
    const before = document.body.style.overflow;
    node.showModal();
    document.body.style.overflow = 'hidden';
    return ()=>{node.close();document.body.style.overflow = before;};
  },[visible]);

  useLayoutEffect(()=>{
    if (!visible) return;
    const scroller = body.current;
    const saved = positions.current.get(page);
    if (saved?.focus?.isConnected && dialog.current.contains(saved.focus)) {
      saved.focus.focus({preventScroll:true});
    }
    scroller.scrollTop = saved?.top || 0;
  },[page,visible]);

  const pair = state?.pairs.find(p=>p.key===(step.pair ?? initialEvent?.pair));
  const questions = pair ? state.bank.filter(q=>q.pair===pair.key) : [];
  return <dialog ref={dialog} onCancel={e=>{e.preventDefault();back();}} aria-label="Сомелье"
    className="fixed inset-0 mx-auto h-dvh max-h-dvh w-full max-w-[480px] bg-stone-50 text-stone-900 backdrop:bg-black/40 open:flex open:flex-col dark:bg-stone-950 dark:text-stone-100">
    <header className="shrink-0 px-4 pt-[max(12px,env(safe-area-inset-top))] pb-3">
      <div className="flex items-center gap-2">
        {nested ? <button type="button" className={'mr-auto flex min-h-11 items-center gap-1.5 text-sm font-semibold '+accent}
          aria-label="Назад" onClick={back}>
          <ArrowLeft aria-hidden className="size-5"/>{trail.length ? titles[parent] : 'К вину'}
        </button> : <>
          <h2 className="flex-1 text-2xl font-semibold tracking-tight">Сомелье</h2>
          {state?.enabled && <button type="button" className={'flex min-h-11 items-center gap-1.5 text-sm font-semibold '+accent}
            onClick={()=>go('chat')}><MessagesSquare aria-hidden className="size-5"/>Чат</button>}
        </>}
        <button type="button" className="-mr-2 grid size-11 place-items-center" aria-label="Закрыть профиль" onClick={close}><X className="size-5" /></button>
      </div>
      {!nested && <div className="mt-2 flex rounded-xl bg-stone-200/75 p-1 dark:bg-stone-800" role="group" aria-label="Раздел сомелье">
        {['taste','study','history'].map(key=><button type="button" key={key} aria-pressed={tab===key}
          className="min-h-11 flex-1 rounded-lg text-sm font-medium aria-pressed:bg-white aria-pressed:font-semibold aria-pressed:text-wine-600 aria-pressed:shadow-sm dark:aria-pressed:bg-stone-900 dark:aria-pressed:text-wine-200"
          onClick={()=>switchTab(key)}>{titles[key]}</button>)}
      </div>}
    </header>
    {/* Внешние карточки открываются ссылками. Запоминаем позицию до закрытия диалога. */}
    <div ref={body} onClickCapture={e=>{if(e.target.closest('a[href^="#/"]')) remember();}}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(24px,env(safe-area-inset-bottom))] wrap-anywhere">
      {!state ? <p role="status">Собираю портрет…</p> : <>
        {nested && !['pair','round'].includes(page) && <h2 className="mb-4 text-xl font-semibold tracking-tight">{titles[page]}</h2>}
        <div hidden={page!=='taste'}><TasteMenu state={state} go={go}/></div>
        <div hidden={page!=='study'}><StudyMenu state={state} go={go}/></div>
        <div hidden={page!=='history'}><TasteHistory state={state} initial={initialEvent}/></div>
        {state.enabled ? <div hidden={page!=='chat'}><Conversation state={state}/></div>
          : page==='chat' && <p className={panel}>Чат доступен при включённом анализе записей.</p>}
        {page==='graph' && <TasteChart state={state}/>}
        {page==='notes' && <div className="space-y-4">
          <Preferences state={state}/>
          <div className={panel}><TasteNotes state={state}/></div>
          <section className={panel}>
            <h3 className="mb-3 font-semibold">Оценки и стили</h3>
            <Profile state={state}/>
          </section>
        </div>}
        {page==='stories' && <Stories stories={state.stories}/>}
        {page==='task' && <Lesson state={state}/>}
        {page==='reviews' && <Reviews checks={state.checks}/>}
        {trail.includes('pairs') && <div hidden={page!=='pairs'}>
          <PairList pairs={state.pairs} onOpen={pair=>go('pair',{pair})}/>
        </div>}
        {(tab==='pair' || trail.includes('pair')) && <div hidden={page!=='pair'}>
          <PairDetail key={pair?.key} pair={pair} notes={state.data.notes}
            onQuiz={questions.length ? ()=>start(questions) : null}/>
        </div>}
        {(page==='quiz' || page==='round') && <Quiz bank={state.bank} round={page==='round' ? round : null} start={start}/>}
      </>}
    </div>
  </dialog>;
}
