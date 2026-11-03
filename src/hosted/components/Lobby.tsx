import { useState } from 'react';
import type { GameKind } from '../../../shared/api';
import { DENOMINATIONS, LOBBY_GAMES, denominationLabel, overlappingPlayers } from '../../../shared/lobby';
import { useAuth } from '../authStore';
import { lobbyStore, useLobby } from '../lobbyStore';
import { navigate } from '../router';

function GameControl({ game, name }: { game: GameKind; name: string }) {
  const { mine, snapshot, busy, connected } = useLobby();
  const active = mine?.entries.find(e => e.game === game);
  const [selection, setSelection] = useState('');
  const [confirm, setConfirm] = useState(false);
  const denomination = selection ? Number(selection) : active?.denomination;
  const conflicts = snapshot && denomination ? overlappingPlayers(snapshot, mine?.alias ?? null, { game, denomination }) : [];
  const save = async (allowOverlap = false) => {
    if (!denomination) return;
    if (conflicts.length && !allowOverlap) { setConfirm(true); return; }
    if (await lobbyStore.change(game, denomination, allowOverlap)) { setConfirm(false); setSelection(''); }
  };
  return <div className="lobby-control">
    <div><strong>{name}</strong><span className="lobby-current">{active ? `Playing · ${denominationLabel(active.denomination)}` : 'Not Playing'}</span></div>
    <label><span className="sp-muted">Denomination</span><select value={selection || (active ? String(active.denomination) : '')} onChange={e => { setSelection(e.target.value); setConfirm(false); }} disabled={busy}>
      <option value="" disabled>Select denomination</option>
      {DENOMINATIONS.map(d => <option value={d} key={d}>{denominationLabel(d)}</option>)}
    </select></label>
    <div className="lobby-actions">
      <button className="btn" type="button" disabled={busy || !denomination || !connected} onClick={() => void save()}>{active ? 'Update' : 'Start Playing'}</button>
      {active && <button className="btn btn--ghost" type="button" disabled={busy || !connected} onClick={() => void lobbyStore.change(game)}>Not Playing</button>}
    </div>
    {conflicts.length > 0 && <p className="lobby-warning" role="status">{conflicts.join(', ')} {conflicts.length === 1 ? 'is' : 'are'} already playing {name} at {denominationLabel(denomination!)}. Choose another denomination or wait.</p>}
    {confirm && <div className="lobby-confirm" role="group" aria-label="Confirm overlap"><p>This selection overlaps another player.</p><button className="btn" type="button" disabled={busy || !connected} onClick={() => void save(true)}>Continue Anyway</button><button className="btn btn--ghost" type="button" onClick={() => setConfirm(false)}>Cancel</button></div>}
  </div>;
}

export function Lobby({ compact = false }: { compact?: boolean }) {
  const { snapshot, mine, connected, error, busy, lastUpdated } = useLobby();
  const auth = useAuth();
  const [expanded, setExpanded] = useState(false);
  const [gameFilter, setGameFilter] = useState('');
  const [denomFilter, setDenomFilter] = useState('');
  const [nickname, setNickname] = useState('');
  const playable = auth.phase === 'signed_in' && auth.me?.access.status === 'active';
  const playing = snapshot?.players.filter(p => p.games.length).length ?? 0;
  const players = snapshot?.players.filter(p => (!gameFilter && !denomFilter) || p.games.some(g => (!gameFilter || g.game === gameFilter) && (!denomFilter || g.denomination === Number(denomFilter)))) ?? [];
  const show = !compact || expanded;
  return <section className={`lobby${compact ? ' lobby--compact' : ''}`} aria-label="Live player lobby" data-lobby-controls>
    <header className="lobby-header"><div><h1>{compact ? 'Player lobby' : 'Live player lobby'}</h1><p>{snapshot ? `${snapshot.players.length} online · ${playing} playing` : 'Connecting…'}</p></div>
      {compact ? <button className="btn btn--ghost" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Hide' : 'Show lobby'}</button> : <button className="btn btn--ghost" type="button" onClick={() => navigate('game')}>{auth.phase === 'signed_in' ? 'Back to game' : 'Sign in'}</button>}
    </header>
    <p className={`lobby-connection ${connected ? 'is-live' : 'is-stale'}`} role="status">{connected ? '● Live · refreshes every 5 seconds' : lastUpdated ? 'Connection lost · displayed players may be out of date' : 'Waiting for live data…'}</p>
    {compact && !expanded && mine?.entries.map(e => <p className="lobby-current" key={e.game}>You · {LOBBY_GAMES.find(g => g.id === e.game)?.name} · {denominationLabel(e.denomination)}{snapshot && overlappingPlayers(snapshot, mine.alias, e).length > 0 && <strong className="lobby-warning"> · Overlap with {overlappingPlayers(snapshot, mine.alias, e).join(', ')}</strong>}</p>)}
    {show && <>
      <p className="sp-muted">Choose a denomination separately for each game you are playing. Status is self-reported and does not guarantee who you will match with.</p>
      {playable && mine ? <div className="lobby-mine"><h2>Your games <small>Public alias: {mine.alias}</small></h2><p className="sp-muted">Your alias, online status, games, and denominations are visible to anyone with this link.</p>
        <form className="lobby-nickname" onSubmit={e => { e.preventDefault(); void lobbyStore.rename(nickname).then(ok => { if (ok) setNickname(''); }); }}><label>Public nickname<input aria-label="Public nickname" placeholder={mine.alias} value={nickname} minLength={3} maxLength={24} required pattern="[A-Za-z0-9][A-Za-z0-9 _\\-]{2,23}" onChange={e => setNickname(e.target.value)} /></label><button className="btn btn--ghost" type="submit" disabled={busy || !nickname.trim() || !connected}>Save nickname</button></form>
        {mine.games.map(id => <GameControl key={id} game={id} name={LOBBY_GAMES.find(g => g.id === id)?.name ?? id} />)}
        {mine.games.length === 0 && <p>No playable games are enabled on your account.</p>}
        {mine.entries.length > 0 && <button className="btn btn--ghost" type="button" disabled={busy || !connected} onClick={() => void lobbyStore.change(null)}>Stop All Games</button>}
        <p className="sp-muted">Playing status stays active while this page is connected on the game or lobby screen. Closed or disconnected games expire automatically; after a reload, select Start Playing or Update to confirm again.</p>
      </div> : <p className="sp-muted">{auth.phase === 'signed_in' ? 'Active access is required to publish a playing status.' : 'Sign in to your existing account to set your games and denominations.'}</p>}
      {error && <p className="lobby-warning" role="alert">{error}</p>}
      <div className="lobby-filters"><label>Game<select value={gameFilter} onChange={e => setGameFilter(e.target.value)}><option value="">All games</option>{LOBBY_GAMES.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label><label>Denomination<select value={denomFilter} onChange={e => setDenomFilter(e.target.value)}><option value="">All denominations</option>{DENOMINATIONS.map(d => <option key={d} value={d}>{denominationLabel(d)}</option>)}</select></label></div>
      <div className="lobby-players">{players.map(p => <article key={p.alias} className="lobby-player"><div><strong>{p.alias}{p.alias === mine?.alias ? ' (you)' : ''}</strong><span className="lobby-current">{p.games.length ? 'Playing' : 'Online · Not Playing'}</span></div><ul>{p.games.map(g => {
        const overlaps = snapshot ? overlappingPlayers(snapshot, p.alias, g) : [];
        return <li key={g.game}><span>{LOBBY_GAMES.find(k => k.id === g.game)?.name ?? g.game}</span><b>{denominationLabel(g.denomination)}</b>{overlaps.length > 0 && <span className="lobby-warning">Overlap: {overlaps.join(', ')}</span>}</li>;
      })}</ul></article>)}</div>
      {snapshot && !players.length && <p className="lobby-empty">{snapshot.players.length ? 'No players match these filters.' : 'No players are online right now.'}</p>}
      {!snapshot && !connected && <p className="lobby-empty">The lobby will reconnect automatically.</p>}
    </>}
  </section>;
}
