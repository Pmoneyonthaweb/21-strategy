import type { ServerConfig } from '../config';
import type { Repo } from '../db/repo';
import type { AuthProvider } from '../auth/provider';
import type { EnginePool } from '../engine/pool';
import type { RateLimiter } from '../auth/rateLimit';
import type { Logger } from '../log';
import type { ApiErrorCode } from '../../../shared/api';

export interface ServerContext {
  readonly config: ServerConfig;
  readonly repo: Repo;
  readonly auth: AuthProvider;
  readonly engines: EnginePool;
  readonly limiter: RateLimiter;
  readonly log: Logger;
}

/** An error with an HTTP status and a wire code (the JSON body is `{ error, code }`). */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export const RESERVED_USERNAMES = new Set(['root', 'support', 'system', 'api', 'login', 'logout', 'me', 'null', 'undefined']);
export const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;
