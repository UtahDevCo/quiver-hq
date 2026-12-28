import { lazy, useEffect, useMemo } from 'react';
import type { SongScreen as Screen } from '@/lib/router.ts';
import { navigate } from '@/lib/router.ts';
import { barCount } from '@/lib/song-shape.ts';
import { useSession } from '@/state/session.tsx';
import { useSongDocument } from '@/state/song-document.ts';
import { StudioScreen } from '@/studio/studio-screen.tsx';
import { HeaderBar } from '@/ui/header-bar.tsx';
import { Loading } from '@/ui/loading.tsx';
import { Message } from '@/ui/message.tsx';
import { CampfireScreen } from './campfire-screen.tsx';
import { ChordChangesScreen } from './chord-changes-screen.tsx';
import { ChordFinderScreen } from './chord-finder-screen.tsx';
import { OriginalScreen } from './original-screen.tsx';

const FixScreen = lazy(() => import('./fix-screen.tsx').then((m) => ({ default: m.FixScreen })));
const WordsScreen = lazy(() => import('./words-screen.tsx').then((m) => ({ default: m.WordsScreen })));

interface SongScreenProps {
  songId?: string;
  token?: string;
  screen: Screen;
}

export function SongScreen({ songId, token, screen }: SongScreenProps) {
  const { signedIn } = useSession();
  const source = useMemo(() => ({ songId, token }), [songId, token]);
  const doc = useSongDocument(source, signedIn && !token, true);
  const { song, load } = doc;

  useEffect(() => {
    document.title = song ? `${song.title} | Quiver` : 'Quiver';
    return () => {
      document.title = 'Quiver';
    };
  }, [song?.title]);

  if (!song && load === 'loading') return <Loading />;
  if (!song) {
    return (
      <>
        <HeaderBar back={{ href: '/', label: 'Songs' }} title="Quiver" />
        <main className="max-w-xl p-6">
          {load === 'missing' ? (
            <Message title={token ? 'This link doesn’t work any more' : 'We can’t find that song'} action="Browse songs" onAction={() => navigate('/')}>
              {token
                ? 'Whoever shared it may have turned it off. Check that you copied the whole link.'
                : 'It may have been deleted, or it belongs to another account.'}
            </Message>
          ) : (
            <Message title="This song didn’t load" action="Try again" onAction={() => void doc.reload()}>
              Check your connection, then try again.
            </Message>
          )}
        </main>
      </>
    );
  }
  // Pages split from a songbook have no notes until they're transcribed.
  if (barCount(song) === 0 && signedIn && !token) return <OriginalScreen doc={doc} song={song} />;
  switch (screen) {
    case 'campfire':
      return <CampfireScreen song={song} token={token} />;
    case 'changes':
      return <ChordChangesScreen song={song} token={token} />;
    case 'chords':
      return <ChordFinderScreen song={song} />;
    case 'words':
      return <WordsScreen doc={doc} song={song} />;
    case 'fix':
      return <FixScreen doc={doc} song={song} />;
    case 'original':
      return <OriginalScreen doc={doc} song={song} />;
    default:
      return <StudioScreen doc={doc} song={song} token={token} />;
  }
}
