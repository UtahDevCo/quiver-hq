import { readStored, writeStored } from '@/lib/storage.ts';

export interface LastPlayed {
  songId: string;
  bar: number;
}

/** Kept per account, so signing out never leaves a private song on the screen. */
const key = (account: string | null) => `last-played:${account ?? 'visitor'}`;
const barKey = (songId: string) => `bar:${songId}`;

export function readLastPlayed(account: string | null): LastPlayed | null {
  return readStored<LastPlayed | null>(key(account), null);
}

export function saveLastPlayed(account: string | null, songId: string, bar: number): void {
  writeStored(key(account), { songId, bar });
  writeStored(barKey(songId), bar);
}

export function readLastBar(songId: string): number {
  return readStored(barKey(songId), 0);
}
