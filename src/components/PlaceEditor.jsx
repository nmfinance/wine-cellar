import { useState } from 'react';
import { searchAddress, forbidden } from '../api/geocode.js';
import { confirmLocation, undoLocation } from '../data/wineries.js';
import { hasPoint, trusted } from '../data/mapWines.js';

export default function PlaceEditor({ winery: w, onSaved, onLater, onExpand }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [choices, setChoices] = useState([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const good = trusted(w);
  const label = w.geoSource?.label || w.geoAudit?.label;
  const btn = 'min-h-11 rounded-xl border border-stone-300 px-3 py-2 text-sm disabled:opacity-50 dark:border-stone-700';
  const save = async row => {
    setBusy(true);
    try {
      await confirmLocation(w, row);
      setEditing(false);
      setMessage('');
      onSaved?.(row || w);
    } catch { setMessage('Не удалось сохранить место. Открой карточку заново.'); }
    finally { setBusy(false); }
  };
  const startEditing = () => {
    const proposal = w.geoSuggestion;
    if (proposal && hasPoint(proposal)) {
      setValue(proposal.geoSource.query);
      setChoices([{ ...proposal, display_name: proposal.geoSource.label }]);
      setMessage('На контрэтикетке есть адрес. Нажми на него, если место верное.');
    }
    setEditing(true);
    onExpand?.();
  };
  const submit = async e => {
    e.preventDefault();
    if (!value.trim() || busy) return;
    setBusy(true);
    setChoices([]);
    setMessage('');
    try {
      const rows = await searchAddress(value, w.country);
      const next = rows.filter(r => r.display_name && !forbidden(r));
      setChoices(next);
      setMessage(next.length ? 'Подтверди место, нажав на адрес' : 'Адрес не найден. Добавь населённый пункт и улицу.');
    } catch { setMessage('Поиск недоступен. Проверь соединение и повтори.'); }
    finally { setBusy(false); }
  };
  return <div className="my-2 text-sm">
    {!editing ? <>
      {good && label && <p className="text-xs text-stone-500 dark:text-stone-400">{label}</p>}
      {!good && <p className="mb-2 text-red-700 dark:text-red-300">
        {hasPoint(w) ? 'Приблизительное место' : w.needsGeocode ? 'Повторим поиск при подключении' : 'Адрес не подтверждён'}
        {label && ' · ' + label}
        {(w.geoReason || w.geoSource?.reason) && <span className="block text-xs">{w.geoReason || w.geoSource?.reason}</span>}
      </p>}
      <div className="flex flex-wrap items-center gap-2">
        <button className={good ? 'py-1 text-xs text-stone-500 underline dark:text-stone-400' : btn}
          disabled={busy} onClick={startEditing}>
          {good ? 'Изменить адрес' : 'Ввести адрес'}
        </button>
        {!good && hasPoint(w) && <button className={btn} disabled={busy} onClick={() => save(null)}>Оставить здесь</button>}
        {!good && <button disabled={busy} className="px-2 py-2" onClick={onLater}>Позже</button>}
        {w.geoUndo && <button className="py-2 text-xs underline" disabled={busy}
          onClick={async () => {
            setBusy(true);
            try { await undoLocation(w); setMessage('Вернули прежнее место'); }
            catch { setMessage('Точка уже изменилась. Открой карточку заново.'); }
            finally { setBusy(false); }
          }}>Отменить изменение точки</button>}
      </div>
    </> : <form onSubmit={submit}>
      <input autoFocus aria-label="Адрес винодельни" placeholder="Город, улица, дом" maxLength={240}
        className="w-full rounded-xl border border-stone-400 bg-transparent p-3 text-base"
        value={value} disabled={busy} onChange={e => { setValue(e.target.value); setChoices([]); setMessage(''); }} />
      <div className="mt-2 flex gap-2">
        <button disabled={busy || !value.trim()} className={btn}>{busy ? 'Подожди…' : 'Найти адрес'}</button>
        <button type="button" disabled={busy} onClick={() => { setEditing(false); setChoices([]); setMessage(''); }}>Отмена</button>
      </div>
      <a className="text-xs underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© Участники OpenStreetMap</a>
    </form>}
    {message && <p role="status" className="my-2">{message}</p>}
    {editing && choices.map((row,i) => <button key={i} disabled={busy}
      className={btn + ' mb-2 w-full text-left'} onClick={() => save(row)}>{row.display_name}</button>)}
  </div>;
}
