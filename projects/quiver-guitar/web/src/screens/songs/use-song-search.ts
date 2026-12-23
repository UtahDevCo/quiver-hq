import { useEffect, useState } from 'react';
import type { SongSummary } from '@music-core';

const SEARCH_DELAY_MS = 200;

/** Titles and artists match at once. Lyrics live on the server, so those results join a moment later. */
export function useSongSearch(
  songs: SongSummary[],
  query: string,
  searchServer: (q: string) => Promise<SongSummary[]>,
): SongSummary[] {
  const [remote, setRemote] = useState<{ query: string; ids: Set<string> } | null>(null);
  const wanted = query.trim().toLowerCase();
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const timer = setTimeout(() => {
      searchServer(wanted)
        .then((hits) => live && setRemote({ query: wanted, ids: new Set((hits ?? []).map((h) => h.id)) }))
        .catch(() => undefined);
    }, SEARCH_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [wanted, searchServer]);
  if (!wanted) return songs;
  return songs.filter(
    (s) =>
      `${s.title} ${s.artist}`.toLowerCase().includes(wanted) || (remote?.query === wanted && remote.ids.has(s.id)),
  );
}
