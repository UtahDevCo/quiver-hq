import type { SongAST } from '@music-core';
import { renameSong, type SongNames } from '@/api/client.ts';
import { useSession } from './session.tsx';
import type { SongDocument } from './song-document.ts';

export function useRename() {
  const { reloadSongs } = useSession();
  return async (id: string, names: SongNames): Promise<SongAST> => {
    const saved = await renameSong(id, names);
    await reloadSongs();
    return saved;
  };
}

/** For a song that is open: saves pending edits first, so neither change overwrites the other. */
export function useRenameOpen(doc: SongDocument) {
  const rename = useRename();
  return async (id: string, names: SongNames): Promise<void> => {
    await doc.flush();
    doc.replace(await rename(id, names));
  };
}
