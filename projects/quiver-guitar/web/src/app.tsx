import { useEffect, useMemo } from 'react';
import { needsAccount, openAccount, parseRoute, useLocationKey } from '@/lib/router.ts';
import { AccountScreen } from '@/screens/account-screen.tsx';
import { AddSongsScreen } from '@/screens/add-songs-screen.tsx';
import { SongScreen } from '@/screens/song-screen.tsx';
import { SongsScreen } from '@/screens/songs-screen.tsx';
import { Loading } from '@/ui/loading.tsx';
import { SessionProvider, useSession } from '@/state/session.tsx';
import { TranscriptionProvider } from '@/state/transcriptions.tsx';

export function App() {
  return (
    <SessionProvider>
      <TranscriptionProvider>
        <Screens />
      </TranscriptionProvider>
    </SessionProvider>
  );
}

function Screens() {
  useLocationKey();
  const { pathname, search } = window.location;
  const route = useMemo(() => parseRoute(pathname, search), [pathname, search]);
  const { ready, signedIn } = useSession();
  const blocked = ready && needsAccount(route) && !signedIn;
  useEffect(() => {
    if (blocked) openAccount({ replace: true });
  }, [blocked]);
  if (!ready || blocked) return <Loading />;
  switch (route.name) {
    case 'add':
      return <AddSongsScreen />;
    case 'account':
      return <AccountScreen returnTo={route.returnTo} />;
    case 'song':
      return <SongScreen key={route.songId} songId={route.songId} screen={route.screen} />;
    case 'shared':
      return <SongScreen key={route.token} token={route.token} screen={route.screen} />;
    default:
      return <SongsScreen />;
  }
}

