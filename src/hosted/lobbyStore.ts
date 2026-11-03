import { useEffect, useSyncExternalStore } from 'react';
import type { GameKind } from '../../shared/api';
import { type LobbyMine, type LobbySnapshot, type LobbyLease, type LobbyMutation } from '../../shared/lobby';
import { api, ApiError } from './api';
import { presenceTabId } from './presence';

interface State { snapshot: LobbySnapshot | null; mine: LobbyMine | null; busy: boolean; error: string | null; connected: boolean; lastUpdated: number }
let state: State = { snapshot: null, mine: null, busy: false, error: null, connected: false, lastUpdated: 0 };
const listeners = new Set<() => void>();
const leases = new Map<GameKind, LobbyLease>(); // this page's explicit starts only; never restored from storage
let epoch = 0;
let signedIn = false;
function publish(patch: Partial<State>) { state = { ...state, ...patch }; listeners.forEach(l => l()); }
function acceptMine(mine: LobbyMine): void {
  if (!state.mine || mine.revision >= state.mine.revision) publish({ mine });
}
async function refresh(generation: number): Promise<boolean> {
  try {
    const snapshot = await api.get<LobbySnapshot>('/api/lobby');
    const mine = signedIn ? await api.get<LobbyMine>('/api/lobby/mine') : null;
    if (generation !== epoch) return false;
    publish({ snapshot, connected: true, lastUpdated: Date.now() });
    if (mine) acceptMine(mine);
    return true;
  } catch {
    if (generation === epoch) publish({ connected: false });
    return false;
  }
}

/** One poller and lease timer for the whole shell, shared by the full lobby and in-game panel. */
export function useLobbyLifecycle(accountId: string | null, authenticated: boolean, playingView: boolean, enabled: boolean): void {
  useEffect(() => {
    const generation = ++epoch;
    signedIn = authenticated;
    leases.clear();
    publish({ snapshot: null, mine: null, busy: false, error: null, connected: false, lastUpdated: 0 });
    if (!enabled) return;
    let cancelled = false, failures = 0;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const ok = await refresh(generation);
      if (cancelled) return;
      failures = ok ? 0 : Math.min(4, failures + 1);
      timer = setTimeout(() => void poll(), Math.min(30_000, 5000 * 2 ** failures));
    };
    void poll();
    return () => { cancelled = true; clearTimeout(timer); ++epoch; };
  }, [accountId, authenticated, enabled]);

  useEffect(() => {
    if (!authenticated || !playingView || !enabled) return;
    let inFlight = false, cancelled = false;
    const generation = epoch;
    const beat = async () => {
      if (inFlight || !leases.size) return;
      inFlight = true;
      const sent = [...leases.values()];
      try {
        const result = await api.post<{ games: GameKind[] }>('/api/lobby/heartbeat', { tabId: presenceTabId(), leases: sent.map(l => ({ game: l.game, token: l.token })) });
        if (!cancelled && generation === epoch) for (const l of sent) {
          if (!result.games.includes(l.game) && leases.get(l.game)?.token === l.token) leases.delete(l.game);
        }
      } catch { /* the server expires lost leases; a later heartbeat cannot recreate them */ }
      finally { inFlight = false; }
    };
    const timer = setInterval(() => void beat(), 25_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [authenticated, playingView, enabled]);
}

export const lobbyStore = {
  async rename(alias: string): Promise<boolean> {
    if (state.busy || !state.mine) return false;
    const generation = epoch;
    const revision = state.mine.revision;
    publish({ busy: true, error: null });
    try {
      const mine = await api.put<LobbyMine>('/api/lobby/profile', { alias, revision });
      if (generation !== epoch) return false;
      acceptMine(mine);
      await refresh(generation);
      return true;
    } catch (error) {
      if (generation === epoch) {
        publish({ error: error instanceof ApiError ? error.message : 'Unable to save nickname' });
        await refresh(generation);
      }
      return false;
    } finally { if (generation === epoch) publish({ busy: false }); }
  },
  async change(game: GameKind | null, denomination?: number, allowOverlap = false): Promise<boolean> {
    if (state.busy || !state.mine) return false;
    const generation = epoch;
    const revision = state.mine.revision;
    publish({ busy: true, error: null });
    try {
      const result = denomination === undefined
        ? await api.post<LobbyMutation>('/api/lobby/stop', { game, revision })
        : await api.put<LobbyMutation>('/api/lobby/playing', { game, denomination, revision, tabId: presenceTabId(), allowOverlap });
      if (generation !== epoch) return false;
      acceptMine(result.mine);
      if (result.lease) leases.set(result.lease.game, result.lease);
      else if (game) leases.delete(game);
      else leases.clear();
      await refresh(generation);
      return true;
    } catch (error) {
      if (generation === epoch) {
        publish({ error: error instanceof ApiError ? error.message : 'Unable to save playing status. Try again.' });
        await refresh(generation);
      }
      return false;
    } finally { if (generation === epoch) publish({ busy: false }); }
  },
};
export function useLobby(): State {
  return useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, () => state, () => state);
}
