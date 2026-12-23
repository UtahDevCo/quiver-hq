import { pretty } from '@/lib/music-text.ts';

interface ChordDiagramProps {
  /** Six frets, low string first. -1 is not played, 0 is open. */
  frets: number[];
  /** Drawn in white, for navy or red cards. */
  selected?: boolean;
  /** Width in pixels. */
  size?: number;
  /** Red dots on white cards. Off, dots match the lines. */
  accent?: boolean;
  label?: string;
}

const STRINGS = [0, 1, 2, 3, 4, 5];
const ROWS = 4;

export function ChordDiagram({ frets, selected = false, size = 110, accent = false, label }: ChordDiagramProps) {
  const played = frets.filter((f) => f > 0);
  const highest = Math.max(0, ...played);
  const base = highest > ROWS ? Math.min(...played) : 1;
  // A barre up the neck needs room for its fret number.
  const left = base > 1 ? 30 : 16;
  const gap = (109 - left) / 5;
  const x = (i: number) => left + i * gap;
  const y = (row: number) => 22 + row * 21;
  const dot = accent && !selected ? 'var(--color-red)' : 'currentColor';
  return (
    <svg
      viewBox="0 0 125 112"
      width={size}
      height={(size * 112) / 125}
      role={label ? 'img' : undefined}
      aria-label={label ? `${pretty(label)} chord shape` : undefined}
      aria-hidden={label ? undefined : true}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      className="shrink-0"
    >
      {STRINGS.map((i) => (
        <path key={i} d={`M${x(i)} 22V${y(ROWS) + 2}`} />
      ))}
      {[0, 1, 2, 3, 4].map((row) => (
        <path key={row} d={`M${x(0)} ${y(row)}H${x(5)}`} strokeWidth={row === 0 && base === 1 ? 5 : 1.8} />
      ))}
      {base > 1 && (
        <text x={left - 10} y={y(0) + 16} fontSize={14} fontWeight={800} textAnchor="end" fill="currentColor" stroke="none">
          {base}
        </text>
      )}
      {frets.map((fret, i) => {
        if (fret < 0) return <path key={i} d={`M${x(i) - 4} 7l8 8m0-8l-8 8`} />;
        if (fret === 0) return <circle key={i} cx={x(i)} cy={11} r={4.4} />;
        return (
          <circle key={i} cx={x(i)} cy={y(fret - base) + 10.5} r={7.4} fill={dot} stroke="currentColor" />
        );
      })}
    </svg>
  );
}
