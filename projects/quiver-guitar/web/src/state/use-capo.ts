import { useCallback, useState } from 'react';
import type { SongAST } from '@music-core';
import { readStored, writeStored } from '@/lib/storage.ts';

/** The player's own capo for a song. The file keeps the capo it was written with. */
export function useCapo(song: SongAST): [number, (capo: number) => void] {
  const key = `capo:${song.id}`;
  const [capo, setCapo] = useState(() => readStored(key, song.capo));
  const update = useCallback(
    (next: number) => {
      setCapo(next);
      writeStored(key, next === song.capo ? undefined : next);
    },
    [key, song.capo],
  );
  return [capo, update];
}
