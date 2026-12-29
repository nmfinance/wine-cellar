import { useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { searchAddress, forbidden } from '../api/geocode.js';
import { hasPoint, trusted } from '../data/mapWines.js';

function initialValue(w) {
  const src = w.geoSource;
  if (w.geoSuggestion?.geoSource?.query) return w.geoSuggestion.geoSource.query;
  if (trusted(w) && src?.acceptedAt && !src.acceptedApproximation) return src.label || '';
  if (w.siteAddress) return w.siteAddress;
  const town = src?.locality || (src?.precision === 'locality' && src.label?.split(',')[0]);
  return town ? town + ', ' : '';
}

// Один поиск по явной отправке. Изменение строки отменяет показ запоздалого ответа.
export default function PlaceEditor({ winery: w, onSave, saving }) {
  const proposal = w.geoSuggestion;
  const [value, setValue] = useState(() => initialValue(w));
  const [choices, setChoices] = useState(() => proposal && hasPoint(proposal)
    ? [{ ...proposal, display_name: proposal.geoSource.label }] : []);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const request = useRef(0);

  const submit = async e => {
    e.preventDefault();
    if (!value.trim() || loading || saving) return;
    const token = ++request.current;
    setLoading(true);
    setChoices([]);
    setMessage('');
    try {
      const rows = await searchAddress(value, w.country);
      if (token !== request.current) return;
      const next = rows.filter(r => r.display_name && !forbidden(r) &&
        !['waterway','leisure'].includes(r.category || r.class));
      setChoices(next);
      if (!next.length) setMessage('Адрес не найден. Добавь населённый пункт и улицу.');
    } catch {
      if (token === request.current) setMessage('Поиск недоступен. Проверь соединение и повтори.');
    } finally {
      if (token === request.current) setLoading(false);
    }
  };

  return <form onSubmit={submit} className="mt-4 text-sm">
    <input autoFocus aria-label="Адрес винодельни" placeholder="Город, улица, дом" maxLength={320}
      enterKeyHint="search" autoComplete="off" disabled={saving}
      className="min-h-12 w-full rounded-xl border border-stone-400 bg-transparent px-3 text-base outline-wine-400"
      value={value} onFocus={e => e.target.setSelectionRange(value.length, value.length)}
      onChange={e => {
        request.current++;
        setLoading(false);
        setValue(e.target.value);
        setChoices([]);
        setMessage('');
      }} />
    {!choices.length && <button disabled={loading || saving || !value.trim()}
      className="mt-3 min-h-11 w-full rounded-xl bg-wine-600 font-semibold text-white disabled:opacity-50 dark:bg-wine-400 dark:text-stone-950">
      {loading ? 'Ищем…' : 'Найти адрес'}
    </button>}
    {message && <p role="status" className="my-3">{message}</p>}
    {!!choices.length && <h3 className="my-3 font-semibold">Нажми на адрес, чтобы сохранить</h3>}
    {choices.map((row,i) => <button key={i} type="button" disabled={saving}
      className="flex min-h-12 w-full items-center justify-between gap-2 border-t border-stone-200 py-3 text-left dark:border-stone-700"
      onClick={() => onSave(row)}>
      <span className="min-w-0 wrap-anywhere">{row.display_name}
        {['town','city','village','hamlet'].includes(row.type) &&
          <small className="block text-stone-500 dark:text-stone-400">Только населённый пункт</small>}
      </span>
      <ChevronRight className="size-4 shrink-0" />
    </button>)}
    <a className="mt-3 block text-xs text-stone-600 underline dark:text-stone-400"
      href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© Участники OpenStreetMap</a>
  </form>;
}
