import type { EngineId, GameKind } from './api';

export const DENOMINATIONS = [120, 180, 240, 480, 960, 1200, 1800, 2400, 3600, 4800, 6000, 12000] as const;
/** One entry per underlying game, regardless of Regular/Premium/Experimental engine. */
export const LOBBY_GAMES: readonly { id: GameKind; name: string; engines: readonly EngineId[] }[] = [
  { id: 'triumph', name: '52 Card', engines: ['engine_a', 'engine_b', 'engine_c'] },
  { id: 'blitz', name: '21 Blitz', engines: ['engine_blitz'] },
];
export const PLAY_LEASE_SECONDS = 120;
export const LOBBY_POLL_SECONDS = 5;
export function denominationLabel(cents: number): string {
  return `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;
}
export interface LobbyEntry { game: GameKind; denomination: number }
export interface LobbyPlayer { alias: string; lastSeenAt: string; games: LobbyEntry[] }
export interface LobbySnapshot { serverNow: string; pollSeconds: number; leaseSeconds: number; players: LobbyPlayer[] }
export interface LobbyMine { alias: string; revision: number; entries: LobbyEntry[]; games: GameKind[] }
export interface LobbyLease extends LobbyEntry { token: string }
export interface LobbyMutation { mine: LobbyMine; lease?: LobbyLease; conflicts: string[] }
export function overlappingPlayers(snapshot: LobbySnapshot, ownAlias: string | null, entry: LobbyEntry): string[] {
  return snapshot.players.filter(p => p.alias !== ownAlias && p.games.some(g => g.game === entry.game && g.denomination === entry.denomination)).map(p => p.alias);
}
