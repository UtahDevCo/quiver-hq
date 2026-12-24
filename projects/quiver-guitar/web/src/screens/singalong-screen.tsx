import { useEffect } from 'react';
import { navigate, singalongPath } from '@/lib/router.ts';
import { hasWords } from '@/lib/song-shape.ts';
import { useSingalong } from '@/state/use-singalong.ts';
import { HeaderBar } from '@/ui/header-bar.tsx';
import { Link } from '@/ui/link.tsx';
import { Loading } from '@/ui/loading.tsx';
import { Message } from '@/ui/message.tsx';
import { CampfireScreen } from './campfire-screen.tsx';
import { SaveOffline } from './singalongs/save-offline.tsx';

/** What someone sees when they follow a singalong link: the songs, then the words and chords of each. */
export function SingalongScreen({ code, at }: { code: string; at: number | null }) {
  const doc = useSingalong(code);
  const { set, load } = doc;
  const song = at === null ? undefined : set?.songs[at];
  const title = song?.title ?? set?.title;
  useEffect(() => {
    document.title = title ? `${title} | Quiver` : 'Quiver';
    return () => {
      document.title = 'Quiver';
    };
  }, [title]);

  if (!set && load === 'loading') return <Loading />;
  if (!set) {
    return (
      <>
        <HeaderBar back={{ href: '/', label: 'Songs' }} title="Quiver" />
        <main className="max-w-xl p-6">
          {load === 'missing' ? (
            <Message title="This link doesn’t work any more" action="Browse songs" onAction={() => navigate('/')}>
              Whoever shared it may have turned it off. Check that you copied the whole link.
            </Message>
          ) : (
            <Message title="These songs didn’t load" action="Try again" onAction={() => void doc.reload()}>
              Check your connection, then try again. Songs you’ve saved are in{' '}
              <Link href="/downloads" className="font-semibold underline underline-offset-4">
                Downloads
              </Link>
              .
            </Message>
          )}
        </main>
      </>
    );
  }
  if (song && at !== null) {
    const next = set.songs[at + 1];
    return (
      <CampfireScreen
        key={at}
        song={song}
        singalong={{ home: singalongPath(code), next: next && { href: singalongPath(code, at + 1), title: next.title } }}
      />
    );
  }
  return (
    <div className="flex min-h-dvh flex-col">
      <HeaderBar back={{ href: '/', label: 'Songs' }} title={set.title}>
        <Link href="/downloads" className="ml-auto flex min-h-12 items-center font-semibold max-sm:hidden">
          Downloads
        </Link>
      </HeaderBar>
      <SaveOffline doc={doc} set={set} />
      <main className="w-full max-w-[1040px] px-8 py-4 max-sm:px-[18px]">
        <ol>
          {set.songs.map((s, i) => (
            <li key={s.id}>
              <Link href={singalongPath(code, i)} className="flex min-h-[76px] items-center gap-5 border-b border-line py-3 hover:bg-blue-hover">
                <b className="w-9 shrink-0 text-right text-row font-black text-red tabular-nums">{i + 1}</b>
                <span className="min-w-0">
                  <b className="block text-[22px] leading-tight font-extrabold">{s.title}</b>
                  <span className="leading-snug">
                    {s.artist}
                    {!hasWords(s) && ' (no words yet)'}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </main>
    </div>
  );
}
