/**
 * One heartbeat per open tab while signed in: every `heartbeatSeconds`, on visibility changes and on focus. The
 * tab id is unique per document (including duplicated tabs). On pagehide a beacon removes the tab's
 * row, so a closed tab does not linger as "connected" for the stale window. Visibility is a hint, nothing more.
 */
import { api, randomId } from './api';
import { authStore } from './authStore';
import type { HeartbeatResponse } from '../../shared/api';

// Per-document identity also distinguishes duplicated tabs (sessionStorage can be cloned by the browser).
const currentTabId = randomId('tab_');
export function presenceTabId(): string { return currentTabId; }

let currentView = 'game';
let timer: number | null = null;
let running = false;
let inFlight = false;

export function setPresenceView(view: string): void {
  if (view === currentView) return;
  currentView = view;
  if (running) void beat();
}

async function beat(): Promise<void> {
  if (!running || inFlight) return;
  const auth = authStore.get();
  if (auth.phase !== 'signed_in') return;
  inFlight = true;
  try {
    const r = await api.post<HeartbeatResponse>('/api/presence/heartbeat', { tabId: presenceTabId(), visible: document.visibilityState === 'visible', view: currentView }, { timeoutMs: 10_000 });
    authStore.applyAccess(r.access);
  } catch {
    /* network trouble: the server marks us stale after its window; nothing to do here */
  } finally {
    inFlight = false;
  }
}

function schedule(): void {
  if (timer !== null) window.clearInterval(timer);
  const seconds = authStore.get().me?.site.heartbeatSeconds ?? 25;
  timer = window.setInterval(() => void beat(), Math.max(5, seconds) * 1000);
}

const onVisibility = (): void => void beat();
const onPageHide = (): void => {
  try {
    navigator.sendBeacon('/api/presence/leave', new Blob([JSON.stringify({ tabId: presenceTabId() })], { type: 'text/plain' }));
  } catch {
    /* best effort */
  }
};

export function startPresence(): void {
  if (running) return;
  running = true;
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('focus', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  schedule();
  void beat();
}

export function stopPresence(): void {
  if (!running) return;
  running = false;
  document.removeEventListener('visibilitychange', onVisibility);
  window.removeEventListener('focus', onVisibility);
  window.removeEventListener('pagehide', onPageHide);
  if (timer !== null) window.clearInterval(timer);
  timer = null;
}

