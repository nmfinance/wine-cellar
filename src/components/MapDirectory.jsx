import { ChevronRight } from 'lucide-react';
import { hasPoint, trusted } from '../data/mapWines.js';
import { aliases } from '../data/winerySites.js';
import { matchesQuery } from '../data/normalize.js';

export function directoryRows(entries, unlinked) {
  const rows = entries.map(({ winery: w, wines }) => ({
    target: { wineryId:w.id }, title:w.name, country:w.country, placed:hasPoint(w), good:trusted(w),
    place: [w.siteAddress || w.geoSource?.locality, w.region, w.country].filter(Boolean).join(' · '),
    extra: [...aliases(w), w.geoSource?.label, w.geoAudit?.label], wines,
  }));
  for (const wine of unlinked) {
    rows.push({
      target: { wineId:wine.id }, title:wine.name, country:wine.country, placed:false,
      place: [wine.wineryName, wine.region, wine.country].filter(Boolean).join(' · '),
      note: wine.geoAmbiguous ? 'Несколько площадок' :
        wine.pendingBackLabel || wine.sitePending ? 'Уточняем адрес' : 'Укажи винодельню',
      extra: [wine.geoLabel?.producer], wines:[wine],
    });
  }
  return rows.sort((a,b) => a.title.localeCompare(b.title,'ru'));
}

export default function MapDirectory({ rows, query = '', pick }) {
  const q = query.trim();
  const found = [];
  for (const row of rows) {
    const matches = q ? row.wines.filter(w => matchesQuery(
      [w.name,w.year,w.wineryName,w.region,w.country,w.appellation,w.geoLabel?.brand], q)) : [];
    if (q && !matches.length && !matchesQuery([row.title,row.place,...row.extra], q)) continue;
    const wines = row.target.wineryId ? (matches.length ? matches : row.wines.slice(0,1)) : [];
    const detail = row.note || [row.place, !row.placed && 'Без точки'].filter(Boolean).join(' · ');
    found.push(<button key={row.target.wineryId || 'wine-' + row.target.wineId} onClick={() => pick(row.target)}
      className="flex min-h-14 w-full items-center gap-3 border-b border-stone-200 py-3 text-left last:border-none dark:border-stone-800">
      <span aria-hidden className={'ml-1 size-3 shrink-0 rounded-full ' +
        (!row.placed ? 'border border-dashed border-stone-500' : row.good ? 'bg-green-600' : 'bg-red-500 ring-1 ring-red-400 ring-offset-2 dark:ring-offset-stone-900')} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium wrap-anywhere">{row.title}</span>
        {wines.map(w => <span key={w.id} className="block truncate text-[13px]">{w.name}</span>)}
        {detail && <span className="block truncate text-xs text-stone-600 dark:text-stone-400">{detail}</span>}
      </span>
      <ChevronRight className="size-4 shrink-0 text-stone-400" />
    </button>);
  }
  return found.length ? found : <p className="py-5 text-center text-sm text-stone-500 dark:text-stone-400">Совпадений нет</p>;
}
