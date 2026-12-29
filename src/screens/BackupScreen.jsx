import { useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, CloudUpload, RefreshCw } from 'lucide-react';
import { db } from '../db.js';
import { release } from '../version.js';
import { authorize, diskMessage, getToken, logout } from '../api/yadisk.js';
import { listBackups, RestoreError, restoreBackup, runBackup } from '../data/backup.js';
import { useOnline } from '../components/OfflineBadge.jsx';
import { pluralize } from '../utils/plural.js';
import Toast from '../components/Toast.jsx';
import { applyGeoPatch, auditKey, olderPatches, geoError, getGeoFailure, subscribeGeoFailure, syncGeoPatch, undoGeoPatch } from '../data/geoPatch.js';

const formatSnapshot = (name) => name.replace(/\.\d{3}$/, '').split('T').map((part, i) => i ? part.replaceAll('-', ':') : part).join(' · ');

const fmtDateTime = (iso) => {
  if (!iso) return null;
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  return today
    ? `сегодня ${time}`
    : `${d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })} ${time}`;
};

export default function BackupScreen() {
  const navigate = useNavigate();
  const [toast, setToast] = useState(null);
  const [busy, setBusy] = useState(null); // {phase, done, total} | null
  const [expired, setExpired] = useState(false);
  const [restoreError, setRestoreError] = useState('');
  const online = useOnline();
  const [restoreList, setRestoreList] = useState(null); // null | [{name, modified}]
  const [, setTokenBump] = useState(0); // перерисовка после logout

  const status = useLiveQuery(async () => (await db.meta.get('backupStatus'))?.value ?? null);
  const audit = useLiveQuery(async () => (await db.meta.get(auditKey))?.value);
  const legacy = useLiveQuery(async () => {
    const records = await db.meta.bulkGet(olderPatches.map(p => p.key));
    return olderPatches.find((_, i) => records[i]?.value && !records[i].value.undone);
  });
  const syncFailure = useSyncExternalStore(subscribeGeoFailure, getGeoFailure);
  const [manualMessage, setGeoMessage] = useState('');
  const geoMessage = busy?.phase === 'geo' ? '' : manualMessage || (!audit && syncFailure);
  const manageGeo = async (file = null, undoLegacy = false) => {
    if (busy || ((audit || undoLegacy) && !window.confirm('Вернуть прежние координаты? Ручные правки сохранятся.'))) return;
    setBusy({ phase: 'geo' });
    setGeoMessage('');
    try {
      if (undoLegacy) await undoGeoPatch(legacy.key);
      else if (audit) await undoGeoPatch();
      else {
        if (file && file.size > 65536) throw new Error('invalid-geo-file');
        const result = file ? await applyGeoPatch(await file.arrayBuffer()) : await syncGeoPatch();
        if (!result || result.moved + result.pending + result.relabeled === 0) setGeoMessage('Нет совпадающих записей');
      }
    } catch (err) {
      if (err.status === 401) setExpired(true);
      setGeoMessage(geoError(err));
    } finally { setBusy(null); }
  };
  const photoErrors = useLiveQuery(async () => {
    if (status?.status !== 'partial' || !status.failures) return [];
    return Promise.all(status.failures.map(async ({ id, reason }) => {
      const photo = await db.photos.get(id);
      const wine = photo?.wineId && await db.wines.get(photo.wineId);
      const name = wine?.name || (photo?.scanId ? 'Винная карта' : 'Фото');
      const kind = { label: 'этикетка', back_label: 'контрэтикетка', glass: 'бокал' }[photo?.kind];
      return { id, label: [name, kind, reason].filter(Boolean).join(' · ') };
    }));
  }, [status]);
  const token = getToken();

  const progressText = (p) =>
    p?.phase === 'listing' ? 'сверяю папку фото…' :
    p?.phase === 'photos' && p.total > 0 ? `фото ${p.done}/${p.total}` : 'база…';

  const backupNow = async () => {
    if (busy) return;
    setBusy({ phase: 'db' });
    setExpired(false);
    try {
      const res = await runBackup(token, setBusy);
      if (res.status === 'empty') {
        setToast('В погребе пока нечего сохранять');
        return;
      }
      setToast(
        res.status === 'partial'
          ? 'Данные сохранены без части фото'
          : 'Бэкап готов'
      );
    } catch (err) {
      if (err.status === 401) setExpired(true);
      else setToast(diskMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const openRestore = async () => {
    if (busy) return;
    setRestoreError('');
    setBusy({ phase: 'db' });
    try {
      setRestoreList(await listBackups(token));
    } catch (err) {
      if (err.status === 401) setExpired(true);
      else setToast('Не удалось получить список копий');
    } finally {
      setBusy(null);
    }
  };

  const doRestore = async (name) => {
    if (busy || !online) return;
    const dateText = formatSnapshot(name);
    setRestoreError('');
    setRestoreList(null);
    setBusy({ phase: 'db' });
    try {
      const res = await restoreBackup(token, name, setBusy, (current, wines, tastings, photos) =>
        window.confirm(
          `Копия от ${dateText} проверена. Вин в копии — ${wines}, дегустаций — ${tastings}, фото — ${photos}. Сейчас вин на устройстве — ${current}. Заменить все текущие данные?`
        )
      );
      if (res.cancelled) return setBusy(null);
      setToast('Восстановлено');
      setTimeout(() => window.location.reload(), 800);
    } catch (err) {
      if (err.status === 401) setExpired(true);
      setRestoreError(err instanceof RestoreError ? err.message : 'Не удалось восстановить копию.');
      setBusy(null);
    }
  };

  const disconnect = () => {
    if (!window.confirm('Отключить Яндекс.Диск? Данные на Диске останутся.')) return;
    logout();
    setTokenBump((v) => v + 1);
  };

  return (
    <div className="px-4 py-5">
      <button
        onClick={() => navigate(-1)}
        className="mb-4 flex items-center gap-1 text-sm font-medium text-wine-600 dark:text-wine-400"
      >
        <ArrowLeft className="size-4" /> Назад
      </button>
      <h1 className="text-xl font-semibold">Бэкап</h1>
      <p className="text-xs text-stone-500">Версия {release}</p>
      {!online && <p className="mt-3 text-sm">Для работы с Яндекс.Диском нужен интернет.</p>}
      {restoreError && (
        <p role="alert" className="mt-3 text-sm text-amber-800 dark:text-amber-200">
          {restoreError} Данные на устройстве не изменились.
        </p>
      )}

      {expired && (
        <p className="mt-3 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200">
          Подключение к Диску истекло — подключи заново
        </p>
      )}

      {!token || expired ? (
        <div className="mt-4 rounded-xl bg-white p-4 dark:bg-stone-900">
          <p className="text-sm text-stone-600 dark:text-stone-300">
            Бэкап сохраняет все вина, дегустации и фото в папку приложения на твоём
            Яндекс.Диске. Данные не покидают твой Диск и обновляются автоматически раз в день.
          </p>
          <button
            onClick={authorize}
            disabled={!online}
            className="mt-3 w-full rounded-lg bg-wine-600 py-2.5 text-sm font-medium text-white dark:bg-wine-400 dark:text-stone-950"
          >
            Подключить Яндекс.Диск
          </button>
        </div>
      ) : (
        <>
          <div className="mt-4 rounded-xl bg-white p-4 dark:bg-stone-900">
            {status?.status === 'error' ? (
              <p className="text-sm">Неудачная попытка: {fmtDateTime(status.errorAt)}</p>
            ) : status?.at ? (
              <p className="text-sm">
                {status.status === 'partial' ? 'Последняя попытка' : 'Последний бэкап'}: {fmtDateTime(status.at)}
                {status.counts && (
                  <span className="text-stone-500 dark:text-stone-400">
                    {' · '}
                    {status.counts.wines} {pluralize(status.counts.wines, 'вино', 'вина', 'вин')},{' '}
                    {status.counts.tastings}{' '}
                    {pluralize(status.counts.tastings, 'дегустация', 'дегустации', 'дегустаций')},{' '}
                    {status.counts.photos} фото
                  </span>
                )}
              </p>
            ) : (
              <p className="text-sm text-stone-500 dark:text-stone-400">Бэкапов ещё не было</p>
            )}
            {status?.status === 'partial' && (
              <div role="status" className="mt-2 text-[13px] text-amber-700 dark:text-amber-400">
                {status.failures
                  ? 'Данные сохранены на Диске в collection-partial.json. Полная копия не создана.'
                  : 'Предыдущая копия не создана. Повтори попытку после обновления.'}
                {' '}Не загружено фото — {status.failedPhotos}.
                {photoErrors?.length > 0 && (
                  <ul className="mt-1 max-h-36 list-disc overflow-auto pl-4">
                    {photoErrors.map(item => <li key={item.id}>{item.label}</li>)}
                  </ul>
                )}
              </div>
            )}
            {status?.status === 'error' && (
              <p className="mt-1 text-[13px] text-amber-600 dark:text-amber-400">
                {status.error === 'Failed to fetch' ? 'Не удалось связаться с Диском.' : status.error}
                {' '}Создание полной копии не подтверждено.
              </p>
            )}

            <button
              onClick={backupNow}
              disabled={!!busy || !online}
              className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-wine-600 py-2.5 text-sm font-medium text-white disabled:opacity-60 dark:bg-wine-400 dark:text-stone-950"
            >
              {busy && busy.phase !== 'geo' ? (
                <>
                  <RefreshCw className="size-4 animate-spin" /> {progressText(busy)}
                </>
              ) : (
                <>
                  <CloudUpload className="size-4" /> Сделать бэкап сейчас
                </>
              )}
            </button>
            <button
              onClick={openRestore}
              disabled={!!busy || !online}
              className="mt-2 w-full rounded-lg border border-stone-300 py-2.5 text-sm font-medium text-stone-700 disabled:opacity-60 dark:border-stone-600 dark:text-stone-300"
            >
              Восстановить из копии
            </button>
            <button
              onClick={disconnect}
              disabled={!!busy}
              className="mt-2 w-full py-2 text-[13px] text-stone-400 dark:text-stone-500"
            >
              Отключить
            </button>
          </div>

          {restoreList && (
            <div className="mt-3 rounded-xl bg-white p-3 dark:bg-stone-900">
              <p className="mb-2 text-sm font-medium">Копии на Диске</p>
              {restoreList.length === 0 && (
                <p className="text-sm text-stone-400">Копий пока нет</p>
              )}
              {restoreList.map((b) => (
                <button
                  key={b.name}
                  disabled={!!busy || !online}
                  onClick={() => doRestore(b.name)}
                  className="block w-full border-t border-stone-100 py-2.5 text-left text-sm first:border-0 dark:border-stone-800"
                >
                  {formatSnapshot(b.name)}
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {(audit || legacy || token) && (
        <details className="mt-4 rounded-xl bg-white p-4 text-sm dark:bg-stone-900">
          <summary className="cursor-pointer font-semibold">История исправлений · P23.4</summary>
          <a className="block text-xs underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© Участники OpenStreetMap</a>
          {audit?.undone ? <p>Отмена выполнена. Восстановлено точек — {audit.restored}.</p> : (
            <>
              {audit && <p className="mt-1">Обновлено точек — {audit.moved}. Уточнена точность — {audit.relabeled}.
                {' '}Скрыто до проверки — {audit.pending}. Пропущено — {audit.skipped}.</p>}
              {geoMessage && <p role="status" className="mt-2 text-amber-700 dark:text-amber-400">{geoMessage}</p>}
              <button onClick={() => manageGeo()} disabled={!!busy || (!audit && !online)}
                className="mt-2 py-2 font-medium text-wine-600 disabled:opacity-50 dark:text-wine-400">
                {busy?.phase === 'geo' ? 'Обработка…' : audit ? 'Отменить исправления точек' : 'Проверить поправки на Диске'}
              </button>
              {!audit && (geoMessage || !online) && (
                <label className="block py-2 underline">
                  Выбрать winery-geo-p234.json на устройстве
                  <input type="file" className="sr-only" disabled={!!busy} accept=".json,application/json"
                    onChange={event => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      if (file) manageGeo(file);
                    }} />
                </label>
              )}
            </>
          )}
          {legacy && (!audit || audit.undone) && (
              <button onClick={() => manageGeo(null, true)} disabled={!!busy}
                className="block py-2 text-wine-600 dark:text-wine-400">Отменить исправления {legacy.version}</button>
          )}
        </details>
      )}
      <Toast message={toast} onDone={() => setToast(null)} />
    </div>
  );
}
