import { useCallback, useEffect, useState } from 'react';
import { fetchPrivateFile, getSongSourceInfo, type SourceInfoResponse } from '@/api/client.ts';

export type PdfState = 'loading' | 'none' | 'ready' | 'failed';

/** The original belongs to one account, so it is fetched with their sign-in and shown from memory. */
export function useOriginalPdf(songId: string) {
  const [state, setState] = useState<PdfState>('loading');
  const [info, setInfo] = useState<SourceInfoResponse | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    let created: string | null = null;
    const load = async () => {
      setState('loading');
      const next = await getSongSourceInfo(songId);
      if (!live) return;
      setInfo(next);
      // Songs added as JSON, MusicXML or Guitar Pro keep that file as their source. There's no page to show.
      if (!next.available || next.kind !== 'pdf') return setState('none');
      const blob = await fetchPrivateFile(`/api/songs/${encodeURIComponent(songId)}/source`);
      if (!live) return;
      created = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
      setUrl(created);
      setState('ready');
    };
    load().catch(() => live && setState('failed'));
    return () => {
      live = false;
      if (created) URL.revokeObjectURL(created);
      setUrl(null);
    };
  }, [songId, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const pages = info?.startPage && info.endPage ? info.endPage - info.startPage + 1 : (info?.pageCount ?? 1);
  return { state, url, pages, filename: info?.filename ?? 'original.pdf', reload };
}
