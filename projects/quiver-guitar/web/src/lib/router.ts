import { useSyncExternalStore } from 'react';

export type SongScreen = 'studio' | 'original' | 'campfire' | 'chords' | 'changes' | 'words' | 'fix';

export type Route =
  | { name: 'songs' }
  | { name: 'add' }
  | { name: 'downloads' }
  | { name: 'singalongs'; folderId: string | null }
  | { name: 'singalong'; code: string; at: number | null }
  | { name: 'account'; returnTo: string }
  | { name: 'song'; songId: string; screen: SongScreen }
  | { name: 'shared'; token: string; screen: SongScreen };

const SONG_SCREENS: Record<string, SongScreen> = {
  original: 'original',
  campfire: 'campfire',
  chords: 'chords',
  changes: 'changes',
  words: 'words',
  fix: 'fix',
};

/** Shared links never reach the uploader's original, and have no song to add chords to. */
const SHARED_SCREENS: Record<string, SongScreen> = { campfire: 'campfire', changes: 'changes' };

function safeReturnPath(raw: string | null): string {
  return raw && raw.startsWith('/') && !raw.startsWith('//') ? raw : '/';
}

export function parseRoute(pathname: string, search = ''): Route {
  const [head, id, screen] = pathname.split('/').filter(Boolean);
  if (head === 'add') return { name: 'add' };
  if (head === 'downloads') return { name: 'downloads' };
  if (head === 'singalongs') return { name: 'singalongs', folderId: new URLSearchParams(search).get('folder') };
  if (head === 'c' && id) {
    const number = Number(screen);
    return { name: 'singalong', code: id.toLowerCase(), at: Number.isInteger(number) && number > 0 ? number - 1 : null };
  }
  if (head === 'account') {
    return { name: 'account', returnTo: safeReturnPath(new URLSearchParams(search).get('return')) };
  }
  if (head === 'songs' && id) {
    return { name: 'song', songId: decodeURIComponent(id), screen: SONG_SCREENS[screen] ?? 'studio' };
  }
  if (head === 's' && id) {
    return { name: 'shared', token: decodeURIComponent(id), screen: SHARED_SCREENS[screen] ?? 'studio' };
  }
  return { name: 'songs' };
}

export function needsAccount(route: Route): boolean {
  return route.name === 'add' || route.name === 'singalongs' || (route.name === 'song' && ['original', 'words', 'fix'].includes(route.screen));
}

/** Where Back goes from Account. Signed out, a page that needs an account would send the visitor straight back. */
export function backFromAccount(returnTo: string, signedIn: boolean): string {
  const route = parseRoute(returnTo.split(/[?#]/)[0]);
  if (signedIn || !needsAccount(route)) return returnTo;
  return route.name === 'song' ? songPath(route.songId) : '/';
}

export function songPath(songId: string, screen: SongScreen = 'studio'): string {
  const base = `/songs/${encodeURIComponent(songId)}`;
  return screen === 'studio' ? base : `${base}/${screen}`;
}

export function sharedPath(token: string, screen: SongScreen = 'studio'): string {
  const base = `/s/${encodeURIComponent(token)}`;
  return `${screen === 'studio' ? base : `${base}/${screen}`}${window.location.hash}`;
}

/** Singalong links count songs from 1. */
export function singalongPath(code: string, at?: number): string {
  return at === undefined ? `/c/${code}` : `/c/${code}/${at + 1}`;
}

/** These work from the copy on this device, so they can't wait for sign-in to be checked. */
export function worksOffline(route: Route): boolean {
  return route.name === 'singalong' || route.name === 'downloads';
}

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export function navigate(path: string, options?: { replace?: boolean }): void {
  if (options?.replace) window.history.replaceState(null, '', path);
  else window.history.pushState(null, '', path);
  notify();
}

export function openAccount(options?: { replace?: boolean }): void {
  const here = window.location.pathname + window.location.hash;
  navigate(`/account?return=${encodeURIComponent(here)}`, options);
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  window.addEventListener('popstate', cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener('popstate', cb);
  };
}

export function useLocationKey(): string {
  return useSyncExternalStore(subscribe, () => window.location.pathname + window.location.search);
}
