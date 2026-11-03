/** Public screens plus an exact owner route supplied only by the signed-in owner's session response. */
import { useSyncExternalStore } from 'react';

export type PublicRoute = 'game' | 'history' | 'privacy' | 'lobby';
export type Route = PublicRoute | 'admin' | 'not_found';

const listeners = new Set<() => void>();

export function routeFromPath(path: string, adminPath: string | null = null): Route {
  if (path === '/') return 'game';
  if (path === '/history') return 'history';
  if (path === '/privacy') return 'privacy';
  if (path === '/lobby') return 'lobby';
  if (adminPath && path === adminPath) return 'admin';
  return 'not_found';
}

export function pathFor(route: PublicRoute): string {
  return route === 'game' ? '/' : `/${route}`;
}

function current(adminPath: string | null = null): Route {
  return routeFromPath(typeof location !== 'undefined' ? location.pathname : '/', adminPath);
}

export function navigate(route: PublicRoute): void {
  if (typeof history === 'undefined') return;
  if (current() !== route) history.pushState(null, '', pathFor(route));
  listeners.forEach((l) => l());
}

if (typeof window !== 'undefined') window.addEventListener('popstate', () => listeners.forEach((l) => l()));

export function useRoute(adminPath: string | null = null): Route {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current(adminPath),
    () => 'game' as Route,
  );
}

