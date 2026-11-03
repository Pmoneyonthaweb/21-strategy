import { useEffect, useRef } from 'react';
import { overlappingPlayers } from '../../../shared/lobby';
import { useLobby } from '../lobbyStore';
import { Lobby } from './Lobby';

/** A nonmodal companion panel. Desktop reserves its width; narrow screens place it below the board. */
export function LobbyDrawer({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { snapshot, mine, connected } = useLobby();
  const tab = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const wasOpen = useRef(false);
  const overlap = !!snapshot && !!mine && mine.entries.some(entry => overlappingPlayers(snapshot, mine.alias, entry).length > 0);

  useEffect(() => {
    if (window.matchMedia('(max-width: 899px)').matches) {
      if (open) panel.current?.scrollIntoView({ block: 'start' });
      else if (wasOpen.current) tab.current?.closest('.sp-game')?.querySelector('main')?.scrollIntoView({ block: 'start' });
    }
    wasOpen.current = open;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onToggle();
      tab.current?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', closeOnEscape, true);
    return () => window.removeEventListener('keydown', closeOnEscape, true);
  }, [open, onToggle]);

  return <>
    <button ref={tab} type="button" className={`lobby-edge-tab${open ? ' is-open' : ''}${overlap ? ' has-overlap' : ''}${connected ? '' : ' is-stale'}`}
      aria-label={open ? 'Close player lobby' : 'Open player lobby'} aria-expanded={open} aria-controls="player-lobby-panel"
      title={overlap ? 'Another player is using one of your denominations' : connected ? 'Online players and denominations' : 'Lobby connection is updating'}
      onClick={onToggle}>
      <span className="lobby-edge-chevron" aria-hidden="true">{open ? '›' : '‹'}</span><span>Players</span>
      <span className="lobby-edge-count">{snapshot?.players.length ?? '…'}</span>
      {overlap && <span className="lobby-edge-alert" aria-label="Denomination overlap">!</span>}
    </button>
    {open && <aside ref={panel} id="player-lobby-panel" className="lobby-drawer" aria-label="Player lobby panel" data-lobby-controls>
      <Lobby onClose={onToggle} />
    </aside>}
  </>;
}
