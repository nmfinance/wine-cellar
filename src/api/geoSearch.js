// Настройка совместимого сервиса вне прекэша PWA. Пустой файл отключает запросы.
let provider;
async function endpoint() {
  if (import.meta.env.VITE_GEOCODER_URL) return import.meta.env.VITE_GEOCODER_URL;
  const response = await fetch(import.meta.env.BASE_URL + 'geocoder.txt',
    { cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('geocoder config');
  const url = new URL((await response.text()).trim());
  if (url.protocol !== 'https:' || url.search || url.hash) throw new Error('geocoder config');
  return url.href;
}

const key = 'pogreb-geo-time';
const cacheName = 'pogreb-geo-v1';
let timing = {};
let queue = Promise.resolve();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function recordTime(update) {
  Object.assign(timing, update);
  try { localStorage.setItem(key, JSON.stringify(timing)); } catch { /* приватный режим */ }
}

async function cached(url) {
  try {
    const cache = await caches.open(cacheName);
    const res = await cache.match(url);
    if (res && Number(res.headers.get('x-expires')) > Date.now()) return await res.json();
  } catch { /* хранилище недоступно */ }
}

async function remember(url, rows) {
  try {
    const cache = await caches.open(cacheName);
    const expires = Date.now() + (rows.length ? 30 : 1) * 86400000;
    await cache.put(url, Response.json(rows, { headers: { 'x-expires': String(expires) } }));
    const keys = await cache.keys();
    for (const old of keys.slice(0, -150)) await cache.delete(old);
  } catch { /* квота не должна мешать сохранению точки */ }
}

async function request(url, background) {
  const hit = await cached(url);
  if (hit) return hit;
  try { timing = JSON.parse(localStorage.getItem(key)) || timing; } catch { /* одна вкладка */ }
  if (timing.blocked > Date.now()) throw new Error('geocoder busy');
  const next = Math.max(timing.next || 0, background ? timing.resume || 0 : 0);
  if (next > Date.now()) await sleep(Math.min(next - Date.now(), 16000));
  if (!navigator.onLine) throw new Error('offline');
  recordTime({ next: Date.now() + 1500, ...(background && { resume: Date.now() + 15500 }) });
  const res = await fetch(url, { signal: AbortSignal.timeout(15000), referrerPolicy: 'strict-origin' });
  if (res.status === 429 || res.status === 503) {
    const retry = res.headers.get('retry-after');
    recordTime({ blocked: Math.max(Date.now() + 60000,
      Number(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry) || 0) });
  }
  if (!res.ok) throw new Error('geocoder ' + res.status);
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error('geocoder response');
  await remember(url, rows);
  return rows;
}

// Одна очередь для адресного поиска и автоматических запросов на устройстве.
export async function searchRows(params, background) {
  provider ??= endpoint().catch(err => { provider = null; throw err; });
  const url = (await provider) + '?' + params;
  const run = () => request(url, background);
  const task = queue.then(() => navigator.locks ? navigator.locks.request('pogreb-geocode', run) : run());
  queue = task.catch(() => {});
  return task;
}
