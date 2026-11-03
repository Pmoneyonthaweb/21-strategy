/**
 * THE WIRE CONTRACT between the hosted browser client and the Node server. Shared by both sides; nothing in
 * here describes engine internals – a recommendation is an action, a column and (when needed) a Hold.
 */
import type { CardMove, GameOverReason, Rank } from '../src/types/game';

export type EngineId = 'engine_a' | 'engine_b' | 'engine_c' | 'engine_blitz';
export type GameKind = 'triumph' | 'blitz';

export const ENGINE_IDS: readonly EngineId[] = ['engine_a', 'engine_b', 'engine_c', 'engine_blitz'];
export function isEngineId(x: unknown): x is EngineId {
  return typeof x === 'string' && (ENGINE_IDS as readonly string[]).includes(x);
}

/** What the customer sees about an engine: a display name and which game it plays. Never a model name. */
export interface EngineInfo {
  readonly id: EngineId;
  readonly name: string;
  readonly game: GameKind;
}

export type AccessStatus = 'active' | 'expired' | 'pending_activation' | 'disabled';

export interface AccessState {
  readonly billingMode?: 'online';
  readonly version?: number;
  readonly remainingMs?: number | null;
  readonly counting?: boolean;
  readonly countingUntil?: string | null;
  readonly status: AccessStatus;
  readonly activatedAt: string | null;
  readonly expiresAt: string | null;
  /** The server clock at the time of the response (ISO) – the client counts down against this, never its own clock. */
  readonly serverNow: string;
}

export interface SiteInfo {
  readonly name: string;
  readonly instagram: { readonly handle: string; readonly url: string };
  readonly heartbeatSeconds: number;
  readonly staleSeconds: number;
  /** Days raw login addresses are kept before they are removed (privacy page). */
  readonly loginIpRetentionDays: number;
}

export interface MeResponse {
  readonly account: { readonly id: string; readonly username: string; readonly role: 'customer' | 'owner' };
  readonly access: AccessState;
  readonly engines: readonly EngineInfo[];
  readonly site: SiteInfo;
  /** Owner only. */
  readonly mfa?: { readonly required: boolean; readonly enrolled: boolean; readonly verified: boolean };
  /** Owner only, including before MFA enrolment so the bookmarked setup screen remains reachable. */
  readonly adminPath?: string;
}

export interface LoginRequest {
  readonly username: string;
  readonly password: string;
  /** Second step for an owner with MFA: the 6-digit code. */
  readonly code?: string;
}

export type LoginResponse = { readonly ok: true; readonly me: MeResponse } | { readonly ok: false; readonly mfaRequired: true };

/** The part of a game state the engine needs. Everything else (history, tallies) stays in the browser. */
export interface GameStateDto {
  readonly columns: readonly (readonly Rank[])[];
  readonly remainingDeck: readonly number[];
  readonly cardsProcessed: number;
  readonly currentScore: number;
  readonly currentStreak: number;
  readonly livesRemaining: number;
  readonly bustsUsed: number;
  readonly holdsRemaining: number;
  readonly holdsUsed: number;
  readonly gameOver: boolean;
  readonly perfectRunStillPossible: boolean;
}

export interface RecommendRequest {
  readonly engine: EngineId;
  /** Client-minted id of this request; echoed back so a late answer can never be applied to a newer board. */
  readonly requestId: string;
  readonly gameId: string;
  /** The client session revision the request was made at (echoed back). */
  readonly revision: number;
  readonly card: Rank;
  /** Blitz: the observed next card. */
  readonly knownNext?: Rank | null;
  readonly state: GameStateDto;
  /** Blitz: the previous placement, when the game's Undo could still take it back (undo recovery planning). */
  readonly recovery?: { readonly prevState: GameStateDto; readonly prevCard: Rank; readonly prevMove: CardMove } | null;
}

export interface RecommendResponse {
  readonly requestId: string;
  readonly revision: number;
  readonly action: 'PLAY' | 'HOLD_AND_PLAY';
  readonly column: number;
  readonly holdColumn: number | null;
  /** The recommended placement busts – only ever because every legal action busts. */
  readonly busts: boolean;
  /** Blitz undo recovery the player may perform in the game (three actions); null when none. */
  readonly recovery: null | { readonly replaceMove: CardMove; readonly thenMove: CardMove; readonly stillBusts: boolean };
  readonly serverNow: string;
}

export interface HeartbeatRequest {
  readonly tabId: string;
  readonly visible: boolean;
  readonly view: string;
}

export interface HeartbeatResponse {
  readonly access: AccessState;
}

/** Summary row of a saved game (the History list). */
export interface GameSummaryDto {
  readonly gameId: string;
  readonly revision: number;
  readonly engineId: EngineId | null;
  readonly gameKind: GameKind;
  readonly outcome: string;
  readonly source: string;
  readonly finalScore: number;
  readonly cardsPlayed: number;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  readonly savedAt: string;
}

export interface PutGameRequest {
  readonly revision: number;
  /** A customer-facing replay record (src/replay/schema.ts shape, sanitised – see shared/sanitise.ts). */
  readonly record: unknown;
}

export type PutGameResponse = { readonly ok: true; readonly revision: number; readonly savedAt: string } | { readonly ok: false; readonly conflict: true; readonly storedRevision: number };

export interface ApiError {
  readonly error: string;
  readonly code: ApiErrorCode;
}

export type ApiErrorCode =
  | 'UNAUTHENTICATED'
  | 'SESSION_REVOKED'
  | 'ACCESS_EXPIRED'
  | 'ACCESS_TIMER_OFFLINE'
  | 'ACCESS_DISABLED'
  | 'ACCESS_PENDING'
  | 'ENGINE_FORBIDDEN'
  | 'ENGINE_UNAVAILABLE'
  | 'ENGINE_BUSY'
  | 'ENGINE_TIMEOUT'
  | 'MFA_REQUIRED'
  | 'FORBIDDEN'
  | 'INVALID_REQUEST'
  | 'CSRF'
  | 'RATE_LIMITED'
  | 'CONFLICT'
  | 'NOT_FOUND'
  | 'INTERNAL';

/** Game-over reasons the record may carry (re-exported for the client's convenience). */
export type { GameOverReason };

