import { useEffect, useMemo, useRef, useState } from 'react';
import type { SongAST } from '@music-core';
import { flattenBeats, hasWords, lyricLines, shapeFor, songChords } from '@/lib/song-shape.ts';
import { capitalize, capoLabel, pretty } from '@/lib/music-text.ts';
import { navigate, songPath } from '@/lib/router.ts';
import { useStored } from '@/lib/storage.ts';
import { useSession } from '@/state/session.tsx';
import { useCapo } from '@/state/use-capo.ts';
import { LyricBits } from '@/studio/lyric-view.tsx';
import { screenPath } from '@/studio/tools.ts';
import { ChordDiagram } from '@/ui/chord-diagram.tsx';
import { Link } from '@/ui/link.tsx';
import { Message } from '@/ui/message.tsx';
import { CampfireDock } from './campfire/campfire-dock.tsx';
import { useCampfirePlayer } from './campfire/use-campfire-player.ts';

interface CampfireScreenProps {
  song: SongAST;
  token?: string;
  /** Set when the song is part of a shared singalong, which has words and chords but no score. */
  singalong?: { home: string; next?: { href: string; title: string } };
}

export function CampfireScreen({ song, token, singalong }: CampfireScreenProps) {
  const { tuning, signedIn } = useSession();
  const [ownCapo] = useCapo(song);
  const capo = singalong ? song.capo : ownCapo;
  const [shapesOn, setShapesOn] = useStored('campfire-shapes', true);
  const [speed, setSpeed] = useStored('campfire-speed', 1);
  // A singalong has many phones around one fire, so those start silent.
  const [guitar, setGuitar] = useStored(singalong ? 'singalong-guitar' : 'campfire-guitar', !singalong);
  const [metronome, setMetronome] = useStored(singalong ? 'singalong-metronome' : 'campfire-metronome', false);
  const player = useCampfirePlayer({ song, tuning, capo, speed, guitar, metronome });
  const lines = useMemo(() => lyricLines(song), [song]);
  const shapes = useMemo(() => {
    const beats = flattenBeats(song);
    return songChords(song).map((chord) => ({ chord, frets: shapeFor(song, beats.find((b) => b.chord === chord)!, tuning)?.frets }));
  }, [song, tuning]);
  const current = lines.findLastIndex((l) => l.start <= player.bar);
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    active.current?.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
  }, [current]);

  const canAdd = signedIn && !token && !singalong;
  const back = singalong?.home ?? screenPath(song.id, token);
  const backLabel = singalong ? 'All songs' : 'Full score';
  return (
    <div data-print-flow className="flex h-dvh flex-col text-[18px] font-semibold">
      <header data-chrome className="flex min-h-18 shrink-0 items-center gap-7 bg-red px-8 text-white max-sm:gap-4 max-sm:px-[18px]">
        <h1 className="type-title min-w-0 truncate text-[32px] max-sm:text-[24px]">{song.title}</h1>
        {capo > 0 && <span className="shrink-0 max-sm:hidden">{capitalize(capoLabel(capo))}</span>}
        {shapes.length > 0 && (
          <button type="button" aria-expanded={shapesOn} onClick={() => setShapesOn(!shapesOn)} className="ml-auto min-h-18 shrink-0 font-bold max-sm:text-base">
            {shapesOn ? 'Hide shapes' : 'Show shapes'}
          </button>
        )}
        <button type="button" onClick={() => window.print()} className={`min-h-18 shrink-0 font-bold max-sm:text-base ${shapes.length === 0 ? 'ml-auto' : ''} ${singalong ? 'max-sm:hidden' : ''}`}>
          Print
        </button>
        <Link href={back} className="flex min-h-18 shrink-0 items-center font-bold max-sm:text-base">
          {backLabel}
        </Link>
      </header>
      <h1 className="type-title hidden text-[32px] print:block">{song.title}</h1>
      {shapesOn && shapes.length > 0 && (
        <section
          aria-label="Chord shapes"
          className="grid max-h-[32%] shrink-0 print:max-h-none print:overflow-visible print:px-4 grid-cols-[repeat(auto-fill,minmax(124px,1fr))] gap-x-3 gap-y-4 overflow-y-auto bg-blue px-8 py-[18px] max-sm:grid-cols-[repeat(auto-fill,minmax(92px,1fr))] max-sm:gap-2 max-sm:px-[18px]"
        >
          {shapes.map((s) => (
            <div key={s.chord} className="flex flex-col items-center justify-end gap-1.5">
              <b className="max-w-full text-center text-[21px] leading-none font-black [overflow-wrap:anywhere] max-sm:text-[18px]">
                {pretty(s.chord).split(/(?=\()/).map((part, i) => (
                  <span key={i} className="inline-block max-w-full">
                    {part}
                  </span>
                ))}
              </b>
              {s.frets && <ChordDiagram frets={s.frets} accent size={92} label={s.chord} />}
            </div>
          ))}
        </section>
      )}
      <main data-print-flow className="min-h-0 flex-1 overflow-y-auto py-5">
        {capo > 0 && <p className="hidden px-[18px] pb-3 font-bold max-sm:block print:block print:px-0">{capitalize(capoLabel(capo))}</p>}
        {hasWords(song) ? (
          lines.map((line, i) => (
            <button
              key={i}
              ref={i === current ? active : undefined}
              type="button"
              aria-current={i === current || undefined}
              onClick={() => player.seek(line.start)}
              className={`flex w-full flex-wrap px-8 pt-3.5 pb-[18px] break-inside-avoid text-left max-sm:px-[18px] print:px-0 ${i === current ? 'bg-navy text-white print:bg-white print:text-navy' : ''}`}
            >
              <LyricBits
                line={line}
                chordClass={`text-[38px] leading-[42px] [font-stretch:110%] max-sm:text-[26px] max-sm:leading-[30px] ${i === current ? 'text-blue print:text-red' : 'text-red'}`}
                wordClass="mt-1 text-[41px] leading-[50px] tracking-[-0.01em] max-sm:text-[28px] max-sm:leading-[36px]"
              />
            </button>
          ))
        ) : (
          <div className="mx-8 max-w-xl max-sm:mx-[18px]">
            <Message
              kind="empty"
              title="No words in this one"
              action={canAdd ? 'Add the words' : backLabel}
              onAction={() => navigate(canAdd ? songPath(song.id, 'words') : back)}
            >
              {singalong
                ? 'Whoever shared it hasn’t added them yet.'
                : canAdd
                  ? 'Paste them in, then tap each syllable as the music plays.'
                  : 'It’s an instrumental. Play it from the full score.'}
            </Message>
          </div>
        )}
        {singalong?.next && (
          <Link data-chrome href={singalong.next.href} className="mx-8 mt-8 flex min-h-20 items-center bg-navy px-6 text-[24px] font-extrabold text-white max-sm:mx-[18px] max-sm:text-[20px]">
            Next: {singalong.next.title}
          </Link>
        )}
      </main>
      <CampfireDock
        player={player}
        speed={speed}
        onSpeed={setSpeed}
        guitar={guitar}
        onGuitar={setGuitar}
        metronome={metronome}
        onMetronome={setMetronome}
      />
      {player.hostRef && (
        <div data-chrome aria-hidden className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden">
          <div ref={player.hostRef} />
        </div>
      )}
    </div>
  );
}
