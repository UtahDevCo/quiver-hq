import { useMemo, useState } from 'react';
import type { SongSummary } from '@music-core';
import { listSongs } from '@/api/client.ts';
import { navigate, openAccount, songPath } from '@/lib/router.ts';
import { PHONE, useMedia } from '@/lib/use-media.ts';
import { readLastPlayed } from '@/state/last-played.ts';
import { useSession } from '@/state/session.tsx';
import { Link } from '@/ui/link.tsx';
import { Message } from '@/ui/message.tsx';
import { ProgressStrip } from '@/ui/progress-strip.tsx';
import { FolderNav, type Collection } from './songs/folder-nav.tsx';
import { PhoneSongs } from './songs/phone-songs.tsx';
import { SongTable } from './songs/song-table.tsx';
import { useSongSearch } from './songs/use-song-search.ts';

const FIRST_SONG = 'amazing-grace';

export interface Resume {
  song: SongSummary;
  hint: string;
  action: string;
}

function useResume(songs: SongSummary[]): Resume | null {
  const { signedIn, email } = useSession();
  return useMemo(() => {
    const last = readLastPlayed(email);
    const song = songs.find((s) => s.id === last?.songId);
    if (song && last) return { song, hint: `You stopped at bar ${last.bar + 1}`, action: 'Keep playing' };
    const first = songs.find((s) => s.id === FIRST_SONG) ?? songs[0];
    if (!first) return null;
    return { song: first, hint: signedIn ? 'Start here' : 'Try a song now, no account needed', action: 'Play' };
  }, [songs, signedIn, email]);
}

export function SongsScreen() {
  const session = useSession();
  const { signedIn, songs, songsFailed, library } = session;
  const phone = useMedia(PHONE);
  const [collection, setCollection] = useState<Collection>('all');
  const [query, setQuery] = useState('');
  const all = songs ?? [];
  const found = useSongSearch(all, query, listSongs);
  const resume = useResume(all);

  const shown = found.filter((s) => {
    if (collection === 'all' || query) return true;
    if (collection === 'favorites') return library.favoriteSongIds.includes(s.id);
    return library.folders.find((f) => f.id === collection)?.songIds.includes(s.id) ?? false;
  });

  const empty = songsFailed ? (
    navigator.onLine ? (
      <Message title="Your songs didn’t load" action="Try again" onAction={() => void session.reloadSongs()}>
        Check your connection, then try again.
      </Message>
    ) : (
      <Message title="You’re offline" action="Open downloads" onAction={() => navigate('/downloads')}>
        Your library needs a connection. Songs you’ve saved still work.
      </Message>
    )
  ) : songs === null ? (
    <p>Loading</p>
  ) : query ? (
    <Message kind="empty" title={`Nothing matches “${query}”`} action="Clear search" onAction={() => setQuery('')}>
      Try part of a title, an artist or a line of the lyrics.
    </Message>
  ) : collection === 'favorites' ? (
    <Message kind="empty" title="No favorites yet" action="Browse songs" onAction={() => setCollection('all')}>
      Tap the star next to a song to keep it here.
    </Message>
  ) : (
    <Message kind="empty" title="This folder is empty" action="Browse songs" onAction={() => setCollection('all')}>
      Open any song’s folder menu to add it.
    </Message>
  );

  const search = (
    <input
      type="search"
      aria-label="Search songs, artists, lyrics"
      placeholder="Search songs, artists, lyrics"
      value={query}
      onChange={(e) => setQuery(e.target.value)}
      className="h-12 w-full min-w-0 flex-1 bg-white px-[18px] text-navy"
    />
  );

  if (phone) {
    return (
      <PhoneSongs
        search={search}
        songs={shown}
        empty={shown.length === 0 ? empty : null}
        resume={resume}
        collection={collection}
        onCollection={(next) => {
          setQuery('');
          setCollection(next);
        }}
      />
    );
  }
  return (
    <div className="flex h-dvh flex-col">
      <header className="flex min-h-19 shrink-0 items-center gap-6 bg-red px-6 text-white">
        <h1 className="type-title text-[32px]">Quiver</h1>
        {search}
        {signedIn && (
          <Link href="/add" className="flex h-12 shrink-0 items-center bg-navy px-[22px] font-extrabold">
            Add songs
          </Link>
        )}
        <Link href="/downloads" className="flex min-h-12 shrink-0 items-center font-semibold">
          Downloads
        </Link>
        {signedIn ? (
          <Link href="/account" className="flex min-h-12 shrink-0 items-center font-semibold">
            Account
          </Link>
        ) : (
          <button type="button" onClick={() => openAccount()} className="min-h-12 shrink-0 font-semibold">
            Sign in
          </button>
        )}
      </header>
      <ProgressStrip />
      <div className="flex min-h-0 flex-1 max-lg:flex-col">
        <FolderNav
          collection={query ? null : collection}
          onChange={(next) => {
            setQuery('');
            setCollection(next);
          }}
        />
        <main className="min-w-0 flex-1 overflow-y-auto px-8 py-6 max-lg:px-6">
          {resume && !query && (
            <div className="mb-3.5 flex min-h-[82px] flex-wrap items-center gap-x-6 bg-navy px-6 py-3 text-white">
              <h2 className="type-title text-page">{resume.song.title}</h2>
              <span>{resume.hint}</span>
              <button type="button" onClick={() => navigate(songPath(resume.song.id))} className="btn-main ml-auto min-h-12">
                {resume.action}
              </button>
            </div>
          )}
          {shown.length > 0 ? <SongTable key={`${collection}:${query}`} songs={shown} /> : <div className="max-w-xl pt-2">{empty}</div>}
        </main>
      </div>
    </div>
  );
}
