import { YA_CLIENT_ID } from './config.js';

// Яндекс.Диск REST API, папка приложения (app:/). Токен — implicit flow,
// живёт только в localStorage этого устройства и уходит только в API Яндекса.
const KEY = 'ya_token';
const API = 'https://cloud-api.yandex.net/v1/disk';

export function getToken() {
  try {
    const { token, expiresAt } = JSON.parse(localStorage.getItem(KEY));
    return token && expiresAt > Date.now() ? token : null;
  } catch {
    return null;
  }
}

export function authorize() {
  window.location.href = `https://oauth.yandex.ru/authorize?response_type=token&client_id=${YA_CLIENT_ID}`;
}

export function logout() {
  localStorage.removeItem(KEY);
}

class DiskError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function request(url, options, stage) {
  try {
    return await fetch(url, options);
  } catch (err) {
    const failure = new TypeError(stage);
    failure.stage = stage;
    failure.name = err.name;
    throw failure;
  }
}

export function diskMessage(err) {
  if (err.status === 401) return 'Подключи Яндекс.Диск заново (401).';
  if (err.status) return `Ошибка Диска (${err.status})`;
  if (err.stage) {
    const reason = ['TimeoutError', 'AbortError'].includes(err.name) ? 'Истекло время ожидания' : 'Нет ответа';
    return `${reason} · ${err.stage}`;
  }
  return 'Не удалось сохранить копию. Проверь доступ к Диску.';
}

async function call(token, path, { method = 'GET' } = {}) {
  const res = await request(`${API}${path}`, {
    method,
    headers: { Authorization: `OAuth ${token}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(30_000),
  }, 'API Яндекс.Диска');
  if (res.status === 401) throw new DiskError(401, 'unauthorized');
  if (!res.ok && !(res.status === 409 && method === 'PUT')) {
    // 409 «уже существует» для mkdir — не ошибка, разбирает вызывающий
    throw new DiskError(res.status, `disk ${res.status}`);
  }
  return res;
}

export async function mkdir(token, path) {
  await call(token, `/resources?path=${encodeURIComponent(path)}`, { method: 'PUT' });
}

export async function uploadFile(token, path, blob, overwrite = true) {
  const res = await call(
    token,
    `/resources/upload?path=${encodeURIComponent(path)}&overwrite=${overwrite}`
  );
  const { href } = await res.json();
  const put = await request(href, {
    method: 'PUT',
    body: blob,
    signal: AbortSignal.timeout(120_000),
  }, 'отправка файла на Диск');
  if (!put.ok && put.status !== 201 && put.status !== 202) {
    throw new DiskError(put.status, `upload ${put.status}`);
  }
}

export const retryable = err => err.name === 'TimeoutError' || err.name === 'AbortError' ||
  err instanceof TypeError || [408, 423, 429, 500, 502, 503, 504].includes(err.status);

// После таймаута сервер мог уже принять файл. Не подтверждать его по одному имени.
export async function matchesPhoto(token, path, blob) {
  const res = await call(token, `/resources?path=${encodeURIComponent(path)}&fields=size,sha256`);
  return matchesBlob(await res.json(), blob);
}

export async function matchesBlob({size, sha256}, blob) {
  if (!sha256 || size !== blob.size) return false;
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('') === sha256.toLowerCase();
}

export async function downloadFile(token, path, timeout = 120_000, viaMetadata = false) {
  const encoded = encodeURIComponent(path);
  const res = await call(token, viaMetadata ? `/resources?path=${encoded}&fields=file` : `/resources/download?path=${encoded}`);
  const data = await res.json();
  const href = viaMetadata ? data.file : data.href;
  if (!href) throw new Error('missing-link');
  const file = await request(href, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(timeout) }, 'скачивание файла с Диска');
  if (!file.ok) {
    const error = new DiskError(file.status, `download ${file.status}`);
    error.transfer = true;
    throw error;
  }
  return file;
}

// Доступ к списку файлов не требует обращения к серверу скачивания.
export async function photoListing(token) {
  const files = new Map();
  for (let offset = 0; ; ) {
    const res = await call(token, `/resources?path=app%3A%2Fphotos&limit=100&sort=name&offset=${offset}`);
    const page = (await res.json())._embedded;
    if (!Array.isArray(page?.items) || !Number.isInteger(page.total) || page.offset !== offset) {
      throw new Error('invalid-photo-list');
    }
    for (const item of page.items) {
      if (item.type === 'file') files.set(item.name, item);
    }
    offset += page.items.length;
    if (offset >= page.total) return files;
    if (!page.items.length) throw new Error('incomplete-photo-list');
  }
}

export async function listDir(token, path) {
  const res = await call(
    token,
    `/resources?path=${encodeURIComponent(path)}&limit=100&sort=name`
  );
  if (res.status === 409) return [];
  const json = await res.json();
  return json._embedded?.items ?? [];
}

export async function deleteResource(token, path) {
  const res = await fetch(
    `${API}/resources?path=${encodeURIComponent(path)}&permanently=true`,
    {
      method: 'DELETE',
      headers: { Authorization: `OAuth ${token}` },
      signal: AbortSignal.timeout(60_000),
    }
  );
  if (res.status === 401) throw new DiskError(401, 'unauthorized');
  if (!res.ok && res.status !== 404 && res.status !== 202 && res.status !== 204) {
    throw new DiskError(res.status, `delete ${res.status}`);
  }
}
