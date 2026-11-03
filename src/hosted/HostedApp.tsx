/**
 * The shell: boot the session, pick a screen by access state and route, keep presence alive while signed in.
 */
import { useEffect, useState } from 'react';
import { startUsage, stopUsage } from './usage';
import { authStore, useAuth } from './authStore';
import { hostedStore } from './hostedGameStore';
import { startPresence, stopPresence, setPresenceView } from './presence';
import { navigate, useRoute } from './router';
import { GameScreen } from './components/GameScreen';
import { LoginScreen } from './components/LoginScreen';
import { ExpiredScreen, PrivacyPage } from './components/StatusScreens';
import { HistoryScreen } from './components/HistoryScreen';
import { AdminDashboard } from './components/AdminDashboard';
import { Lobby } from './components/Lobby';
import { useLobbyLifecycle } from './lobbyStore';
import './lobby.css';

function MenuSheet({ onClose, blitz, onLobby }: { onClose: () => void; blitz: boolean; onLobby: () => void }) {
  const go = (fn: () => void) => () => {
    fn();
    onClose();
  };
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet sheet--menu" role="dialog" aria-label="Menu" onClick={(e) => e.stopPropagation()}>
        <div className="menu__top">
          <strong>MENU</strong>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close menu">
            ✕
          </button>
        </div>
        <nav className="menu__nav">
          <button type="button" onClick={go(() => navigate('game'))}>
            Play
          </button>
          <button type="button" onClick={go(() => navigate('history'))}>
            History<small>your saved games</small>
          </button>
          <button type="button" onClick={go(onLobby)}>Player lobby<small>open the side panel</small></button>
          <button type="button" onClick={go(() => navigate('privacy'))}>
            Privacy
          </button>
          <button
            type="button"
            onClick={go(() => {
              hostedStore.signOut();
              void authStore.logout();
            })}
          >
            Sign out
          </button>
        </nav>
        <section className="menu__section">
          <h3>Keyboard</h3>
          {blitz ? (
            <p className="menu__keys">
              <kbd>A</kbd> Ace · <kbd>2</kbd>–<kbd>9</kbd> · <kbd>0</kbd>/<kbd>T</kbd> 10/Q/K · <kbd>J</kbd> red Jack · <kbd>B</kbd> wild black Jack · <kbd>N</kbd> saw the next card · <kbd>Z</kbd> game Undo · <kbd>Q</kbd>
              <kbd>W</kbd>
              <kbd>E</kbd>
              <kbd>R</kbd> move last card to C1–C4 · <kbd>⌫</kbd>/<kbd>U</kbd> fix an input · <kbd>Esc</kbd> cancel
            </p>
          ) : (
            <p className="menu__keys">
              <kbd>A</kbd> Ace · <kbd>2</kbd>–<kbd>9</kbd> · <kbd>0</kbd>/<kbd>T</kbd> 10/J/Q/K · <kbd>Q</kbd>
              <kbd>W</kbd>
              <kbd>E</kbd>
              <kbd>R</kbd> move last card to C1–C4 · <kbd>H</kbd> Hold · <kbd>⌫</kbd>/<kbd>U</kbd> Undo · <kbd>Esc</kbd> cancel
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

export function HostedApp() {
  const auth = useAuth();
  const route = useRoute(auth.me?.account.role === 'owner' ? (auth.me.adminPath ?? null) : null);
  const [menu, setMenu] = useState(false);
  const [lobbyOpen, setLobbyOpen] = useState(false);

  useEffect(() => {
    void authStore.boot();
  }, []);

  // sign-in / sign-out side effects: configure the game store, start / stop presence
  const signedIn = auth.phase === 'signed_in';
  const accountId = auth.me?.account.id ?? null;
  useLobbyLifecycle(accountId, signedIn, route === 'game' || route === 'lobby', route === 'lobby' || (signedIn && route === 'game' && auth.me?.access.status === 'active'));
  const enginesKey = auth.me ? auth.me.engines.map((e) => e.id).join(',') : '';
  useEffect(() => {
    if (!signedIn || !accountId || !auth.me) return;
    void hostedStore.configure(accountId, auth.me.engines);
    startPresence();
    return () => stopPresence();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, accountId, enginesKey]);
  useEffect(() => {
    if (signedIn && auth.me?.account.role !== 'owner' && auth.me?.access.status === 'active') startUsage();
    return () => stopUsage();
  }, [signedIn, accountId, auth.me?.access.status]);
  useEffect(() => {
    if (auth.phase === 'anonymous') hostedStore.signOut();
  }, [auth.phase]);
  useEffect(() => {
    setPresenceView(route === 'game' ? 'game' : route === 'history' ? 'history' : route === 'admin' ? 'dashboard' : route === 'lobby' ? 'lobby' : 'privacy');
  }, [route]);
  useEffect(() => {
    const onFocus = () => {
      if (authStore.get().phase === 'signed_in') void authStore.refresh();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  if (route === 'privacy') return <PrivacyPage onBack={() => navigate('game')} />;
  if (route === 'lobby') return <div className="page"><Lobby /></div>;
  if (auth.phase === 'loading') return <div className="sp-center sp-muted">Loading…</div>;
  if (auth.phase !== 'signed_in' || !auth.me) return <LoginScreen />;

  const me = auth.me;
  const isOwner = me.account.role === 'owner';
  const status = me.access.status;
  const blitz = hostedStore.getSnapshot().kindInfo.features.wild;

  if (route === 'not_found') {
    return (
      <div className="sp-center">
        <div className="sp-card">
          <h1>Page not found</h1>
          <button type="button" className="btn" onClick={() => navigate('game')}>Back to app</button>
        </div>
      </div>
    );
  }
  if (route === 'admin') {
    if (!isOwner) {
      navigate('game');
      return null;
    }
    return (
      <div className="page">
        <AdminDashboard onBack={() => navigate('game')} />
      </div>
    );
  }
  if (status !== 'active') {
    if (route === 'history' && status !== 'disabled') {
      return (
        <div className="page">
          <HistoryScreen onBack={() => navigate('game')} readOnly />
        </div>
      );
    }
    return <ExpiredScreen status={status} />;
  }
  if (route === 'history') {
    return (
      <div className="page">
        <HistoryScreen onBack={() => navigate('game')} />
      </div>
    );
  }
  return (
    <>
      <GameScreen onMenu={() => { setLobbyOpen(false); setMenu(true); }} lobbyOpen={lobbyOpen} onLobbyToggle={() => setLobbyOpen(open => !open)} />
      {menu && <MenuSheet onClose={() => setMenu(false)} blitz={blitz} onLobby={() => setLobbyOpen(true)} />}
    </>
  );
}

