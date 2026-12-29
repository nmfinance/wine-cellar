import { useState } from 'react';
import { X } from 'lucide-react';
import { repeatAnswers } from '../ai/profileCore.js';
import { saveRepeatAnswer } from '../data/tastings.js';

export default function RepeatQuestion({ tasting, onDismiss }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  if (!tasting) return null;
  const save = async answer => {
    if (busy) return;
    setBusy(true);
    setError(false);
    try {
      await saveRepeatAnswer(tasting, tasting.wouldRepeat === answer ? null : answer);
    } catch { setError(true); }
    finally { setBusy(false); }
  };
  return <section aria-label="Повторная покупка" className="mx-4 my-3 rounded-xl bg-white px-3 py-3 dark:bg-stone-900">
    <div className="mb-2 flex items-center justify-between gap-2">
      <h2 className="text-sm font-semibold">Взял бы ещё раз?</h2>
      {onDismiss && <button aria-label={tasting.wouldRepeat ? 'Закрыть вопрос' : 'Пропустить вопрос'} onClick={onDismiss} className="-my-2 -mr-2 grid size-10 place-items-center text-stone-500">
        <X className="size-4" />
      </button>}
    </div>
    <div className="grid grid-cols-[1fr_1.6fr_1fr] gap-1.5">
      {Object.entries(repeatAnswers).map(([answer,label]) => <button key={answer} type="button"
        aria-pressed={tasting.wouldRepeat === answer} disabled={busy} onClick={() => save(answer)}
        className="min-h-11 rounded-xl border border-stone-300 px-1 text-[13px] font-medium aria-pressed:border-transparent aria-pressed:bg-wine-600 aria-pressed:text-white dark:border-stone-700 dark:aria-pressed:bg-wine-400 dark:aria-pressed:text-stone-950">
        {label}
      </button>)}
    </div>
    {error && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">Не удалось сохранить ответ. Попробуй ещё раз.</p>}
  </section>;
}
