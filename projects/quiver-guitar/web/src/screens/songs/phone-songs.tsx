import type { ReactNode } from 'react';
import type { SongSummary } from '@music-core';
import { pretty } from '@/lib/music-text.ts';
import { navigate, openAccount, songPath } from '@/lib/router.ts';
import { useSession } from '@/state/session.tsx';
import { Link } from '@/ui/link.tsx';
import { ProgressStrip } from '@/ui/progress-strip.tsx';
import type { Resume } from '../songs-screen.tsx';
import type { Collection } from './folder-nav.tsx';
import { StarButton } from './song-table.tsx';

interface PhoneSongsProps {
  search: ReactNode;
  songs: SongSummary[];
  empty: ReactNode;
  resume: Resume | null;
  collection: Collection;
  onCollection: (next: Collection) => void;
}

export function PhoneSongs({ search, songs, empty, resume, collection, onCollection }: PhoneSongsProps) {
  const { signedIn, songs: all, library } = useSession();
  const strip = [
    { id: 'all', label: `All ${all?.length ?? ''}` },
    { id: 'favorites', label: 'Favorites' },
    ...library.folders.map((f) => ({ id: f.id, label: f.name })),
  ];
  return (
    <div className="flex h-dvh flex-col">
      <header className="shrink-0 bg-red px-[18px] pt-2 pb-3.5 text-white">
        <div className="flex min-h-12 items-center justify-between">
          <h1 className="type-title text-[28px]">Quiver</h1>
          <Link href="/downloads" className="mr-5 ml-auto flex min-h-12 items-center font-semibold">
            Downloads
          </Link>
          {signedIn ? (
            <Link href="/account" className="flex min-h-12 items-center font-semibold">
              Account
            </Link>
          ) : (
            <button type="button" onClick={() => openAccount()} className="min-h-12 font-semibold">
              Sign in
            </button>
          )}
        </div>
        {search}
      </header>
      <ProgressStrip />
      {signedIn && (
        <nav aria-label="Song folders" className="flex shrink-0 overflow-x-auto bg-blue no-scrollbar">
          {strip.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={collection === f.id}
              onClick={() => onCollection(f.id)}
              className={`min-h-[52px] shrink-0 px-4 font-bold whitespace-nowrap ${collection === f.id ? 'bg-navy text-white' : ''}`}
            >
              {f.label}
            </button>
          ))}
          <Link href="/singalongs" className="flex min-h-[52px] shrink-0 items-center px-4 font-bold whitespace-nowrap underline underline-offset-4">
            Singalongs
          </Link>
        </nav>
      )}
      <main className="min-h-0 flex-1 overflow-y-auto px-[18px]">
        {empty && <div className="py-[18px]">{empty}</div>}
        {songs.map((s) => (
          <div key={s.id} className="flex min-h-[72px] items-center border-b border-line">
            <Link href={songPath(s.id)} className="min-w-0 flex-1 py-3">
              <b className="block text-[20px] leading-tight font-extrabold">{s.title}</b>
              <span className="leading-snug">
                {s.artist}
                {s.keySignature && `, key of ${pretty(s.keySignature)}`}
              </span>
            </Link>
            {signedIn && <StarButton song={s} />}
          </div>
        ))}
        {!signedIn && songs.length > 0 && (
          <p className="py-5 leading-normal">
            Every song here is free to play.{' '}
            <button type="button" onClick={() => openAccount()} className="min-h-11 font-bold underline underline-offset-4">
              Sign in
            </button>{' '}
            to add your own and keep favorites and folders.
          </p>
        )}
      </main>
      <footer className="flex h-dock-phone shrink-0 bg-navy text-white">
        {resume && (
          <button type="button" onClick={() => navigate(songPath(resume.song.id))} className="min-w-0 flex-1 px-[18px] text-left leading-tight">
            <b className="block truncate text-[20px] font-black">{resume.song.title}</b>
            {resume.hint}
          </button>
        )}
        {signedIn && (
          <Link href="/add" className="flex w-[132px] shrink-0 items-center justify-center bg-red text-[18px] font-extrabold">
            Add songs
          </Link>
        )}
      </footer>
    </div>
  );
}
