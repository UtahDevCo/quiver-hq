import { useMemo } from 'react';
import { concertChordName, soundingShift, type GuitarTuning, type SongAST } from '@music-core';
import { chordRows, shapeFor, type ChordSpan } from '@/lib/song-shape.ts';
import { pretty } from '@/lib/music-text.ts';
import { ChordDiagram } from '@/ui/chord-diagram.tsx';
import { Message } from '@/ui/message.tsx';
import type { BeatRef } from './score-engine.ts';

interface ChordChartProps {
  song: SongAST;
  tuning: GuitarTuning;
  capo: number;
  concertNames: boolean;
  at: BeatRef;
  phone: boolean;
  onSeek: (at: BeatRef) => void;
}

export function ChordChart({ song, tuning, capo, concertNames, at, phone, onSeek }: ChordChartProps) {
  const rows = useMemo(() => chordRows(song), [song]);
  const spans = useMemo(() => rows.flat(), [rows]);
  const shapes = useMemo(() => {
    const cache = new Map<string, number[] | undefined>();
    return (span: ChordSpan) => {
      const key = `${span.section.id}:${span.chordStart.bar}:${span.chordStart.beat}:${span.chord}`;
      if (!cache.has(key)) cache.set(key, shapeFor(song, span, tuning)?.frets);
      return cache.get(key);
    };
  }, [song, tuning]);
  const current = spans.findLastIndex((s) => s.bar < at.bar || (s.bar === at.bar && s.beat <= at.beat));

  if (spans.every((s) => !s.chord)) {
    return (
      <div className="max-w-xl p-8">
        <Message kind="empty" title="No chord names in this one">
          It’s written note by note. Play it from the Score or Tab view.
        </Message>
      </div>
    );
  }

  const cell = (span: ChordSpan, extra: string, style?: React.CSSProperties) => {
    const active = spans[current] === span;
    const shift = concertNames ? soundingShift(tuning, capo) : 0;
    const name = span.chord ? pretty(concertChordName(song, span.chord, shift)) : '';
    const frets = span.chord && !phone ? shapes(span) : undefined;
    return (
      <button
        key={`${span.bar}:${span.beat}`}
        type="button"
        ref={active ? keepVisible : undefined}
        aria-current={active || undefined}
        onClick={() => onSeek({ bar: span.bar, beat: span.beat })}
        style={style}
        className={`@container flex flex-col justify-between border-r-2 border-b-2 border-navy p-3.5 text-left ${active ? 'bg-red text-white print:bg-white print:text-navy' : ''} ${extra}`}
      >
        <span className="flex w-full flex-wrap items-start gap-x-1 gap-y-2">
          <span
            className={`leading-none font-black [font-stretch:108%] ${name.length > 3 ? 'text-[32px]' : phone ? 'text-[46px]' : 'text-[60px] @max-[250px]:text-[36px]'}`}
          >
            {name}
          </span>
          {frets && <ChordDiagram frets={frets} selected={active} size={84} />}
        </span>
        <span className={phone ? 'mt-2 text-base' : 'text-[20px] font-semibold'}>{span.words || '\u00a0'}</span>
      </button>
    );
  };

  if (phone) {
    return <div className="grid grid-cols-2 border-t-2 border-navy">{spans.map((s) => cell(s, 'min-h-[104px] min-w-0 break-inside-avoid'))}</div>;
  }
  return (
    <div className="mt-1.5 border-t-2 border-navy">
      {rows.map((row) => (
        <div key={`${row[0].bar}:${row[0].beat}`} className="flex break-inside-avoid flex-wrap">
          {row.map((s) => cell(s, `min-h-[172px] print:min-h-[130px] ${roomFor(s.chord)}`, { flex: `${s.width * 100} 1 0` }))}
        </div>
      ))}
    </div>
  );
}

/** Wide enough for the chord name and its diagram side by side. */
function roomFor(chord = '') {
  if (chord.length > 3) return 'min-w-[236px]';
  return chord.length === 3 ? 'min-w-[212px]' : 'min-w-[192px]';
}

function keepVisible(el: HTMLElement | null) {
  el?.scrollIntoView({ block: 'nearest' });
}
