/** A path router small enough to read in one breath: '/', '/history', '/admin', '/privacy'. */
import { useSyncExternalStore } from 'react';

export type Route = 'game' | 'history' | 'admin' | 'privacy';

const listeners = new Set<() => void>();

export function routeFromPath(path: string): Route {
  if (path.startsWith('/history')) return 'history';
  if (path.startsWith('/admin')) return 'admin';
  if (path.startsWith('/privacy')) return 'privacy';
  return 'game';
}

export function pathFor(route: Route): string {
  return route === 'game' ? '/' : `/${route}`;
}

function current(): Route {
  return routeFromPath(typeof location !== 'undefined' ? location.pathname : '/');
}

export function navigate(route: Route): void {
  if (typeof history === 'undefined') return;
  if (current() !== route) history.pushState(null, '', pathFor(route));
  listeners.forEach((l) => l());
}

if (typeof window !== 'undefined') window.addEventListener('popstate', () => listeners.forEach((l) => l()));

export function useRoute(): Route {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    current,
    () => 'game' as Route,
  );
}
