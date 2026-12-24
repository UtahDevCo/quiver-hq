import { describe, expect, it } from 'vitest';
import { backFromAccount, parseRoute, singalongPath } from '../router.ts';

describe('parseRoute', () => {
  it('never lets a shared link reach the original', () => {
    expect(parseRoute('/s/abc/original')).toEqual({ name: 'shared', token: 'abc', screen: 'studio' });
  });

  it('counts the songs in a singalong link from 1', () => {
    expect(parseRoute('/c/K7M2PQ9X')).toEqual({ name: 'singalong', code: 'k7m2pq9x', at: null });
    expect(parseRoute(singalongPath('k7m2pq9x', 0))).toEqual({ name: 'singalong', code: 'k7m2pq9x', at: 0 });
  });

  it('returns from Account only to a page on this site', () => {
    expect(parseRoute('/account', '?return=//evil.example')).toEqual({ name: 'account', returnTo: '/' });
    expect(parseRoute('/account', '?return=%2Fsongs%2Fx')).toEqual({ name: 'account', returnTo: '/songs/x' });
  });
});

describe('backFromAccount', () => {
  it('never sends a signed-out visitor to a page that asks them to sign in again', () => {
    expect(backFromAccount('/songs/abide-with-me/original', false)).toBe('/songs/abide-with-me');
    expect(backFromAccount('/add', false)).toBe('/');
  });

  it('otherwise goes back to where they were', () => {
    expect(backFromAccount('/songs/abide-with-me/original', true)).toBe('/songs/abide-with-me/original');
    expect(backFromAccount('/s/abc/campfire#k=1', false)).toBe('/s/abc/campfire#k=1');
  });
});
