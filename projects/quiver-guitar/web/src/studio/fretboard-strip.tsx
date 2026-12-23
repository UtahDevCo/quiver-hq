import { useMemo } from 'react';
import {
  getIntervalLabel,
  type Beat,
  type GuitarTuning,
  type SongAST,
} from '@music-core';
import { flattenBeats, shapeFor } from '@/lib/song-shape.ts';
import { useStored } from '@/lib/storage.ts';
import { useSize } from '@/lib/use-size.ts';
import type { BeatRef } from './score-engine.ts';

export type FretboardLabels = 'frets' | 'fingers' | 'intervals';
export const FRETBOARD_LABELS_KEY = 'fretboard-labels';
export const FRETBOARD_LOW_ON_TOP_KEY = 'fretboard-low-on-top';

interface FretboardStripProps {
  song: SongAST;
  tuning: GuitarTuning;
  capo: number;
  at: BeatRef;
}

const HEIGHT = 146;
const LEFT = 28;
const RIGHT_MARGIN = 24;
const TOP = 20;
const GAP = 19;
const FRETS = 13;
const MARKERS = [3, 5, 7, 9, 12];

/** Frets get closer up the neck, as they do on a guitar. */
function fretPosition(fret: number, right: number): number {
  const reach = 1 - 2 ** (-FRETS / 12);
  return LEFT + ((1 - 2 ** (-fret / 12)) / reach) * (right - LEFT);
}

function rightHand(beat: Beat): string {
  const strum = (beat.strum ?? '').toUpperCase();
  if (strum === 'D') return '↓';
  if (strum === 'U') return '↑';
  const strings = beat.notes.filter((n) => n.fret >= 0).map((n) => n.string);
  if (strings.length === 0) return '';
  if (strings.length >= 5) return '↓';
  const fingers = new Set<string>(strings.map((s) => (s >= 4 ? 'p' : s === 3 ? 'i' : s === 2 ? 'm' : 'a')));
  return ['p', 'i', 'm', 'a'].filter((f) => fingers.has(f)).join(' ');
}

export function FretboardStrip({ song, tuning, capo, at }: FretboardStripProps) {
  const [labels] = useStored<FretboardLabels>(FRETBOARD_LABELS_KEY, 'frets');
  const [lowOnTop] = useStored(FRETBOARD_LOW_ON_TOP_KEY, false);
  const beats = useMemo(() => flattenBeats(song), [song]);
  const now = beats.find((b) => b.bar === at.bar && b.beat === at.beat);
  const bar = beats.filter((b) => b.bar === at.bar);

  const dots = useMemo(() => {
    if (!now) return [];
    const voicing = shapeFor(song, now, tuning);
    const playing = now.data.notes.filter((n) => n.fret >= 0);
    const resting = (voicing?.frets ?? [])
      .map((fret, i) => ({ string: 6 - i, fret, finger: voicing?.fingers?.[i] }))
      .filter((n) => n.fret >= 0 && !playing.some((p) => p.string === n.string));
    return [
      ...resting.map((n) => ({ ...n, on: false })),
      ...playing.map((n) => ({ string: n.string, fret: n.fret, finger: n.finger ?? voicing?.fingers?.[6 - n.string], on: true })),
    ];
  }, [now, song, tuning]);

  const [svgRef, size] = useSize<SVGSVGElement>();
  const width = size.height > 0 ? (size.width / size.height) * HEIGHT : 1440;
  const right = width - RIGHT_MARGIN;
  const fretX = (fret: number) => fretPosition(fret, right);
  const stringY = (string: number) => TOP + (lowOnTop ? 6 - string : string - 1) * GAP;
  const dotX = (fret: number) => {
    const at = capo + fret;
    return at === 0 || fret === 0 ? fretX(at) : (fretX(at - 1) + fretX(at)) / 2;
  };
  const text = (d: (typeof dots)[number]) => {
    if (labels === 'fingers') return d.finger ? String(d.finger) : '';
    if (labels === 'intervals' && now?.chord) {
      return getIntervalLabel((tuning.strings[6 - d.string] ?? 40) + d.fret, now.chord, 0);
    }
    return String(d.fret);
  };

  return (
    <section data-chrome aria-label="Fretboard" className="h-[178px] shrink-0 border-t-2 border-navy bg-neck max-sm:h-[150px]">
      <div aria-label="Right hand" className="flex h-7 items-center gap-1 overflow-hidden px-6 text-support font-bold">
        <span className="mr-2 font-medium">Right hand</span>
        {bar.map((b) => (
          <span key={b.beat} className={`min-w-7 px-1.5 text-center ${b.beat === at.beat ? 'bg-red text-white' : ''}`}>
            {rightHand(b.data) || '·'}
          </span>
        ))}
      </div>
      <svg ref={svgRef} viewBox={`0 0 ${width} ${HEIGHT}`} preserveAspectRatio="xMinYMid meet" className="h-[calc(100%-28px)] w-full" aria-hidden>
        <path d={`M${LEFT} ${TOP - 8}V${TOP + GAP * 5 + 8}`} stroke="var(--color-navy)" strokeWidth={8} />
        {Array.from({ length: FRETS }, (_, i) => (
          <path key={i} d={`M${fretX(i + 1)} ${TOP - 8}V${TOP + GAP * 5 + 8}`} stroke="var(--color-line)" strokeWidth={2.5} />
        ))}
        {[1, 2, 3, 4, 5, 6].map((s) => (
          <path key={s} d={`M${LEFT} ${stringY(s)}H${right}`} stroke="var(--color-navy)" strokeWidth={1 + s * 0.45} />
        ))}
        {capo > 0 && (
          <path d={`M${fretX(capo)} ${TOP - 12}V${TOP + GAP * 5 + 12}`} stroke="var(--color-navy)" strokeWidth={12} />
        )}
        {MARKERS.map((f) => (
          <text key={f} x={(fretX(f - 1) + fretX(f)) / 2} y={TOP + GAP * 5 + 27} textAnchor="middle" fontSize={15} fontWeight={700} fill="var(--color-navy)">
            {f}
          </text>
        ))}
        {dots.map((d) => (
          <g key={d.string}>
            <circle cx={dotX(d.fret)} cy={stringY(d.string)} r={11.5} fill={d.on ? 'var(--color-red)' : '#fff'} stroke="var(--color-navy)" strokeWidth={2} />
            <text x={dotX(d.fret)} y={stringY(d.string) + 5} textAnchor="middle" fontSize={15} fontWeight={800} fill={d.on ? '#fff' : 'var(--color-navy)'}>
              {text(d)}
            </text>
          </g>
        ))}
      </svg>
    </section>
  );
}
