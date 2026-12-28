import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, getPrintedMusic, getPrintedPage, type PrintedMusic } from '@/api/client.ts';

/** The printed pages and where the bars are on them. Pages are fetched when they're first shown. */
export function usePrinted(songId: string) {
  const [music, setMusic] = useState<PrintedMusic | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'none' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const pages = useRef(new Map<number, Promise<string>>());
  useEffect(() => {
    let live = true;
    setState('loading');
    getPrintedMusic(songId)
      .then((m) => {
        if (!live) return;
        setMusic(m);
        setState('ready');
      })
      .catch((e: Error) => live && setState(e instanceof ApiError && e.status === 404 ? 'none' : 'failed'));
    return () => {
      live = false;
    };
  }, [songId, attempt]);
  useEffect(() => {
    const opened = pages.current;
    return () => {
      opened.forEach((url) => void url.then(URL.revokeObjectURL).catch(() => undefined));
      opened.clear();
    };
  }, [songId]);
  const pageUrl = useCallback(
    (page: number) => {
      const known = pages.current.get(page);
      if (known) return known;
      const url = getPrintedPage(songId, page).then((blob) => URL.createObjectURL(blob));
      pages.current.set(page, url);
      url.catch(() => pages.current.delete(page));
      return url;
    },
    [songId],
  );
  return { music, state, pageUrl, retry: () => setAttempt((n) => n + 1) };
}

export type Printed = ReturnType<typeof usePrinted>;
