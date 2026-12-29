import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ChevronRight, Ellipsis, X } from 'lucide-react';
import { hasPoint, trusted } from '../data/mapWines.js';
import { confirmLocation, undoLocation } from '../data/wineries.js';
import { updateWine } from '../data/wines.js';
import { scoreBadgeClasses } from '../theme.js';
import PlaceEditor from './PlaceEditor.jsx';

const outline = 'min-h-11 flex-1 rounded-xl border border-stone-300 px-2 text-sm font-medium disabled:opacity-50 dark:border-stone-600';
const primary = 'flex min-h-11 w-full items-center justify-center rounded-xl bg-wine-600 px-3 text-sm font-semibold text-white dark:bg-wine-400 dark:text-stone-950';
const link = 'flex min-h-11 items-center gap-1 text-sm font-medium text-wine-600 dark:text-wine-400';
const muted = 'mt-0.5 text-xs text-stone-600 dark:text-stone-400';
const format = value => value.toFixed(1).replace('.', ',');

function Heading({ title, subtitle, score, onMore, close }) {
  return <div className="flex items-start gap-1">
    <div className="mr-1 min-w-0 flex-1">
      <h2 className="text-lg leading-tight font-semibold wrap-anywhere">{title}</h2>
      {subtitle && <p className={muted}>{subtitle}</p>}
    </div>
    {score != null && <span className={'rounded-full px-2.5 py-1 text-sm font-semibold ' + scoreBadgeClasses(score)}>{format(score)}</span>}
    {onMore && <button className="-mt-2 grid size-11 shrink-0 place-items-center" aria-label="Действия с точкой" onClick={onMore}>
      <Ellipsis className="size-5" /></button>}
    <button className="-mt-2 -mr-2 grid size-11 shrink-0 place-items-center" aria-label="Закрыть карточку" onClick={close}>
      <X className="size-5" /></button>
  </div>;
}

function wineTitle(w) {
  return [w.name, w.nvFlag ? 'NV' : w.year].filter(Boolean).join(' ');
}

function WineLine({ wine }) {
  const subtitle = wine.status === 'cellar' ? 'В погребе × ' + wine.quantity :
    wine.historyReason === 'drunk' ? 'Выпито' : 'Из истории дегустаций';
  return <Link className="flex min-h-14 items-center gap-2 border-t border-stone-200 py-2 dark:border-stone-700"
    to={'/wine/' + wine.id} state={{ fromMap: true }}>
    <div className="min-w-0 flex-1">
      <p className="text-sm font-medium wrap-anywhere">{wineTitle(wine)}</p>
      <p className={muted}>{subtitle}</p>
    </div>
    {wine.score != null && <span className="text-sm font-semibold">{format(wine.score)}</span>}
    <ChevronRight className="size-4 text-stone-400" />
  </Link>;
}

export default function WineryCard({ entry, close, expand }) {
  const { winery: w, wines, avg } = entry;
  const [page, setPage] = useState('card');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const good = trusted(w);
  const source = w.geoSource;
  const address = source?.label || w.geoAudit?.label || w.siteAddress;
  const decision = source?.acceptedAt && (source.acceptedApproximation ? 'Оставлено тобой' : 'Адрес выбран тобой');
  const place = [source?.locality, w.region, w.country].filter((v,i,a) => v && a.indexOf(v) === i).join(' · ');
  function show(next) {
    setPage(next);
    expand(next === 'address');
    setError('');
    setNotice('');
  }
  async function change(row, undo = false) {
    if (busy) return;
    setBusy(true);
    try {
      if (undo) await undoLocation(w);
      else await confirmLocation(w, row);
      show('card');
      setNotice(undo ? 'Изменение отменено' : 'Место сохранено');
    } catch { setError('Не удалось изменить место. Открой карточку заново.'); }
    finally { setBusy(false); }
  }
  const undo = <button disabled={busy} className={link} onClick={() => change(null, true)}>Отменить изменение</button>;
  const edit = () => show('address');

  return <>
    {page === 'card' ? <>
      <Heading title={w.name} subtitle={[place, decision].filter(Boolean).join(' · ')} score={avg}
        onMore={good ? () => show('actions') : null} close={close} />
      {!good && <div className="mt-4">
        <p className="mb-2 text-sm text-red-800 dark:text-red-200">
          {hasPoint(w) ? 'Примерное место' : 'Пока нет координат'}
          {' · '}{w.needsGeocode ? 'Повторим поиск при подключении' :
            w.geoReason || source?.reason || (hasPoint(w) ? 'Место производства не подтверждено' : 'Хозяйство сохранено')}
        </p>
        <div className="flex flex-wrap gap-2">
          <button className={outline} disabled={busy} onClick={edit}>Ввести адрес</button>
          {hasPoint(w) && <button className={outline} disabled={busy} onClick={() => change(null)}>Оставить здесь</button>}
        </div>
      </div>}
      {notice && <div role="status" className="flex flex-wrap items-center justify-between gap-x-2 pt-1 text-xs">
        {notice}{w.geoUndo && undo}
      </div>}
      <Link to={'/winery/' + w.id} state={{ fromMap:true }} className={primary + ' mt-3'}>Паспорт проекта</Link>
      <h3 className="mt-4 mb-2 text-sm font-semibold">Твои вина отсюда · {wines.length}</h3>
      {wines.map(wine => <WineLine key={wine.id} wine={wine} />)}
    </> : <>
      <Heading title={page === 'address' ? 'Адрес винодельни' : w.name}
        subtitle={page === 'address' ? [w.name, w.country].filter(Boolean).join(' · ') : 'Место на карте'} close={close} />
      {page === 'address'
        ? <PlaceEditor winery={w} onSave={change} saving={busy} />
        : <div className="mt-4 space-y-3">
          {decision && <p className={muted}>{decision}</p>}
          <p className="text-sm">{address || place || 'Точка на карте'}</p>
          <button disabled={busy} className={outline + ' w-full'} onClick={edit}>Изменить адрес</button>
          {w.geoUndo && undo}
        </div>}
      <button className={link + ' mt-2'} disabled={busy} onClick={() => show('card')}><ArrowLeft className="size-4" /> К карточке</button>
    </>}
    {error && <p role="alert" className="py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
  </>;
}

// Пока производителя нет, сохраняем только введённое имя. Привязка и проверка
// адреса проходят тем же путём, что и при обычном редактировании вина.
export function UnlinkedWine({ wine, producers, close }) {
  const [name, setName] = useState(wine.wineryName || wine.geoLabel?.producer || '');
  const [address, setAddress] = useState(wine.productionAddress || '');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const ambiguous = wine.geoAmbiguous;
  const submit = async e => {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    try {
      await updateWine(wine.id, { wineryName: name.trim(), ...(ambiguous && { productionAddress: address.trim() }) });
      setMessage('Пока нет однозначного совпадения. Проверь название и адрес.');
    } catch { setMessage('Не удалось сохранить. Открой карточку заново.'); }
    finally { setBusy(false); }
  };
  return <>
    <Heading title={wineTitle(wine)} subtitle={[wine.region, wine.country].filter(Boolean).join(' · ')} close={close} />
    {wine.pendingBackLabel || wine.sitePending ? <p className="my-4 text-sm">Уточняем адрес по данным вина.</p> :
      <form className="my-4 space-y-3" onSubmit={submit}>
        <label className="block text-sm">Винодельня
          <input required list="map-producers" className={outline + ' mt-1 w-full text-base'} value={name}
            onChange={e => setName(e.target.value)} placeholder="Название производителя" />
          <datalist id="map-producers">{producers.map(n => <option key={n} value={n} />)}</datalist>
        </label>
        {ambiguous && <label className="block text-sm">Несколько площадок. Укажи адрес производства.
          <input required className={outline + ' mt-1 w-full text-base'} value={address} maxLength={240}
            onChange={e => setAddress(e.target.value)} placeholder="Посёлок, улица, дом" />
        </label>}
        <button disabled={busy || !name.trim()} className={primary}>Сохранить</button>
        {message && <p role="status" className="text-sm">{message}</p>}
      </form>}
    <Link to={'/wine/' + wine.id} state={{ fromMap:true }} className={link}>Открыть вино</Link>
  </>;
}
