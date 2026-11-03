/**
 * CSRF protection for cookie-authenticated, state-changing requests: three independent checks, all of which a
 * cross-site page fails:
 *   1. a custom header (`X-Requested-With: 52private`) – a cross-origin form cannot set it, and setting it from a
 *      script forces a CORS preflight the server never answers;
 *   2. the Origin (else Referer) header, when present, must be the site's own origin;
 *   3. `Sec-Fetch-Site`, when present, must be `same-origin` or `none`.
 * The session cookie is additionally SameSite=Lax.
 */
export const CSRF_HEADER = 'x-requested-with';
export const CSRF_VALUE = '52private';

export interface CsrfInput {
  readonly method: string;
  readonly headers: Record<string, string | string[] | undefined>;
  /** Allowed origins (the configured APP_ORIGIN; in development also any localhost origin). */
  readonly allowedOrigins: readonly string[];
  readonly allowLocalhost: boolean;
}

function header(h: CsrfInput['headers'], name: string): string | undefined {
  const v = h[name];
  return Array.isArray(v) ? v[0] : v;
}

export function csrfProblem(input: CsrfInput): string | null {
  const m = input.method.toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return null;
  if (header(input.headers, CSRF_HEADER) !== CSRF_VALUE) return 'missing request header';
  const site = header(input.headers, 'sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return 'cross-site request';
  const origin = header(input.headers, 'origin') ?? refererOrigin(header(input.headers, 'referer'));
  if (origin) {
    if (input.allowedOrigins.includes(origin)) return null;
    if (input.allowLocalhost && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) return null;
    return 'origin not allowed';
  }
  return null;
}

function refererOrigin(referer: string | undefined): string | undefined {
  if (!referer) return undefined;
  try {
    return new URL(referer).origin;
  } catch {
    return undefined;
  }
}
