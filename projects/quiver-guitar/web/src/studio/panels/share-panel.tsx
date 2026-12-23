import { useEffect, useState } from 'react';
import { encryptSharePayload, sanitizeSongForShare, type SongAST } from '@music-core';
import { createShare, listSongShares, revokeShare, type SongShare } from '@/api/client.ts';
import { Message } from '@/ui/message.tsx';

interface SharePanelProps {
  song: SongAST;
  flush: () => Promise<void>;
}

type Status = 'idle' | 'working' | 'copied' | 'manual';

export function SharePanel({ song, flush }: SharePanelProps) {
  const [encrypt, setEncrypt] = useState(false);
  const [status, setStatus] = useState<Status>('idle');
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shares, setShares] = useState<SongShare[]>([]);

  const refresh = () =>
    listSongShares(song.id)
      .then((s) => setShares(s ?? []))
      .catch(() => undefined);
  useEffect(() => void refresh(), [song.id]);

  const makeLink = async (): Promise<string> => {
    await flush();
    const { origin } = window.location;
    if (!encrypt) {
      const share = await createShare({ songId: song.id, mode: 'unlisted' });
      return `${origin}${share.shareUrl}`;
    }
    const { ciphertext, iv, keyFragment } = await encryptSharePayload(sanitizeSongForShare(song));
    const share = await createShare({ songId: song.id, mode: 'e2ee', encryptedBlob: JSON.stringify({ ciphertext, iv }) });
    return `${origin}${share.shareUrl}#key=${keyFragment}`;
  };

  const copy = async () => {
    setStatus('working');
    setError(null);
    try {
      const url = await makeLink();
      setLink(url);
      void refresh();
      await navigator.clipboard.writeText(url).then(
        () => setStatus('copied'),
        () => setStatus('manual'),
      );
    } catch (e) {
      setStatus('idle');
      setError((e as Error).message);
    }
  };

  const turnOff = async (id: string) => {
    try {
      await revokeShare(id);
      setShares((all) => all.filter((s) => s.id !== id));
      if (link?.includes(id)) setLink(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      <p className="mb-4 leading-snug">
        It shares the notes, chords and words. Your PDF and recording stay private to you.
      </p>
      <label className="mb-4 flex min-h-11 items-center gap-3 font-semibold">
        <input type="checkbox" className="tick shrink-0" checked={encrypt} onChange={(e) => setEncrypt(e.target.checked)} />
        Encrypt it, so only people with the link can read it
      </label>
      <button type="button" onClick={() => void copy()} disabled={status === 'working'} className="btn-second w-full">
        {status === 'working' ? 'Making a link' : 'Copy link'}
      </button>
      <p role="status" className="mt-3 font-bold">
        {status === 'copied' && 'Link copied.'}
        {status === 'manual' && 'Copy this link:'}
      </p>
      {link && (
        <input readOnly aria-label="Link" value={link} onFocus={(e) => e.target.select()} className="field mt-1.5 w-full" />
      )}
      {error && (
        <div className="mt-4">
          <Message title="That link didn’t work">{error}</Message>
        </div>
      )}
      {shares.length > 0 && (
        <section className="mt-6">
          <h3 className="mb-2 text-row font-black">Links you’ve shared</h3>
          {shares.map((s) => (
            <div key={s.id} className="flex min-h-14 items-center justify-between gap-3 border-t-2 border-navy">
              <span>
                {new Date(s.createdAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}
                {s.mode === 'e2ee' && ', encrypted'}
              </span>
              <button type="button" onClick={() => void turnOff(s.id)} className="btn-quiet">
                Turn off
              </button>
            </div>
          ))}
        </section>
      )}
    </>
  );
}
