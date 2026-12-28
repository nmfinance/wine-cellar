import { NOMINATIM_EMAIL } from './config.js';
import { normalizeName, transliterate } from '../data/normalize.js';
import { hasPoint } from '../data/mapWines.js';

const codes = 'ru it fr es pt de at us cl ar ge am hu gr au nz za id ch ca il uy br hr si md ro bg ad mx cn jp gb tr lv cy cz sk az rs ua lb ma mk lu in pe'.split(' ');
const names = new Map([['юар','za'],['южная африка','za'],['сша','us'],['российская федерация','ru']]);
for (const lang of ['ru', 'en']) {
  const regions = new Intl.DisplayNames([lang], { type: 'region' });
  for (const code of codes) names.set(regions.of(code.toUpperCase()).toLowerCase(), code);
}
export function countryCode(value) {
  const name = String(value || '').trim().toLowerCase();
  return names.get(name) || (codes.includes(name) ? name : '');
}

const cache = new Map();
let queue = Promise.resolve();
let next = 0;
const searchUrl = import.meta.env.VITE_GEOCODER_URL || 'https://nominatim.openstreetmap.org/search';

export function searchAddress(query, country) {
  const q = query.trim().replace(/\s+/g, ' ');
  if (!q) return Promise.resolve([]);
  const params = new URLSearchParams({ q, format: 'jsonv2', limit: '5',
    addressdetails: '1', namedetails: '1', extratags: '1', 'accept-language':'ru,en', email: NOMINATIM_EMAIL });
  const code = countryCode(country);
  if (code) params.set('countrycodes', code);
  const url = searchUrl + '?' + params;
  if (cache.has(url)) return cache.get(url);
  const task = queue.then(async () => {
    const wait = next - Date.now();
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    next = Date.now() + 1500;
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (res.status === 429) next = Date.now() + 60000;
    if (!res.ok) throw new Error('geocoder ' + res.status);
    const rows = await res.json();
    if (!Array.isArray(rows)) throw new Error('geocoder response');
    return rows.filter(r => r && String(r.lat ?? '').trim() && String(r.lon ?? '').trim())
      .map(r => ({ ...r, lat: Number(r.lat), lng: Number(r.lon) }))
      .filter(r => hasPoint(r) && (!code || r.address?.country_code === code));
  });
  queue = task.catch(() => cache.delete(url));
  if (cache.size >= 100) cache.delete(cache.keys().next().value);
  cache.set(url, task);
  return task;
}

const fold = s => transliterate(normalizeName(s)).replace(/\b(winery|vinodelnya|bodegas|domaine|chateau|estate|usadba|ooo)\b/g, '').replace(/\s+/g, '');
const fields = r => [r.name, r.namedetails?.name, r.namedetails?.['name:en'], r.namedetails?.['name:ru'], r.namedetails?.alt_name].filter(Boolean);
const locality = r => ['village','town','hamlet','city','suburb'].includes(r.type);
const forbidden = r => ['shop','tourism','office'].includes(r.category) ||
  ['restaurant','hotel','bar','vineyard','administrative','country','state','region','county'].includes(r.type);
const site = r => r.type === 'winery' || r.extratags?.craft === 'winery' || r.extratags?.industrial === 'winery';
const comparable = s => fold(s).length >= 3;
const normalizeRegion = s => fold(s).replace(/(skayaoblast|skiykrai|oblast|skiikrai|krai|province|region)$/,'');
function sameRegion(w, r) {
  const a = r.address || {};
  const regions = [a.state,a.county,a.city,a.village,a.region,a.province,a.municipality,a.town].filter(Boolean).map(normalizeRegion);
  return String(w.region || '').split(/[,·/]/).some(s => normalizeRegion(s).length >= 3 && regions.includes(normalizeRegion(s)));
}

export function asPoint(r, query, verified = false) {
  return { lat: r.lat, lng: r.lng, geoStatus: verified ? 'ok' : 'approximate',
    geoSource: { label: r.display_name || r.name || query, query, verified,
      osmId: r.osm_id, osmType: r.osm_type, wikidata: r.extratags?.wikidata, at: new Date().toISOString() } };
}

// Только совпадение объекта, имени и местности даёт зелёный маркер.
export function evaluate(w, rows, query, kind) {
  const country = countryCode(w.country);
  const usable = rows.filter(r => !forbidden(r) && (!country || r.address?.country_code === country));
  const named = usable.filter(r => !locality(r) && comparable(w.name) &&
    fields(r).some(n => fold(n) === fold(w.name)));
  const exact = named.filter(r => site(r) && country && sameRegion(w,r));
  if (exact.length === 1) return asPoint(exact[0], query, true);
  if (named.length === 1 && (!w.region || sameRegion(w,named[0]) || kind === 'address')) return asPoint(named[0], query);
  if (kind === 'name' || named.length > 1) return null;
  const addresses = usable.filter(r => r.address?.house_number && r.address?.road);
  if (addresses.length === 1 && (kind === 'address' || sameRegion(w,addresses[0]))) return asPoint(addresses[0], query);
  if (usable.length === 1 && locality(usable[0]) && sameRegion(w, usable[0])) return asPoint(usable[0], query);
  return null;
}

export async function geocodeWinery(w, wines, getHints) {
  const region = [w.region,w.country].filter(Boolean).join(', ');
  const tried = new Set();
  let best = null;
  async function attempt(query, kind) {
    if (!query || tried.has(query) || normalizeName(query) === normalizeName(region)) return;
    tried.add(query);
    const result = evaluate(w, await searchAddress(query, w.country), query, kind);
    if (result && (!best || result.geoStatus === 'ok')) best = result;
  }
  await attempt([w.name, region].filter(Boolean).join(', '), 'name');
  if (best?.geoStatus !== 'ok') await attempt([w.name, w.country].filter(Boolean).join(', '), 'name');
  const addresses = [...new Set(wines.map(x => x.productionAddress).filter(Boolean))];
  if (best?.geoStatus !== 'ok' && addresses.length === 1) await attempt(addresses[0], 'address');
  if (best?.geoStatus !== 'ok' && w.locationHint && w.known) await attempt(w.locationHint, 'hint');
  if (best?.geoStatus !== 'ok') {
    const response = await getHints(w, wines.map(x => x.name));
    if (!response.ok && !best) throw new Error('hints unavailable');
    const data = response.data;
    if (data?.known === true && Array.isArray(data.candidates)) {
      for (const q of data.candidates.filter(x => typeof x === 'string' && x.trim()).slice(0, 2)) {
        await attempt(q.trim(), 'hint');
        if (best?.geoStatus === 'ok') break;
      }
    }
  }
  return best;
}
