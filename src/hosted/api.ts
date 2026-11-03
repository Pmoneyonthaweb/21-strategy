/**
 * The browser's only door to the backend. Same-origin cookie session, CSRF header on every request, JSON in and out.
 * Nothing here ever touches localStorage or a URL with a credential.
 */
import type { ApiErrorCode } from '../../shared/api';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode | 'NETWORK' | 'TIMEOUT',
    message: string,
    readonly body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export const CSRF_HEADER = 'X-Requested-With';
export const CSRF_VALUE = '52private';

type Listener = (error: ApiError) => void;
const errorListeners = new Set<Listener>();

/** Subscribe to every API error (the auth store reacts to UNAUTHENTICATED / SESSION_REVOKED / ACCESS_* globally). */
export function onApiError(l: Listener): () => void {
  errorListeners.add(l);
  return () => errorListeners.delete(l);
}

export interface RequestOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

async function request<T>(method: string, path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000);
  const onOuter = () => controller.abort();
  options.signal?.addEventListener('abort', onOuter);
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { [CSRF_HEADER]: CSRF_VALUE, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onOuter);
    const e = new ApiError(0, controller.signal.aborted && !options.signal?.aborted ? 'TIMEOUT' : 'NETWORK', controller.signal.aborted ? 'The server did not answer in time' : 'Connection error');
    errorListeners.forEach((l) => l(e));
    throw e;
  }
  clearTimeout(timer);
  options.signal?.removeEventListener('abort', onOuter);
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  }
  if (!res.ok) {
    const e = new ApiError(res.status, (parsed['code'] as ApiErrorCode | undefined) ?? 'INTERNAL', typeof parsed['error'] === 'string' ? parsed['error'] : `Request failed (${res.status})`, parsed);
    errorListeners.forEach((l) => l(e));
    throw e;
  }
  return parsed as T;
}

export const api = {
  get: <T>(path: string, options?: RequestOptions) => request<T>('GET', path, undefined, options),
  post: <T>(path: string, body?: unknown, options?: RequestOptions) => request<T>('POST', path, body ?? {}, options),
  put: <T>(path: string, body?: unknown, options?: RequestOptions) => request<T>('PUT', path, body ?? {}, options),
  patch: <T>(path: string, body?: unknown, options?: RequestOptions) => request<T>('PATCH', path, body ?? {}, options),
  del: <T>(path: string, options?: RequestOptions) => request<T>('DELETE', path, undefined, options),
};

/** A short random id for requests, tabs and games (URL-safe). */
export function randomId(prefix = ''): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[b % 62];
  return prefix + s;
}
