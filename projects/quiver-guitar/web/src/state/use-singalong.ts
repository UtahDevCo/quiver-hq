import { useCallback, useEffect, useState } from 'react';
import { ApiError, getSingalong, type Singalong } from '@/api/client.ts';
import { canSaveOffline } from '@/offline/app-cache.ts';
import { deleteDownload, readDownload, refreshDownload, saveDownload, type Download } from '@/offline/downloads.ts';
import type { KeepFor } from '@/offline/keep-for.ts';
import type { LoadState } from './song-document.ts';

/** A shared set of songs. The copy on this device shows first, then the owner's latest if there's a connection. */
export function useSingalong(code: string) {
  const [set, setSet] = useState<Singalong | null>(null);
  const [download, setDownload] = useState<Download | null>(null);
  const [load, setLoad] = useState<LoadState>('loading');

  const reload = useCallback(async () => {
    const saved = canSaveOffline ? await readDownload(code).catch(() => null) : null;
    if (saved) {
      setDownload(saved);
      setSet(saved.set);
      setLoad('ready');
    }
    try {
      const latest = await getSingalong(code);
      setSet(latest);
      setLoad('ready');
      if (saved && latest.updatedAt !== saved.set.updatedAt) setDownload(await refreshDownload(saved, latest));
    } catch (err) {
      if (!saved) setLoad(err instanceof ApiError && err.status === 404 ? 'missing' : 'failed');
    }
  }, [code]);
  useEffect(() => void reload(), [reload]);

  const save = async (choice: KeepFor) => {
    if (set) setDownload(await saveDownload(set, choice));
  };
  const remove = async () => {
    await deleteDownload(code);
    setDownload(null);
  };
  return { set, load, download, reload, save, remove };
}

export type SingalongDocument = ReturnType<typeof useSingalong>;
