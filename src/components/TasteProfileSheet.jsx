import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { ChevronRight, X } from 'lucide-react';
import { readProfile } from '../ai/profile.js';
import { formatMean, formatTasteProfile, groupTitle, repeatAnswers } from '../ai/profileCore.js';
import { pluralize } from '../utils/plural.js';
import BottomSheet from './BottomSheet.jsx';
import TasteNotes from './TasteNotes.jsx';

const muted = 'text-[13px] leading-relaxed text-stone-600 dark:text-stone-400';
const heading = 'mt-5 mb-2 text-sm font-semibold';
const wineCount = n => n + ' ' + pluralize(n,'вино','вина','вин');

function Examples({ items }) {
  return items.map(x => <Link key={x.id} to={'/wine/' + x.id}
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

export default function TasteProfileSheet({ open, onClose }) {
  const state = useLiveQuery(() => open ? readProfile() : null, [open]);
  return <BottomSheet open={open} onClose={onClose}>
    <div className="flex items-center justify-between px-4">
      <h2 className="text-lg font-semibold">Мой вкус</h2>
      <button className="-mr-2 grid size-11 place-items-center" aria-label="Закрыть профиль" onClick={onClose}><X className="size-5" /></button>
    </div>
    <div className="max-h-[70dvh] touch-pan-y overflow-y-auto overscroll-contain px-4 pt-2 pb-6">
      {open && state && <Profile state={state} />}
    </div>
  </BottomSheet>;
}
