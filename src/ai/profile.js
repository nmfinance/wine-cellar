import { db } from '../db.js';
import { noteSummary, prepareNotes } from './tasteNotes.js';
import { computeTasteProfileData, formatTasteProfile } from './profileCore.js';

// Порог считается по разным оценённым винам, независимо от числа повторов.
export const DEFAULT_PERSONAL_THRESHOLD = 10;

export async function getPersonalThreshold() {
  const m = await db.meta.get('personalThreshold');
  const v = Number(m?.value);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_PERSONAL_THRESHOLD;
}

export const notesEnabled = async () => (await db.meta.get('tasteNotesEnabled'))?.value !== false;

export function readTasteInputs() {
  return db.transaction('r', db.wines, db.tastings, db.meta, async () => {
    const [threshold,tastings,wines,enabled,noteBudget,feedback] = await Promise.all([
      getPersonalThreshold(), db.tastings.toArray(), db.wines.toArray(), notesEnabled(),
      db.meta.get('tasteNotesWindow'), db.meta.get('tasteFeedback'),
    ]);
    return {threshold,tastings,wines,enabled,noteBudget,feedback:feedback?.value};
  });
}

// Вычисления с Web Crypto идут после транзакции IndexedDB.
// При редактировании старый разбор исчезает сразу, до ответа на новый запрос.
export async function readProfile(inputs) {
  const {threshold,tastings,wines,enabled,noteBudget,feedback} = inputs ?? await readTasteInputs();
  const data = computeTasteProfileData(tastings,wines);
  if (enabled) data.notes = noteSummary(await prepareNotes(tastings),data.styles,feedback);
  return { data, threshold, personal:data.ratedCount >= threshold, enabled, noteBudget };
}

// Метка для сохранённого совета и кэша. В ИИ отправляется только текст сводки.
export async function adviceProfile() {
  const { data, personal } = await readProfile();
  const text = personal ? formatTasteProfile(data) : null;
  const snapshot = [text, data.styles.map(g => [g.style,
    g.examples.map(x => [x.score,x.repeat])]), data.tastingsCount];
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const version = Array.from(digest, n => n.toString(16).padStart(2,'0')).join('');
  return { text, meta:{ personal, version, tastings:data.tastingsCount, wines:data.ratedCount } };
}
