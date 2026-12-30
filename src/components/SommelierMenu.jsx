import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, ChartNoAxesColumn, ChevronRight, CircleHelp, Columns2, ListChecks, NotebookPen, Wine } from 'lucide-react';
import { db } from '../db.js';
import { pluralize } from '../utils/plural.js';
import { accent, muted, Portrait } from './Portrait.jsx';

export const titles = {
  taste:'Мой вкус', study:'Изучать', history:'История', chat:'Чат с сомелье',
  graph:'График вкуса', notes:'Заметки и оценки', pairs:'Сравнения вин', pair:'К сравнению',
  stories:'Истории виноделен', quiz:'Викторина', task:'Моё задание', reviews:'Сверить с дневником',
};

function Group({title,children}) {
  return <section className="mt-5">
    <h3 className="mx-1 mb-2 text-[13px] font-semibold text-stone-600 dark:text-stone-400">{title}</h3>
    <div className="divide-y divide-stone-200 rounded-2xl bg-white px-4 dark:divide-stone-800 dark:bg-stone-900">
      {children}
    </div>
  </section>;
}

function Row({icon:Icon,to,go,hint}) {
  return <button type="button" className="flex min-h-14 w-full items-center gap-3 py-3.5 text-left" onClick={()=>go(to)}>
    <Icon aria-hidden className={'size-5 shrink-0 '+accent}/>
    <span className="min-w-0 flex-1">
      <span className="block font-semibold">{titles[to]}</span>
      {hint && <span className={'mt-0.5 block '+muted}>{hint}</span>}
    </span>
    <ChevronRight className="size-4 shrink-0 text-stone-500 dark:text-stone-400" aria-hidden/>
  </button>;
}

export function TasteMenu({state,go}) {
  return <>
    <Portrait state={state} onPair={pair=>go('pair',{pair})}/>
    <Group title="Подробности">
      <Row icon={ChartNoAxesColumn} go={go} to="graph"/>
      <Row icon={NotebookPen} go={go} to="notes"/>
    </Group>
  </>;
}

export function StudyMenu({state,go}) {
  const active = useLiveQuery(()=>db.meta.get('tasteLesson'),[]);
  const pairs = state.pairs.length;
  const stories = state.stories.length;
  const n = Math.min(5,state.bank.length);
  return <>
    <Group title="По твоим дегустациям">
      <Row icon={Columns2} go={go} to="pairs" hint={pairs ? pairs+' '+pluralize(pairs,'пара','пары','пар')+' из дневника' : 'Жду подходящую пару'}/>
      <Row icon={BookOpen} go={go} to="stories" hint={stories ? stories+' '+pluralize(stories,'хозяйство','хозяйства','хозяйств') : 'Пока нет историй'}/>
    </Group>
    <Group title="Практика">
      <Row icon={CircleHelp} go={go} to="quiz" hint={n ? n+' '+pluralize(n,'вопрос','вопроса','вопросов')+' за раунд' : 'Пока нет вопросов'}/>
      <Row icon={Wine} go={go} to="task" hint={active?.value?.title || 'Выбрать к следующей дегустации'}/>
      {!!state.checks.length && <Row icon={ListChecks} go={go} to="reviews" hint={'Осталось проверить · '+state.checks.length}/>}
    </Group>
  </>;
}
