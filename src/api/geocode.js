import { searchRows } from './geoSearch.js';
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

export async function searchAddress(query, country, background = false) {
  const q = query.trim().replace(/\s+/g, ' ');
  if (!q) return Promise.resolve([]);
  const params = new URLSearchParams({ q, format: 'jsonv2', limit: '5',
    addressdetails: '1', namedetails: '1', extratags: '1', 'accept-language':'ru,en', email: NOMINATIM_EMAIL });
  const code = countryCode(country);
  if (code) params.set('countrycodes', code);
  const rows = await searchRows(params, background);
  return rows.filter(r => r && String(r.lat ?? '').trim() && String(r.lon ?? '').trim())
    .map(r => ({ ...r, lat: Number(r.lat), lng: Number(r.lon) }))
    .filter(r => hasPoint(r) && (!code || r.address?.country_code === code));
}

const fold = s => transliterate(normalizeName(s)).replace(/\b(winery|vinodelnya|bodegas|domaine|chateau|estate|usadba|ooo)\b/g, '').replace(/\s+/g, '');
const fields = r => [...new Set([r.name, r.namedetails?.name, r.namedetails?.['name:en'],
  r.namedetails?.['name:ru'], r.namedetails?.official_name, ...(r.namedetails?.alt_name?.split?.(';') || [])]
  .filter(n => typeof n === 'string' && n.trim() && n.length <= 160))];
const locality = r => ['village','town','hamlet','city','suburb'].includes(r.type);
export const forbidden = r => ['shop','tourism','office','hotel'].includes(r.category || r.class) ||
  r.extratags?.landuse === 'vineyard' || r.extratags?.tourism === 'hotel' ||
  ['restaurant','hotel','bar','wine','shop','office','retail','vineyard','administrative','country','state','region','county'].includes(r.type);
const site = r => r.type === 'winery' || r.extratags?.craft === 'winery' || r.extratags?.industrial === 'winery';
const comparable = s => fold(s).length >= 3;
const plausible = r => site(r) || ['industrial','works','farmyard','farm','commercial'].includes(r.type);
const matchesName = (w, r) => plausible(r) && comparable(w.name) &&
  fields(r).some(n => fold(n) === fold(w.name));
const normalizeRegion = s => fold(s).replace(/(skayaoblast|skiykrai|oblast|skiikrai|krai|province|region)$/,'');
const regions = new Map([
  ['toskana','toscana'], ['tuscany','toscana'], ['piedmont','piemonte'], ['pemont','piemonte'],
  ['burgundy','bourgogne'], ['burgundiya','bourgogne'], ['bordeaux','bordo'], ['sicily','sicilia'],
  ['sitsiliya','sicilia'], ['rioha','rioja'], ['larioja','rioja'],
]);
export function regionKey(s) {
  const name = normalizeRegion(s);
  return regions.get(name) || name;
}

function sameRegion(w, r) {
  const a = r.address || {};
  const regions = [a.state,a.county,a.city,a.village,a.region,a.province,a.municipality,a.town].filter(Boolean).map(regionKey);
  return String(w.region || '').split(/[,·/]/).some(s => regionKey(s).length >= 3 && regions.includes(regionKey(s)));
}

const reasons = {
  address: 'Адрес совпал, но производство здесь не подтверждено',
  name: 'Название совпало, место производства не подтверждено',
  hint: 'Найден только возможный адрес хозяйства',
  locality: 'Известен только населённый пункт',
  bottling: 'Подтверждён только адрес розлива',
  conflict: 'Адрес производства не совпал с точкой на карте',
};

export function asPoint(r, query, verified = false, precision = null) {
  return { lat: r.lat, lng: r.lng, geoStatus: verified ? 'ok' : 'approximate',
    geoSource: { precision, reason: verified ? 'Совпали винодельня и местность' : reasons[precision],
      locality: r.address?.village || r.address?.town || r.address?.city || r.address?.hamlet ||
        (locality(r) ? r.name : null),
      aliases: site(r) ? fields(r) : [], label: r.display_name || r.name || query, query, verified,
      osmId: r.osm_id, osmType: r.osm_type, wikidata: r.extratags?.wikidata, at: new Date().toISOString() } };
}

const contains = (s, part) => !!normalizeName(part) && (' ' + normalizeName(s) + ' ').includes(' ' + normalizeName(part) + ' ');
function matchesHouse(r, query) {
  const { house_number, road, postcode } = r.address || {};
  const postal = query.match(/\b\d{5,6}\b/g);
  if (postal && postcode && !postal.includes(String(postcode))) return false;
  return contains(query, house_number) && contains(query, road);
}

// Только совпадение объекта, имени и местности даёт зелёный маркер.
export function evaluate(w, rows, query, kind) {
  const country = countryCode(w.country);
  const usable = rows.filter(r => !forbidden(r) && !['highway','waterway','leisure'].includes(r.category || r.class) &&
    (!country || r.address?.country_code === country));
  const named = usable.filter(r => matchesName(w,r));
  const exact = named.filter(r => site(r) && country && sameRegion(w,r));
  // Ответ на адресный запрос может быть ближайшим домом или центром населённого пункта.
  // Совпадение названия само по себе не подтверждает номер дома с этикетки.
  if (kind === 'address') {
    const houses = usable.filter(r => matchesHouse(r, query) &&
      (!site(r) || named.includes(r)) && (!w.region || sameRegion(w, r) || !r.address?.state));
    if (houses.length === 1) {
      const row = houses[0];
      return asPoint(row, query, exact.length === 1 && exact[0] === row, 'address');
    }
    if (houses.length > 1) return null;
  } else if (exact.length === 1) {
    if (kind === 'bottling') return asPoint(exact[0], query, false, 'bottling');
    return asPoint(exact[0], query, true, 'site');
  }
  if (named.length === 1 && (sameRegion(w,named[0]) || (country && !w.region && site(named[0])))) {
    return asPoint(named[0], query, false, 'name');
  }
  if (kind === 'name' || named.length > 1) return null;
  if (kind === 'bottling') return null;
  const addresses = usable.filter(r => r.address?.house_number && r.address?.road);
  if (addresses.length === 1 && kind !== 'address' && sameRegion(w,addresses[0]) &&
      !site(addresses[0]) && matchesHouse(addresses[0], query)) {
    return asPoint(addresses[0], query, false, 'hint');
  }
  if (usable.length === 1 && locality(usable[0]) && sameRegion(w, usable[0]) &&
      fields(usable[0]).some(n => contains(query, n))) {
    return asPoint(usable[0], query, false, 'locality');
  }
  return null;
}

export function pointRank(point) {
  if (point?.geoStatus === 'ok' && point.geoSource?.verified) return 5;
  return ({ address: 4, name: 3, bottling: 2, hint: 2, locality: 1 })[point?.geoSource?.precision] ?? 0;
}

const unique = values => [...new Set(values.filter(Boolean))].sort();
export function searchEvidence(wines) {
  const addresses = unique(wines.map(x => x.productionAddress?.trim()));
  const bottling = unique(wines.filter(x => comparable(x.wineryName) &&
    fold(x.geoLabel?.bottler) === fold(x.wineryName)).map(x => x.bottlingAddress?.trim()));
  const conflict = wines.some(x => x.geoLabel?.producer && x.wineryName &&
    fold(x.geoLabel.producer) !== fold(x.wineryName));
  return { addresses, bottling, conflict };
}

export async function geocodeWinery(w, wines, getHints, background = false) {
  const region = [w.region,w.country].filter(Boolean).join(', ');
  const { addresses, bottling, conflict } = searchEvidence(wines);
  if (conflict || !w.name?.trim()) return null;
  const tried = new Set();
  let best = null;
  let ambiguous = false;
  async function attempt(query, kind) {
    if (typeof query !== 'string' || query.length > 320 || !/\p{L}/u.test(query) ||
        tried.has(query) || normalizeName(query) === normalizeName(region)) return;
    tried.add(query);
    const rows = await searchAddress(query, w.country, background);
    // Если один ответ показал два равноценных хозяйства, более узкий
    // запрос от ИИ не устраняет неоднозначность без адреса с бутылки.
    if (rows.filter(r => !forbidden(r) && site(r) && sameRegion(w,r) && matchesName(w,r)).length > 1) {
      ambiguous = true;
    }
    const result = evaluate(w, rows, query, kind);
    if (!result) return;
    if (addresses.length && kind !== 'address' && result.geoStatus === 'ok') {
      // Поиск по имени иногда даёт карточку хозяйства там, где поиск по адресу дал только дом.
      const match = addresses.length === 1 && evaluate(w, rows, addresses[0], 'address');
      if (match?.geoStatus === 'ok') {
        best = match;
        return;
      }
      result.geoStatus = 'approximate';
      result.geoSource.verified = false;
      result.geoSource.precision = 'name';
      result.geoSource.reason = reasons.conflict;
    }
    if (ambiguous && result.geoStatus === 'ok' && result.geoSource.precision !== 'address') return;
    if (pointRank(result) > pointRank(best)) best = result;
  }
  if (addresses.length === 1) {
    await attempt(addresses[0], 'address');
    if (best?.geoStatus === 'ok') return best;
  }
  await attempt([w.name, region].filter(Boolean).join(', '), 'name');
  if (best?.geoSource.precision === 'address') return best;
  if (ambiguous && !addresses.length) return null;
  if (best?.geoStatus !== 'ok') await attempt([w.name, w.country].filter(Boolean).join(', '), 'name');
  if (ambiguous && !addresses.length) return null;
  if (!best && !addresses.length && bottling.length === 1) await attempt(bottling[0], 'bottling');
  if (best?.geoStatus !== 'ok' && w.locationHint && w.known) await attempt(w.locationHint, 'hint');
  if (best?.geoStatus !== 'ok') {
    const response = await getHints({ name: w.name, region: w.region, country: w.country });
    if (!response.ok && !best && ['network','offline','ai_overloaded'].includes(response.error)) {
      throw new Error('hints unavailable');
    }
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
