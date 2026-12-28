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

async function call(token, path, { method = 'GET' } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `OAuth ${token}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(30_000),
  });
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

export async function uploadFile(token, path, blob) {
  const res = await call(
    token,
    `/resources/upload?path=${encodeURIComponent(path)}&overwrite=true`
  );
  const { href } = await res.json();
  const put = await fetch(href, {
    method: 'PUT',
    body: blob,
    signal: AbortSignal.timeout(120_000),
  });
  if (!put.ok && put.status !== 201 && put.status !== 202) {
    throw new DiskError(put.status, `upload ${put.status}`);
  }
}

export const retryable = err => err.name === 'TimeoutError' || err.name === 'AbortError' ||
  err instanceof TypeError || [408, 423, 429, 500, 502, 503, 504].includes(err.status);

// После таймаута сервер мог уже принять файл. Не подтверждать его по одному имени.
export async function matchesPhoto(token, path, blob) {
  const res = await call(token, `/resources?path=${encodeURIComponent(path)}&fields=size,sha256`);
  const { size, sha256 } = await res.json();
  if (!sha256 || size !== blob.size) return false;
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('') === sha256.toLowerCase();
}

export async function downloadFile(token, path, timeout = 120_000) {
  const res = await call(token, `/resources/download?path=${encodeURIComponent(path)}`);
  const { href } = await res.json();
  if (!href) throw new Error('missing-link');
  const file = await fetch(href, { cache: 'no-store', signal: AbortSignal.timeout(timeout) });
  if (!file.ok) throw new DiskError(file.status, `download ${file.status}`);
  return file;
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
