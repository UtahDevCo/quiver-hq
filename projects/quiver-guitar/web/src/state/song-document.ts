import { useCallback, useEffect, useRef, useState } from 'react';
import { decryptSharePayload, type SongAST } from '@music-core';
import { ApiError, getShare, getSong, updateSong } from '@/api/client.ts';

const SAVE_DELAY_MS = 700;

export type LoadState = 'loading' | 'ready' | 'missing' | 'failed';

export interface SongDocument {
  song: SongAST | null;
  load: LoadState;
  saveError: string | null;
  /** True after a visitor changes something that has nowhere to be saved. */
  changedForVisit: boolean;
  /** Shows the change at once and saves it shortly after. Visitors and shared links keep it for this visit only. */
  update: (next: SongAST) => void;
  /** Swaps in a copy the server already has. */
  replace: (next: SongAST) => void;
  /** Resolves when every pending change is saved. */
  flush: () => Promise<void>;
  reload: () => Promise<void>;
}

export function useSongDocument(source: { songId?: string; token?: string }, canSave: boolean, enabled: boolean): SongDocument {
  const [song, setSong] = useState<SongAST | null>(null);
  const [load, setLoad] = useState<LoadState>('loading');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [changedForVisit, setChangedForVisit] = useState(false);
  const pending = useRef<SongAST | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const { songId, token } = source;

  const reload = useCallback(async () => {
    try {
      const next = token ? await loadShared(token) : await getSong(songId!);
      setSong(next);
      setLoad('ready');
    } catch (err) {
      setLoad(err instanceof ApiError && err.status === 404 ? 'missing' : 'failed');
    }
  }, [songId, token]);

  useEffect(() => {
    if (!enabled) return;
    setLoad('loading');
    void reload();
  }, [enabled, reload, canSave]);

  const flush = useCallback((): Promise<void> => {
    window.clearTimeout(timer.current);
    chain.current = chain.current.then(async () => {
      const next = pending.current;
      if (!next) return;
      pending.current = null;
      try {
        await updateSong(next);
        setSaveError(null);
      } catch (err) {
        pending.current ??= next;
        setSaveError(err instanceof Error ? err.message : 'Your change is not saved yet.');
        throw err;
      }
    });
    const result = chain.current;
    chain.current = result.catch(() => undefined);
    return result;
  }, []);

  const update = useCallback(
    (next: SongAST) => {
      setSong(next);
      if (!canSave) {
        setChangedForVisit(true);
        return;
      }
      pending.current = next;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush().catch(() => undefined), SAVE_DELAY_MS);
    },
    [canSave, flush],
  );

  useEffect(() => {
    const save = () => void flush().catch(() => undefined);
    const warn = (e: BeforeUnloadEvent) => {
      if (!pending.current) return;
      save();
      e.preventDefault();
    };
    window.addEventListener('online', save);
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('online', save);
      window.removeEventListener('beforeunload', warn);
      save();
    };
  }, [flush]);

  const replace = useCallback((next: SongAST) => {
    pending.current = null;
    window.clearTimeout(timer.current);
    setSong(next);
    setLoad('ready');
  }, []);

  return { song, load, saveError, changedForVisit, update, replace, flush, reload };
}

async function loadShared(token: string): Promise<SongAST> {
  const share = await getShare(token);
  if (share.mode !== 'e2ee') {
    if (!share.payloadJson) throw new Error('This link has no song in it.');
    return JSON.parse(share.payloadJson) as SongAST;
  }
  const key = new URLSearchParams(window.location.hash.slice(1)).get('key');
  if (!key || !share.encryptedBlob) throw new ApiError(404, undefined, 'This link is missing its key.');
  const blob = JSON.parse(share.encryptedBlob) as { ciphertext: string; iv: string };
  return decryptSharePayload(blob.ciphertext, blob.iv, key);
}
