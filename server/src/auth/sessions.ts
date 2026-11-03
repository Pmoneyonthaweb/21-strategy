/**
 * Session tokens. The cookie value is `<session id>.<secret>`; the database keeps HMAC(SESSION_SECRET, secret), so
 * neither a database leak nor a log line yields a usable cookie. Everything else about a session (expiry, idle
 * window, revocation) lives in app.sessions and is checked in SQL against the database clock.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export interface IssuedToken {
  readonly sessionId: string;
  readonly cookieValue: string;
  readonly tokenHash: string;
}

export function hashSecret(serverSecret: string, secret: string): string {
  return createHmac('sha256', serverSecret).update(secret).digest('hex');
}

export function issueToken(serverSecret: string, sessionId: string): IssuedToken {
  const secret = randomBytes(32).toString('base64url');
  return { sessionId, cookieValue: `${sessionId}.${secret}`, tokenHash: hashSecret(serverSecret, secret) };
}

/** Split a cookie value; null for anything malformed. */
export function parseCookieValue(value: string | undefined): { sessionId: string; secret: string } | null {
  if (!value || value.length > 200) return null;
  const dot = value.indexOf('.');
  if (dot <= 0) return null;
  const sessionId = value.slice(0, dot);
  const secret = value.slice(dot + 1);
  if (!/^[0-9a-f-]{36}$/.test(sessionId) || !/^[A-Za-z0-9_-]{20,64}$/.test(secret)) return null;
  return { sessionId, secret };
}

export function hashMatches(serverSecret: string, secret: string, storedHash: string): boolean {
  const a = Buffer.from(hashSecret(serverSecret, secret), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A strong generated password: 20 characters from an unambiguous alphabet (≈ 119 bits). */
export function generatePassword(length = 20): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*+=?';
  const bytes = randomBytes(length * 2);
  let out = '';
  for (let i = 0; i < bytes.length && out.length < length; i++) {
    const b = bytes[i]!;
    if (b < 256 - (256 % alphabet.length)) out += alphabet[b % alphabet.length];
  }
  while (out.length < length) out += alphabet[randomBytes(1)[0]! % alphabet.length];
  return out;
}

/** Minimum requirements for a password the owner types in. */
export function passwordProblem(password: string): string | null {
  if (typeof password !== 'string') return 'password required';
  if (password.length < 12) return 'at least 12 characters';
  if (password.length > 128) return 'at most 128 characters';
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) return 'letters and digits';
  return null;
}

/** A coarse browser / device label from the User-Agent – never a fingerprint. */
export function deviceLabel(userAgent: string | undefined): string {
  const ua = userAgent ?? '';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'unknown OS';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'unknown browser';
  const mobile = /Mobi|iPhone|Android/.test(ua) ? 'phone' : 'desktop';
  return `${browser} · ${os} · ${mobile}`;
}
