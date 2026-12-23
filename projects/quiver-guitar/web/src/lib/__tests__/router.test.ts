import { describe, expect, it } from 'vitest';
import { backFromAccount, parseRoute } from '../router.ts';

describe('parseRoute', () => {
  it('never lets a shared link reach the original', () => {
    expect(parseRoute('/s/abc/original')).toEqual({ name: 'shared', token: 'abc', screen: 'studio' });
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
