import { describe, expect, it } from 'vitest';
import { routeFromPath } from '../../src/hosted/router';

describe('private dashboard routing', () => {
  const bookmark = '/owner/0123456789abcdef0123456789abcdef';

  it('requires the exact path from the owner session and rejects legacy or partial matches', () => {
    expect(routeFromPath(bookmark)).toBe('not_found');
    expect(routeFromPath(bookmark, null)).toBe('not_found');
    expect(routeFromPath(bookmark, bookmark)).toBe('admin');
    for (const path of ['/admin', '/admin/settings', `${bookmark}/`, `${bookmark}/settings`, '/owner/guess']) {
      expect(routeFromPath(path, bookmark)).toBe('not_found');
    }
  });

  it('keeps public navigation available without exposing an owner route', () => {
    expect(routeFromPath('/')).toBe('game');
    expect(routeFromPath('/history')).toBe('history');
    expect(routeFromPath('/privacy')).toBe('privacy');
  });
});
