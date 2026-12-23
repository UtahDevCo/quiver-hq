import { useEffect, useMemo, useState } from 'react';
import { extractChordTransitions, getVoicingsForChord, type ChordTransitionDrill, type SongAST } from '@music-core';
import { logPracticeTake } from '@/api/client.ts';
import { flattenBeats, shapeFor } from '@/lib/song-shape.ts';
import { plural, pretty } from '@/lib/music-text.ts';
import { readStored, writeStored } from '@/lib/storage.ts';
import { useSession } from '@/state/session.tsx';
import { useCapo } from '@/state/use-capo.ts';
import { screenPath } from '@/studio/tools.ts';
import { ChordDiagram } from '@/ui/chord-diagram.tsx';
import { HeaderBar } from '@/ui/header-bar.tsx';
import { Message } from '@/ui/message.tsx';
import { DRILL_SECONDS, useSwitchDrill } from './chords/use-switch-drill.ts';

const pairName = (p: ChordTransitionDrill) => `${pretty(p.fromChord)} to ${pretty(p.toChord)}`;

/** Turns switches a minute into the 0 to 1 score the review schedule runs on. */
function scoreFor(perMinute: number): number {
  return perMinute <= 0 ? 0.5 : Math.min(0.99, 0.65 + (perMinute / 45) * 0.34);
}

export function ChordChangesScreen({ song, token }: { song: SongAST; token?: string }) {
  const { tuning, signedIn, email } = useSession();
  const [capo] = useCapo(song);
  const pairs = useMemo(() => extractChordTransitions(song, tuning), [song, tuning]);
  const [pickedId, setPickedId] = useState(() => new URLSearchParams(window.location.search).get('pair'));
  const pair = pairs.find((p) => p.id === pickedId) ?? pairs[0];
  const back = { href: screenPath(song.id, token), label: song.title };
  const bestKey = `best:${email ?? 'visitor'}:${song.id}`;
  const [bests, setBests] = useState<Record<string, number>>(() => readStored(bestKey, {}));

  return (
    <div className="flex min-h-dvh flex-col">
      <HeaderBar back={back} title="Chord changes" />
      {pair ? (
        <div className="flex flex-1 max-lg:flex-col">
          <nav aria-label="Chord pairs" className="w-sidebar shrink-0 bg-blue py-[18px] max-lg:flex max-lg:w-full max-lg:overflow-x-auto max-lg:py-0">
            <h2 className="type-heading px-6 pb-2.5 text-[20px] max-lg:sr-only">Hardest first</h2>
            {pairs.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={p === pair}
                onClick={() => setPickedId(p.id)}
                className={`block min-h-16 w-full px-6 py-2 text-left max-lg:w-auto max-lg:shrink-0 ${p === pair ? 'bg-navy text-white' : ''}`}
              >
                <b className="block text-[20px] leading-tight font-extrabold">{pairName(p)}</b>
                <span className="text-base whitespace-nowrap">
                  {bests[p.id] ? `Best: ${bests[p.id]} in a minute` : `${plural(p.occurrences, 'time')} in this song`}
                </span>
              </button>
            ))}
          </nav>
          <Drill
            key={pair.id}
            song={song}
            pair={pair}
            capo={capo}
            best={bests[pair.id] ?? 0}
            comesBack={signedIn && !token}
            onDone={(switches, seconds) => {
              if (seconds >= DRILL_SECONDS && switches > (bests[pair.id] ?? 0)) {
                const next = { ...bests, [pair.id]: switches };
                setBests(next);
                writeStored(bestKey, next);
              }
              if (!signedIn || token || seconds === 0) return;
              const perMinute = Math.round((switches / seconds) * 60);
              void logPracticeTake(song.id, {
                mode: 'micro-gym',
                barStart: pair.exampleMeasureIndex,
                barEnd: pair.exampleMeasureIndex,
                tempoPct: 100,
                accuracy: scoreFor(perMinute),
                timingDriftMs: 0,
                switchesPerMin: perMinute,
              }).catch(() => undefined);
            }}
          />
        </div>
      ) : (
        <main className="max-w-xl p-6">
          <Message kind="empty" title="No chord changes here">
            This one is written note by note.
          </Message>
        </main>
      )}
    </div>
  );
}

interface DrillProps {
  song: SongAST;
  pair: ChordTransitionDrill;
  capo: number;
  best: number;
  comesBack: boolean;
  onDone: (switches: number, seconds: number) => void;
}

function Drill({ song, pair, capo, best, comesBack, onDone }: DrillProps) {
  const { tuning, voicings } = useSession();
  const chords: [string, string] = [pair.fromChord, pair.toChord];
  const shapes = useMemo(() => {
    const beats = flattenBeats(song);
    const shape = (chord: string) => {
      const beat = beats.find((b) => b.chord === chord);
      return (beat ? shapeFor(song, beat, tuning) : getVoicingsForChord(chord, tuning, voicings)[0])?.frets;
    };
    return [shape(pair.fromChord), shape(pair.toChord)] as [number[] | undefined, number[] | undefined];
  }, [song, pair, tuning, voicings]);
  const [previousBest, setPreviousBest] = useState(best);
  const drill = useSwitchDrill({ chords, shapes, strings: tuning.strings, capo, onDone });
  const { state } = drill;
  useEffect(() => {
    if (state === 'ready') setPreviousBest(best);
  }, [state, best]);

  const done = state === 'done';
  const wanted = pretty(chords[drill.side]);
  const early = drill.left > 0;
  const result = () => {
    if (early) return `You stopped with ${plural(drill.left, 'second')} left.`;
    const name = pairName(pair);
    if (drill.switches === 0) return 'We didn’t hear a clean switch. Move closer to the microphone, then go again.';
    const verdict =
      drill.switches > previousBest ? `That’s your best for ${name}.` : `Your best for ${name} is ${previousBest}.`;
    return comesBack ? `${verdict} We’ll bring it back in Review.` : verdict;
  };
  const message = {
    idle: 'Turn on your microphone. We count a switch each time the next chord rings out cleanly.',
    asking: 'Waiting for your microphone.',
    blocked: 'Your microphone is blocked. Allow it in your browser’s site settings, then try again.',
    ready: `Strum ${pretty(chords[0])} to start the clock.`,
    running: `Now ${wanted}.`,
    done: result(),
  }[state];
  const action =
    state === 'running' ? { label: 'Stop early', run: drill.finish }
    : state === 'ready' ? { label: 'Cancel', run: drill.reset }
    : { label: { idle: 'Turn on microphone', asking: 'Turn on microphone', blocked: 'Try again', done: 'Go again' }[state], run: () => void drill.start() };
  return (
    <main className="flex min-w-0 flex-1 flex-col">
      <div className="flex flex-1 max-sm:flex-col">
        {chords.map((chord, i) => {
          const now = drill.side === i && (state === 'ready' || state === 'running');
          return (
            <div
              key={i}
              aria-current={now || undefined}
              className={`flex min-h-[420px] flex-1 flex-wrap items-center justify-center gap-x-10 gap-y-6 p-8 max-sm:min-h-[180px] max-sm:p-4 ${now ? 'bg-red text-white' : ''}`}
            >
              <span className={`leading-[0.9] font-black tracking-[-0.04em] [font-stretch:112%] max-sm:text-[72px] ${chord.length > 3 ? 'text-[92px]' : 'text-[150px]'}`}>
                {pretty(chord)}
              </span>
              {shapes[i] && (
                <span className="max-sm:hidden">
                  <ChordDiagram frets={shapes[i]!} selected={now} accent size={210} label={chord} />
                </span>
              )}
              {shapes[i] && (
                <span className="sm:hidden">
                  <ChordDiagram frets={shapes[i]!} selected={now} accent size={120} label={chord} />
                </span>
              )}
            </div>
          );
        })}
      </div>
      <section aria-label="Timer" className="flex min-h-[200px] flex-wrap items-center gap-x-14 gap-y-4 bg-navy px-10 py-5 text-white max-sm:gap-x-6 max-sm:px-[18px]">
        {!done && <Big value={drill.left} label="seconds" />}
        {(state === 'running' || done) && <Big value={drill.switches} label="clean switches" />}
        <p role="status" className="min-w-[260px] flex-1 text-row leading-snug font-semibold">
          {message}
        </p>
        <button type="button" disabled={state === 'asking'} onClick={action.run} className="btn-main min-h-16 text-[20px]">
          {action.label}
        </button>
      </section>
    </main>
  );
}

function Big({ value, label }: { value: number; label: string }) {
  return (
    <div>
      <div className="min-w-[150px] text-[104px] leading-[0.95] font-black tabular-nums [font-stretch:112%] max-sm:min-w-0 max-sm:text-[64px]">{value}</div>
      <div className="text-[18px]">{label}</div>
    </div>
  );
}
