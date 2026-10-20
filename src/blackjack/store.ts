/**
 * BLACKJACK ARENA – the one store behind the view (useSyncExternalStore, same pattern as hooks/gameStore.ts).
 *
 *  - The match is its EVENT LIST; every method appends an event (or drops one, for undo) and replays. An illegal
 *    event throws inside the reducer, the state is untouched and the message is shown.
 *  - After every change the recommendation for the new position is requested from the engine client; a result is
 *    stored under the position's signature and shown only while that signature is current.
 *  - Persistence: the current match (events) is saved after every event; finished / replaced matches go to the
 *    saved-matches list. Both are plain JSON in localStorage under their own keys.
 */
import { useSyncExternalStore } from 'react';
import { ARENA_RULES, RULES_STORAGE_KEY, normaliseRules, type BlackjackRules } from './rules';
import { applyEvent, MATCH_SCHEMA_VERSION, MatchError, normaliseMatch, replayEvents, startEvent, type BjEvent, type BjEventInput, type MatchDocument, type MatchState } from './match';
import { requestFor, type RecRequest } from './recommend';
import { RecommendClient } from './recommendClient';
import type { BetResult, DecisionResult } from './engine';
import type { BjWorkerResponse } from '../workers/blackjackProtocol';

export const SESSION_KEY = 'twentyone.blackjack.session.v1';
export const MATCHES_KEY = 'twentyone.blackjack.matches.v1';

export interface RecState {
  readonly request: RecRequest | null;
  readonly pending: boolean;
  readonly signature: string | null;
  readonly bet: BetResult | null;
  readonly decision: DecisionResult | null;
  readonly ms: number | null;
  readonly error: string | null;
}

export interface SavedMatch extends MatchDocument {
  readonly savedAt: number;
  readonly hands: number;
  readonly finalBankroll: number;
  readonly score: number | null;
  readonly finished: boolean;
}

export interface BjSnapshot {
  readonly state: MatchState | null;
  readonly events: readonly BjEvent[];
  readonly rec: RecState;
  readonly error: { readonly message: string; readonly key: number } | null;
  readonly matches: readonly SavedMatch[];
  readonly rules: BlackjackRules;
  readonly storageOk: boolean;
}

const EMPTY_REC: RecState = { request: null, pending: false, signature: null, bet: null, decision: null, ms: null, error: null };

function browserStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readJson(storage: Storage | null, key: string): unknown {
  try {
    const raw = storage?.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

export function summarise(doc: MatchDocument, savedAt: number): SavedMatch {
  const s = replayEvents(doc.events);
  return { ...doc, savedAt, hands: s.history.length, finalBankroll: s.bankroll + s.committed, score: s.end ? s.end.score : null, finished: s.phase === 'finished' };
}

export class BlackjackStore {
  private events: BjEvent[] = [];
  private state: MatchState | null = null;
  private rec: RecState = EMPTY_REC;
  private error: BjSnapshot['error'] = null;
  private errorKey = 0;
  private matches: SavedMatch[] = [];
  private rules: BlackjackRules = ARENA_RULES;
  private id = '';
  private snapshot: BjSnapshot;
  private readonly listeners = new Set<() => void>();
  private readonly client: RecommendClient;
  private storageOk = true;

  constructor(
    private readonly storage: Storage | null = browserStorage(),
    clientFactory: (deliver: (r: BjWorkerResponse) => void) => RecommendClient = (deliver) => new RecommendClient(deliver),
  ) {
    this.client = clientFactory((r) => this.onResult(r));
    this.rules = normaliseRules(readJson(storage, RULES_STORAGE_KEY) ?? ARENA_RULES);
    const saved = readJson(storage, MATCHES_KEY);
    if (Array.isArray(saved)) {
      for (const m of saved) {
        const doc = normaliseMatch(m);
        if (doc) this.matches.push(summarise(doc, typeof (m as { savedAt?: unknown }).savedAt === 'number' ? (m as { savedAt: number }).savedAt : 0));
      }
    }
    const session = normaliseMatch(readJson(storage, SESSION_KEY));
    if (session) {
      this.events = [...session.events];
      this.id = session.id;
      this.state = replayEvents(this.events);
    }
    this.snapshot = this.build();
    this.refreshRecommendation();
  }

  // -- React -----------------------------------------------------------------------------------------------------

  readonly subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  readonly getSnapshot = (): BjSnapshot => this.snapshot;

  private build(): BjSnapshot {
    return { state: this.state, events: this.events, rec: this.rec, error: this.error, matches: this.matches, rules: this.rules, storageOk: this.storageOk };
  }

  private publish(): void {
    this.snapshot = this.build();
    this.listeners.forEach((l) => l());
  }

  // -- match lifecycle -----------------------------------------------------------------------------------------------

  newMatch(rules: BlackjackRules = this.rules): void {
    if (this.state && this.events.length > 1) this.archiveCurrent();
    this.id = `bj-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
    this.events = [startEvent(rules)];
    this.state = replayEvents(this.events);
    this.rules = rules;
    this.saveRules();
    this.afterChange();
  }

  /** Append `event` (timestamped now). Illegal events are reported, never applied. */
  dispatch(event: BjEventInput & { at?: number | null }): boolean {
    if (!this.state) {
      this.fail('No match in progress');
      return false;
    }
    const e = { ...event, at: event.at ?? Date.now() } as BjEvent;
    try {
      const next = applyEvent(this.state, e);
      this.events = [...this.events, e];
      this.state = next;
      this.afterChange();
      return true;
    } catch (err) {
      this.fail(err instanceof MatchError ? err.message : err instanceof Error ? err.message : 'Rejected');
      return false;
    }
  }

  canUndo(): boolean {
    return this.events.length > 1;
  }

  /** Drop the last event and rebuild everything from the ones before it. */
  undo(): void {
    if (this.events.length <= 1) return;
    this.events = this.events.slice(0, -1);
    this.state = replayEvents(this.events);
    this.afterChange();
  }

  /** The current match's events, as a document (export, tests). */
  document(): MatchDocument | null {
    return this.state ? { schema: MATCH_SCHEMA_VERSION, id: this.id, events: this.events } : null;
  }

  /** Load a saved match as the current one (resume), archiving whatever was in progress. */
  resume(id: string): boolean {
    const m = this.matches.find((x) => x.id === id);
    if (!m) return false;
    if (this.state && this.events.length > 1 && this.id !== id) this.archiveCurrent();
    this.matches = this.matches.filter((x) => x.id !== id);
    this.id = m.id;
    this.events = [...m.events];
    this.state = replayEvents(this.events);
    this.afterChange();
    this.saveMatches();
    return true;
  }

  /** Import a match document (file). Finished ones go to the list; an unfinished one too – resume it from there. */
  importDocument(x: unknown): string | null {
    const doc = normaliseMatch(x);
    if (!doc) return null;
    const id = this.matches.some((m) => m.id === doc.id) || doc.id === this.id ? `${doc.id}-${Date.now().toString(36)}` : doc.id;
    this.matches = [summarise({ ...doc, id }, Date.now()), ...this.matches];
    this.saveMatches();
    this.publish();
    return id;
  }

  deleteMatch(id: string): void {
    this.matches = this.matches.filter((m) => m.id !== id);
    this.saveMatches();
    this.publish();
  }

  setRules(rules: BlackjackRules): void {
    this.rules = normaliseRules(rules);
    this.saveRules();
    this.publish();
  }

  dismissError(): void {
    if (!this.error) return;
    this.error = null;
    this.publish();
  }

  dispose(): void {
    this.client.dispose();
  }

  // -- internals -----------------------------------------------------------------------------------------------------

  private archiveCurrent(): void {
    if (!this.state) return;
    const doc: MatchDocument = { schema: MATCH_SCHEMA_VERSION, id: this.id, events: this.events };
    this.matches = [summarise(doc, Date.now()), ...this.matches.filter((m) => m.id !== this.id)].slice(0, 200);
    this.saveMatches();
  }

  private afterChange(): void {
    this.error = null;
    this.saveSession();
    this.refreshRecommendation();
    this.publish();
  }

  private refreshRecommendation(): void {
    const req = this.state ? requestFor(this.state) : null;
    if (!req) {
      this.client.cancel();
      this.rec = EMPTY_REC;
      return;
    }
    if (this.rec.signature === req.signature && !this.rec.pending) return; // same position: keep the answer
    this.rec = { ...EMPTY_REC, request: req, pending: true, signature: req.signature };
    this.client.request(req);
  }

  private onResult(r: BjWorkerResponse): void {
    if (!this.rec.request || r.signature !== this.rec.signature) return;
    if (r.kind === 'error') this.rec = { ...this.rec, pending: false, ms: r.ms, error: r.error };
    else if (r.kind === 'bet') this.rec = { ...this.rec, pending: false, ms: r.ms, bet: r.bet };
    else this.rec = { ...this.rec, pending: false, ms: r.ms, decision: r.decision };
    this.publish();
  }

  private fail(message: string): void {
    this.error = { message, key: ++this.errorKey };
    this.publish();
  }

  private saveSession(): void {
    try {
      if (this.state) this.storage?.setItem(SESSION_KEY, JSON.stringify(this.document()));
      else this.storage?.removeItem(SESSION_KEY);
      this.storageOk = true;
    } catch {
      this.storageOk = false;
    }
  }

  private saveMatches(): void {
    try {
      this.storage?.setItem(MATCHES_KEY, JSON.stringify(this.matches));
      this.storageOk = true;
    } catch {
      this.storageOk = false;
    }
  }

  private saveRules(): void {
    try {
      this.storage?.setItem(RULES_STORAGE_KEY, JSON.stringify(this.rules));
    } catch {
      /* rules still apply for this session */
    }
  }
}

let singleton: BlackjackStore | null = null;

/** The app's store (created on first use so tests can build their own). */
export function blackjackStore(): BlackjackStore {
  return (singleton ??= new BlackjackStore());
}

export function useBlackjack(): BjSnapshot {
  const s = blackjackStore();
  return useSyncExternalStore(s.subscribe, s.getSnapshot, s.getSnapshot);
}
