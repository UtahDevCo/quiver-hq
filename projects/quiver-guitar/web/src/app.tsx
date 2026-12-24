import { lazy, Suspense, useEffect, useMemo } from 'react';
import { needsAccount, openAccount, parseRoute, useLocationKey, worksOffline } from '@/lib/router.ts';
import { AccountScreen } from '@/screens/account-screen.tsx';
import { DownloadsScreen } from '@/screens/downloads-screen.tsx';
import { SingalongScreen } from '@/screens/singalong-screen.tsx';
import { SongsScreen } from '@/screens/songs-screen.tsx';
import { Loading } from '@/ui/loading.tsx';
import { PartBoundary } from '@/ui/part-boundary.tsx';
import { SessionProvider, useSession } from '@/state/session.tsx';
import { TranscriptionProvider } from '@/state/transcriptions.tsx';

// The score engine is most of the app's size, and a singalong never needs it.
const SongScreen = lazy(() => import('@/screens/song-screen.tsx').then((m) => ({ default: m.SongScreen })));
const AddSongsScreen = lazy(() => import('@/screens/add-songs-screen.tsx').then((m) => ({ default: m.AddSongsScreen })));
const SingalongsScreen = lazy(() => import('@/screens/singalongs-screen.tsx').then((m) => ({ default: m.SingalongsScreen })));

export function App() {
  return (
    <SessionProvider>
      <TranscriptionProvider>
        <Page />
      </TranscriptionProvider>
    </SessionProvider>
  );
}

function Page() {
  const key = useLocationKey();
  return (
    <PartBoundary key={key.split('/')[1]}>
      <Suspense fallback={<Loading />}>
        <Screens />
      </Suspense>
    </PartBoundary>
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
  if ((!ready && !worksOffline(route)) || blocked) return <Loading />;
  switch (route.name) {
    case 'add':
      return <AddSongsScreen />;
    case 'account':
      return <AccountScreen returnTo={route.returnTo} />;
    case 'downloads':
      return <DownloadsScreen />;
    case 'singalongs':
      return <SingalongsScreen folderId={route.folderId} />;
    case 'singalong':
      return <SingalongScreen key={route.code} code={route.code} at={route.at} />;
    case 'song':
      return <SongScreen key={route.songId} songId={route.songId} screen={route.screen} />;
    case 'shared':
      return <SongScreen key={route.token} token={route.token} screen={route.screen} />;
    default:
      return <SongsScreen />;
  }
}

