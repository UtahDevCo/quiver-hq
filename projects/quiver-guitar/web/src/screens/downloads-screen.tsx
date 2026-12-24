import { useEffect, useState } from 'react';
import { plural } from '@/lib/music-text.ts';
import { singalongPath } from '@/lib/router.ts';
import { canSaveOffline } from '@/offline/app-cache.ts';
import { deleteDownload, listDownloads, type Download } from '@/offline/downloads.ts';
import { dateLabel, sizeLabel } from '@/offline/keep-for.ts';
import { HeaderBar } from '@/ui/header-bar.tsx';
import { Link } from '@/ui/link.tsx';
import { Message } from '@/ui/message.tsx';

export function DownloadsScreen() {
  const [downloads, setDownloads] = useState<Download[] | null>(null);
  const [error, setError] = useState(false);
  const refresh = () =>
    (canSaveOffline ? listDownloads() : Promise.resolve([])).then(setDownloads).catch(() => {
      setDownloads([]);
      setError(true);
    });
  useEffect(() => void refresh(), []);
  const remove = async (codes: string[]) => {
    try {
      for (const code of codes) await deleteDownload(code);
    } catch {
      setError(true);
    }
    await refresh();
  };
  const total = (downloads ?? []).reduce((n, d) => n + d.bytes, 0);
  return (
    <div className="flex min-h-dvh flex-col">
      <HeaderBar back={{ href: '/', label: 'Songs' }} title="Downloads" />
      <main className="w-full max-w-[1040px] px-8 py-6 max-sm:px-[18px]">
        {error && (
          <div className="mb-5 max-w-xl">
            <Message title="Your downloads didn’t load">Close this tab, open Quiver again and try once more.</Message>
          </div>
        )}
        {downloads === null && <p role="status">Loading</p>}
        {downloads?.length === 0 && !error && (
          <div className="max-w-xl">
            <Message kind="empty" title="Nothing saved on this device">
              {canSaveOffline
                ? 'Open a singalong link and choose how long to keep it. It then works without a signal.'
                : 'This browser can’t save songs. A private window is the usual reason.'}
            </Message>
          </div>
        )}
        {downloads && downloads.length > 0 && (
          <>
            <p className="mb-4 text-[18px] leading-snug">These work without a signal. They take up {sizeLabel(total)}, plus a small copy of the app.</p>
            <ul className="border-t-3 border-navy">
              {downloads.map((d) => (
                <li key={d.code} className="flex min-h-[80px] flex-wrap items-center gap-x-6 border-b border-line py-2">
                  <Link href={singalongPath(d.code)} className="min-w-0 flex-1 basis-[220px] py-2">
                    <b className="block text-row leading-tight font-extrabold">{d.set.title}</b>
                    <span className="leading-snug">
                      {plural(d.set.songs.length, 'song')}, {sizeLabel(d.bytes)}. Kept until {dateLabel(d.keptUntil)}
                    </span>
                  </Link>
                  <button type="button" aria-label={`Delete ${d.set.title}`} onClick={() => void remove([d.code])} className="btn-quiet">
                    Delete
                  </button>
                </li>
              ))}
            </ul>
            {downloads.length > 1 && (
              <button type="button" onClick={() => void remove(downloads.map((d) => d.code))} className="btn-quiet mt-3">
                Delete all
              </button>
            )}
          </>
        )}
      </main>
    </div>
  );
}
