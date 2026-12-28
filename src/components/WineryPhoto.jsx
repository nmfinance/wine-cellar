import { useEffect, useState } from 'react';
import { hasPoint } from '../data/mapWines.js';
import { normalizeName } from '../data/normalize.js';
import { useOnline } from './OfflineBadge.jsx';

const pending = new Map();
const commons = 'https://commons.wikimedia.org';
const wikidata = 'https://www.wikidata.org';
const fetchData = async (host, params) => {
  const url = host + '/w/api.php?' + new URLSearchParams({ format:'json', origin:'*', ...params });
  const result = await fetch(url, { credentials:'omit', signal: AbortSignal.timeout(12000) });
  if (!result.ok) throw new Error('photo lookup');
  return result.json();
};

// Не используем иллюстрации по одному совпадению слов или соседству.
async function findPhoto(w) {
  const id = w.geoSource?.wikidata;
  const linked = /^Q\d+$/.test(id) && w.geoSource.verified;
  const ids = linked ? [id] : (await fetchData(wikidata, {
    action:'wbsearchentities', search:w.name, language:/[а-яё]/i.test(w.name) ? 'ru' : 'en', limit:'5',
  })).search?.filter(x => normalizeName(x.label) === normalizeName(w.name)).map(x => x.id);
  if (!ids?.length) return;
  const { entities } = await fetchData(wikidata, { action:'wbgetentities', ids:ids.join('|'),
    props:'claims|descriptions', languages:'en|ru' });
  const photos = [];
  for (const entity of Object.values(entities)) {
    const claim = key => entity.claims?.[key]?.find(c => c.rank !== 'deprecated')?.mainsnak?.datavalue?.value;
    const pos = claim('P625');
    const name = claim('P18');
    if (!pos || typeof name !== 'string' || !/\.(jpe?g|png|webp)$/i.test(name) ||
      /logo|bottle|label|wine glass|бутыл|этикет/i.test(name)) continue;
    const desc = Object.values(entity.descriptions || {}).map(d => d.value).join(' ');
    if (!linked && !/winery|wine producer|wine estate|vineyard|винодель|винзавод/i.test(desc)) continue;
    const km = 111 * Math.hypot(w.lat - pos.latitude, (w.lng - pos.longitude) * Math.cos(w.lat*Math.PI/180));
    if (km <= 3) photos.push(name);
  }
  if (photos.length !== 1) return;
  const data = await fetchData(commons, {action:'query', titles:'File:' + photos[0],
    prop:'imageinfo', iiprop:'url|extmetadata', iiurlwidth:'800'});
  const info = Object.values(data.query?.pages || {})[0]?.imageinfo?.[0];
  const meta = info?.extmetadata;
  const license = meta?.LicenseShortName?.value;
  if (!/^CC (BY|BY-SA) [1-4]\.0$|^CC0$|^Public domain$/i.test(license || '')) return;
  const licenseUrl = meta.LicenseUrl?.value;
  const artist = meta.Artist?.value?.replace(/<[^>]*>/g, '').trim();
  if (!artist || !info.descriptionurl?.startsWith(commons + '/') ||
      !/^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(info.thumburl || '') ||
      (/^CC BY/i.test(license) && !/^https?:\/\/creativecommons\.org\//.test(licenseUrl))) return;
  const image = await fetch(info.thumburl, { credentials:'omit', signal:AbortSignal.timeout(15000) });
  if (!image.ok) return;
  const blob = await image.blob();
  if (!/^image\/(jpeg|png|webp)$/.test(blob.type) || blob.size > 3000000) return;
  return { artist, license, licenseUrl: /^https?:\/\/creativecommons\.org\//.test(licenseUrl) ? licenseUrl : null,
    source: info.descriptionurl, blob };
}

// Кэш снимков отделён от фотографий бутылок и резервных копий.
async function load(w, key) {
  const cache = await window.caches?.open('winery-photos-v1').catch(() => null);
  const cached = await cache?.match(key);
  if (cached) {
    const meta = JSON.parse(decodeURIComponent(cached.headers.get('x-credit')));
    return { ...meta, blob: await cached.blob() };
  }
  if (!navigator.onLine) return;
  const photo = await findPhoto(w);
  if (photo && cache) {
    const { blob, ...credit } = photo;
    await cache.put(key, new Response(blob, {headers:{'x-credit':encodeURIComponent(JSON.stringify(credit))}})).catch(() => {});
  }
  return photo;
}

export default function WineryPhoto({ winery: w }) {
  const online = useOnline();
  const [photo, setPhoto] = useState(null);
  const key = new URL('./passport/' + encodeURIComponent([w.id,w.lat,w.lng].join('_')), location.href).href;
  useEffect(() => {
    let disposed = false, src;
    setPhoto(null);
    if (!hasPoint(w)) return;
    if (!pending.has(key)) pending.set(key, load(w,key).finally(() => pending.delete(key)));
    pending.get(key).then(result => {
      if (!result || disposed) return;
      src = URL.createObjectURL(result.blob);
      setPhoto({ ...result, src, key });
    }).catch(() => {});
    return () => { disposed = true; if (src) URL.revokeObjectURL(src); };
  }, [key,online]);
  if (!photo || photo.key !== key) return null;
  return <figure className="my-3">
    <img className="w-full rounded-xl" src={photo.src} alt={w.name} onError={() => setPhoto(null)} />
    <figcaption className="mt-1 text-[11px] text-stone-500 dark:text-stone-400">
      <a className="underline" href={photo.source} target="_blank" rel="noreferrer">{photo.artist} · Wikimedia Commons</a>
      {' · '}{photo.licenseUrl ? <a href={photo.licenseUrl} target="_blank" rel="noreferrer">{photo.license}</a> : photo.license}
    </figcaption>
  </figure>;
}
