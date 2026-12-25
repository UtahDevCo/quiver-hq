import { useEffect, useMemo, useRef, useState } from 'react';
import type { SongAST } from '@music-core';
import { flattenBeats, hasWords, lyricLines, shapeFor, songChords, sungBarCount } from '@/lib/song-shape.ts';
import { pretty } from '@/lib/music-text.ts';
import { navigate, songPath } from '@/lib/router.ts';
import { useStored } from '@/lib/storage.ts';
import { useSession } from '@/state/session.tsx';
import { useCapo } from '@/state/use-capo.ts';
import { LyricBits } from '@/studio/lyric-view.tsx';
import { screenPath } from '@/studio/tools.ts';
import { ChordDiagram } from '@/ui/chord-diagram.tsx';
import { Link } from '@/ui/link.tsx';
import { Message } from '@/ui/message.tsx';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const MAX_CAPO = 11;

/** Moves through the bars at the song's own tempo, so the words keep up with someone strumming along. */
function useBarClock(song: SongAST, speed: number) {
  const [bar, setBar] = useState(0);
  const [running, setRunning] = useState(false);
  const total = sungBarCount(song);
  const { numerator, denominator } = song.timeSignature;
  const barMs = ((60000 / song.tempo) * numerator * 4) / denominator / speed;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setBar((b) => Math.min(total - 1, b + 1)), barMs);
    return () => clearInterval(timer);
  }, [running, barMs, total]);
  useEffect(() => {
    if (running && bar >= total - 1) setRunning(false);
  }, [running, bar, total]);
  useEffect(() => {
    if (!running || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    let live = true;
    navigator.wakeLock
      .request('screen')
      .then((l) => (live ? (lock = l) : void l.release()))
      .catch(() => undefined);
    return () => {
      live = false;
      void lock?.release();
    };
  }, [running]);
  return { bar, setBar, running, setRunning, atEnd: bar >= total - 1 };
}

interface CampfireScreenProps {
  song: SongAST;
  token?: string;
  /** Set when the song is part of a shared singalong, which has words and chords but no score. */
  singalong?: { home: string; next?: { href: string; title: string } };
}

export function CampfireScreen({ song, token, singalong }: CampfireScreenProps) {
  const { tuning, signedIn } = useSession();
  const [capo, setCapo] = useCapo(song);
  const [shapesOn, setShapesOn] = useStored('campfire-shapes', true);
  const [speed, setSpeed] = useStored('campfire-speed', 1);
  const clock = useBarClock(song, speed);
  const lines = useMemo(() => lyricLines(song), [song]);
  const shapes = useMemo(() => {
    const beats = flattenBeats(song);
    return songChords(song).map((chord) => ({ chord, frets: shapeFor(song, beats.find((b) => b.chord === chord)!, tuning)?.frets }));
  }, [song, tuning]);
  const current = lines.findLastIndex((l) => l.start <= clock.bar);
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    active.current?.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
  }, [current]);

  const speedIndex = SPEEDS.indexOf(speed);
  const press = () => {
    if (!clock.running && clock.atEnd) clock.setBar(0);
    clock.setRunning(!clock.running);
  };
  const canAdd = signedIn && !token && !singalong;
  const back = singalong?.home ?? screenPath(song.id, token);
  const backLabel = singalong ? 'All songs' : 'Full score';
  return (
    <div data-print-flow className="flex h-dvh flex-col text-[18px] font-semibold">
      <header data-chrome className="flex min-h-18 shrink-0 items-center gap-7 bg-red px-8 text-white max-sm:gap-4 max-sm:px-[18px]">
        <h1 className="type-title min-w-0 truncate text-[32px] max-sm:text-[24px]">{song.title}</h1>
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
          className="grid max-h-[32%] shrink-0 print:max-h-none print:overflow-visible print:px-4 grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-4 overflow-y-auto bg-blue px-8 py-[18px] max-sm:grid-cols-[repeat(auto-fill,minmax(104px,1fr))] max-sm:gap-2 max-sm:px-[18px]"
        >
          {shapes.map((s) => (
            <div key={s.chord} className="flex items-center gap-3 max-sm:flex-col max-sm:items-start max-sm:gap-1">
              <b className="min-w-13 text-[34px] leading-none font-black max-sm:text-[24px]">{pretty(s.chord)}</b>
              {s.frets && <ChordDiagram frets={s.frets} accent size={96} label={s.chord} />}
            </div>
          ))}
        </section>
      )}
      <main data-print-flow className="min-h-0 flex-1 overflow-y-auto py-5">
        {hasWords(song) ? (
          lines.map((line, i) => (
            <button
              key={i}
              ref={i === current ? active : undefined}
              type="button"
              aria-current={i === current || undefined}
              onClick={() => clock.setBar(line.start)}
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
      <footer data-chrome className="flex min-h-dock-touch shrink-0 items-stretch bg-navy text-white">
        <button type="button" onClick={press} className="min-w-28 flex-1 bg-red text-[32px] font-black [font-stretch:112%] max-sm:text-[24px]">
          {clock.running ? 'Pause' : 'Play'}
        </button>
        <Stepper
          label="Scroll"
          value={`${speed}×`}
          down={{ label: 'Slower', off: speedIndex <= 0, run: () => setSpeed(SPEEDS[speedIndex - 1]) }}
          up={{ label: 'Faster', off: speedIndex >= SPEEDS.length - 1, run: () => setSpeed(SPEEDS[speedIndex + 1]) }}
        />
        <div className="max-sm:hidden sm:flex">
          <Stepper
            label="Capo"
            value={capo === 0 ? 'None' : String(capo)}
            down={{ label: 'Capo down a fret', off: capo <= 0, run: () => setCapo(capo - 1) }}
            up={{ label: 'Capo up a fret', off: capo >= MAX_CAPO, run: () => setCapo(capo + 1) }}
          />
        </div>
      </footer>
    </div>
  );
}

interface Step {
  label: string;
  off: boolean;
  run: () => void;
}

function Stepper({ label, value, down, up }: { label: string; value: string; down: Step; up: Step }) {
  const button = (step: Step, sign: string) => (
    <button type="button" aria-label={step.label} disabled={step.off} onClick={step.run} className="w-20 bg-navy-raised text-[34px] font-bold">
      {sign}
    </button>
  );
  return (
    <div role="group" aria-label={label} className="flex border-l-8 border-navy">
      {button(down, '−')}
      <span aria-live="polite" className="flex w-[100px] flex-col items-center justify-center leading-tight max-sm:w-[76px]">
        <b className="text-[26px] font-black">{value}</b>
        {label}
      </span>
      {button(up, '+')}
    </div>
  );
}
