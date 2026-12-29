import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, MapPinned, Search, X } from 'lucide-react';
import { mapEntries, hasPoint, trusted } from '../data/mapWines.js';
import { usePageTitle } from '../utils/title.js';
import { useSheetDrag } from '../utils/sheetDrag.js';
import { useWineryMap } from '../map/useWineryMap.js';
import MapDirectory, { directoryRows } from '../components/MapDirectory.jsx';
import WineryCard, { UnlinkedWine } from '../components/WineryCard.jsx';

// Возврат из паспорта или вина восстанавливает только соответствующий вход
// в историю. Новый вход из погреба снова показывает все хозяйства.
const visits = new Map();
const empty = [];
function visit(location) {
  if (visits.has(location.key)) return visits.get(location.key);
  const state = { selected:location.state, countries:[] };
  if (visits.size >= 12) visits.delete(visits.keys().next().value);
  visits.set(location.key, state);
  return state;
}

function fitMap(map, points) {
  if (!points.length) return;
  const lat = points.map(p => p.winery.lat);
  const lng = points.map(p => p.winery.lng);
  map.fitBounds([[Math.min(...lng), Math.min(...lat)], [Math.max(...lng), Math.max(...lat)]], {
    padding: { top:140, left:38, right:38, bottom:56 }, maxZoom:11, duration:0,
  });
}

const surface = 'bg-white/95 shadow-md backdrop-blur dark:bg-stone-900/95';
const roundButton = 'flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm ' + surface;

export default function MapScreen() {
  const navigate = useNavigate();
  const location = useLocation();
  usePageTitle('Карта виноделен');
  const [session] = useState(() => visit(location));
  const [selected, setSelected] = useState(session.selected);
  const [expanded, setExpanded] = useState(false);
  const [panel, setPanel] = useState(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState(session.countries);
  const container = useRef(null);
  const sheet = useRef(null);
  const collection = useLiveQuery(mapEntries);
  const entries = collection?.entries || empty;
  const unlinked = collection?.unlinked || empty;
  const rows = useMemo(() => directoryRows(entries,unlinked), [entries,unlinked]);
  const countries = useMemo(() => [...new Set(rows.map(r => r.country).filter(Boolean))]
    .sort((a,b) => a.localeCompare(b,'ru')), [rows]);
  const filtered = filter.length ? rows.filter(r => filter.includes(r.country)) : rows;
  const missing = filtered.filter(r => !r.placed);
  const points = useMemo(() => entries.filter(({winery:w}) =>
    hasPoint(w) && (!filter.length || filter.includes(w.country))), [entries,filter]);
  const geojson = useMemo(() => ({
    type:'FeatureCollection',
    features: points.map(({winery:w}) => ({
      type:'Feature', geometry:{ type:'Point', coordinates:[w.lng,w.lat] },
      properties:{ id:w.id, color:trusted(w) ? '#16a34a' : '#dc2626', approximate:!trusted(w) },
    })),
  }), [points]);

  const entry = selected && entries.find(e => e.winery.id === selected.wineryId ||
    (selected.wineId && e.wines.some(w => w.id === selected.wineId)));
  const wine = selected?.wineId && unlinked.find(w => w.id === selected.wineId);
  const opened = !!(entry || wine);
  const pick = useCallback(target => {
    setPanel(null);
    setQuery('');
    setExpanded(false);
    setSelected(target);
  }, []);
  const close = useCallback(() => pick(null), [pick]);
  const expand = useCallback(() => setExpanded(true), []);
  const drag = useSheetDrag(sheet, { onDown:close, onUp:expanded ? null : expand, enabled:opened });
  const { map, status, error, retry } = useWineryMap(container, geojson, session, pick);
  const list = status === 'offline' || status === 'failed' || status === 'retrying';
  const emptyCellar = collection && !rows.length;

  useEffect(() => {
    session.selected = selected;
    session.countries = filter;
    if (!selected) session.focus = null;
  }, [session,selected,filter]);

  useEffect(() => {
    if (map) map.setFilter('selected', ['==', ['get', 'id'], entry?.winery.id || '']);
  }, [map,entry?.winery.id]);

  useEffect(() => {
    if (!map || !collection) return;
    const w = entry?.winery;
    const scope = JSON.stringify(filter);
    if (w && hasPoint(w)) {
      const focus = [w.id, w.lat, w.lng].join('/');
      if (session.focus !== focus) {
        const nearby = points.some(({winery:other}) => other.id !== w.id &&
          Math.abs(other.lat - w.lat) < 0.01 && Math.abs(other.lng - w.lng) < 0.01);
        map.easeTo({ center:[w.lng,w.lat], zoom:Math.max(map.getZoom(),nearby ? 15 : 12),
          offset:[0, -Math.min(135, window.innerHeight * 0.16)], duration:session.view ? 300 : 0 });
        session.focus = focus;
      }
    } else if (points.length && (!session.view || session.scope !== scope || (w && session.focus))) {
      session.focus = null;
      fitMap(map, points);
    }
    session.scope = scope;
  }, [collection, entry, filter,map,points,session]);

  useEffect(() => {
    const escape = e => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown',escape);
    return () => window.removeEventListener('keydown',escape);
  }, [close]);

  function openPanel(kind) {
    close();
    setPanel(kind);
  }
  function toggleCountry(country) {
    setFilter(prev => prev.includes(country) ? prev.filter(c => c !== country) : [...prev,country]);
  }
  const search = panel === 'search';
  const filterLabel = filter.length ? filter[0] + (filter.length > 1 ? ' +' + (filter.length-1) : '') : 'Поиск по карте';

  return <main className="fixed inset-0 bg-stone-100 dark:bg-stone-950">
    <div ref={container} className="h-full w-full" />
    <header className="absolute inset-x-0 top-0 z-10 flex min-h-14 items-center justify-between bg-white px-3 pt-[env(safe-area-inset-top)] dark:bg-stone-950">
      <button onClick={() => navigate(-1)} className="flex min-h-11 items-center gap-2 pr-2 text-sm font-semibold">
        <ArrowLeft className="size-4" /> Карта виноделен
      </button>
      {collection && <span className="text-xs text-stone-600 dark:text-stone-400">На карте · {points.length}</span>}
    </header>

    <div className="pointer-events-none absolute inset-x-0 top-[calc(3.5rem+env(safe-area-inset-top))] bottom-0 flex flex-col">
      {!panel && <div className="pointer-events-auto z-10 mx-auto flex w-full max-w-[500px] gap-2 p-3">
        <button onClick={() => openPanel('search')} aria-label="Поиск" className={roundButton + ' min-w-0 flex-1'}>
          <Search className="size-4 shrink-0" /><span className="truncate">{filterLabel}</span>
        </button>
        {!!missing.length && <button className={roundButton + ' shrink-0 text-[13px] font-medium'}
          onClick={() => missing.length === 1 ? pick(missing[0].target) : openPanel('missing')}>Без точки · {missing.length}</button>}
      </div>}

      {list && !panel && <div className="pointer-events-auto mx-auto flex min-h-0 w-full max-w-[500px] flex-1 flex-col rounded-t-2xl bg-white px-4 dark:bg-stone-900">
        <div role="status" className="flex min-h-12 items-center justify-between gap-2 text-sm text-stone-600 dark:text-stone-300">
          {status === 'offline' ? 'Без интернета · сохранённые места' :
            status === 'retrying' ? 'Загружаем карту…' : 'Карта временно недоступна'}
          {status === 'failed' && <button onClick={retry} className="min-h-11 font-medium text-wine-600 dark:text-wine-400">Повторить</button>}
        </div>
        {!emptyCellar && <div className="overflow-y-auto overscroll-contain pb-6">
          <MapDirectory rows={filtered} pick={pick} />
        </div>}
      </div>}

      {panel && <>
        <button aria-label="Закрыть список" className="pointer-events-auto absolute inset-0 bg-black/20" onClick={close} />
        <section className={'pointer-events-auto relative mx-auto mt-2 flex min-h-0 w-[calc(100%-1.5rem)] max-w-[476px] flex-col rounded-2xl px-4 pb-2 ' + surface}>
          <div className="flex min-h-14 items-center gap-2 border-b border-stone-200 dark:border-stone-700">
            {search ? <>
              <Search className="size-4 shrink-0 text-stone-500" />
              <input type="search" autoFocus aria-label="Поиск по карте" placeholder="Вино, винодельня, место"
                className="min-h-11 min-w-0 flex-1 bg-transparent text-base outline-none"
                value={query} onChange={e => setQuery(e.target.value)} />
            </> : <h2 className="flex-1 font-semibold">Винодельни без точки</h2>}
            <button onClick={close} aria-label={search ? 'Закрыть поиск' : 'Закрыть список виноделен'}
              className="-mr-2 grid size-11 shrink-0 place-items-center"><X className="size-5" /></button>
          </div>
          {search && !!countries.length && <div className="flex shrink-0 gap-1.5 overflow-x-auto py-2 text-sm">
            <button className="min-h-10 shrink-0 rounded-full bg-stone-100 px-3 dark:bg-stone-800"
              aria-pressed={filter.length === 0} onClick={() => setFilter([])}>Все</button>
            {countries.map(country => <button key={country} onClick={() => toggleCountry(country)}
              aria-pressed={filter.includes(country)}
              className="min-h-10 shrink-0 rounded-full border border-stone-300 px-3 aria-pressed:border-transparent aria-pressed:bg-wine-600 aria-pressed:text-white dark:border-stone-700 dark:aria-pressed:bg-wine-400 dark:aria-pressed:text-stone-950">
              {country}
            </button>)}
          </div>}
          <div className="min-h-0 overflow-y-auto overscroll-contain">
            <MapDirectory rows={search ? filtered : missing} query={query} pick={pick} />
          </div>
        </section>
      </>}
      {!panel && (emptyCellar || (!list && collection && !points.length)) &&
        <div className="absolute inset-0 grid place-items-center px-8">
          <div className={'max-w-sm rounded-2xl p-4 text-center text-sm ' + surface}>
            <MapPinned className="mx-auto mb-2 size-7 text-wine-600 dark:text-wine-400" />
            {emptyCellar ? 'Добавь вино в погреб или запиши дегустацию. Винодельню найдём автоматически.'
              : 'Пока нет координат. Открой «Без точки», чтобы уточнить место.'}
          </div>
        </div>}
    </div>

    {error && <p className="pointer-events-none absolute top-28 left-2 z-10 max-w-[90%] truncate rounded-lg bg-red-700 px-3 py-1 text-xs text-white">{error}</p>}
    {opened && <section ref={sheet} aria-label="Карточка винодельни"
      className={'absolute inset-x-0 bottom-0 z-20 mx-auto flex max-w-[480px] flex-col rounded-t-[22px] bg-white shadow-[0_-8px_32px_rgba(0,0,0,0.2)] dark:bg-stone-900 ' +
        (expanded ? 'max-h-[90dvh]' : 'max-h-[60dvh]')}
      style={drag > 0 ? { transform:'translateY(' + drag + 'px)' } : undefined}>
      <div className="shrink-0 touch-none pt-2 pb-3"><div className="mx-auto h-1 w-10 rounded-full bg-stone-300 dark:bg-stone-700" /></div>
      <div className="min-h-0 touch-pan-y overflow-y-auto overscroll-contain px-4 pb-[max(1rem,env(safe-area-inset-bottom))]" key={entry?.winery.id || wine.id}>
        {entry ? <WineryCard entry={entry} expand={setExpanded} close={close} /> :
          <UnlinkedWine wine={wine} close={close} producers={[...new Set(entries.map(e => e.winery.name))]} />}
      </div>
    </section>}
  </main>;
}
