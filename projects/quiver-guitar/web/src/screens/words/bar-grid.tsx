import { memo, useEffect, useMemo, useRef } from 'react';
import type { SongAST } from '@music-core';
import { pretty } from '@/lib/music-text.ts';
import { beatLength, flattenBeats, type FlatBeat } from '@/lib/song-shape.ts';

interface BarGridProps {
  song: SongAST;
  /** Syllables by "bar:beat" for the verse being tapped. */
  words: Map<string, string>;
  at: { bar: number; beat: number };
  latest: string | null;
  onBar: (bar: number) => void;
}

/** Every bar as a row of beats, with each syllable sitting where it was tapped. */
export function BarGrid({ song, words, at, latest, onBar }: BarGridProps) {
  const bars = useMemo(() => {
    const out: FlatBeat[][] = [];
    for (const b of flattenBeats(song)) (out[b.bar] ??= []).push(b);
    return out;
  }, [song]);
  const pick = useRef(onBar);
  pick.current = onBar;
  const pickBar = useMemo(() => (bar: number) => pick.current(bar), []);
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
      {bars.map((beats, bar) => (
        <Bar
          key={bar}
          bar={bar}
          beats={beats}
          words={beats.map((b) => words.get(`${bar}:${b.beat}`) ?? '').join('\n')}
          active={at.bar === bar ? Math.min(at.beat, beats.length - 1) : -1}
          latest={latest?.startsWith(`${bar}:`) ? Number(latest.split(':')[1]) : -1}
          onPick={pickBar}
        />
      ))}
    </div>
  );
}

interface BarProps {
  bar: number;
  beats: FlatBeat[];
  /** One line per beat, so an unchanged bar isn't drawn again on every tap. */
  words: string;
  active: number;
  latest: number;
  onPick: (bar: number) => void;
}

const Bar = memo(function Bar({ bar, beats, words, active, latest, onPick }: BarProps) {
  const el = useRef<HTMLButtonElement>(null);
  const current = active >= 0;
  useEffect(() => {
    if (current) el.current?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [current]);
  const tokens = words.split('\n');
  return (
    <button
      ref={el}
      type="button"
      aria-label={`Bar ${bar + 1}. ${tokens.filter(Boolean).join(' ') || 'No words'}. Tap again from here`}
      aria-current={current || undefined}
      onClick={() => onPick(bar)}
      className={`flex min-h-[86px] min-w-0 flex-col border-b-2 border-l-2 border-line px-1.5 pt-1 pb-2 text-left ${current ? 'bg-blue-hover' : ''}`}
    >
      <span className="text-support leading-none font-bold text-placeholder">{bar + 1}</span>
      <span className="flex w-full flex-1">
        {beats.map((b, i) => {
          const chord = b.data.chord ?? (i === 0 && b.chordStart.bar === bar && b.chordStart.beat === 0 ? b.chord : undefined);
          return (
            <span
              key={i}
              style={{ flexGrow: beatLength(b.data), flexBasis: 0 }}
              className={`flex min-w-fit flex-col justify-end border-l pl-1 ${i === active ? 'border-red bg-pink' : 'border-line'}`}
            >
              <b className="min-h-6 leading-6 font-black whitespace-nowrap text-red">{chord ? pretty(chord) : ''}</b>
              <span className={`min-h-7 pr-1 text-[18px] leading-7 font-bold whitespace-nowrap ${i === latest ? 'bg-navy text-white' : ''}`}>{tokens[i]}</span>
            </span>
          );
        })}
      </span>
    </button>
  );
});
