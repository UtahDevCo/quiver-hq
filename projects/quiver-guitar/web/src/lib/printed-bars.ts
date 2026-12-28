import type { SongAST } from '@music-core';
import type { PrintedBar } from '@/api/client.ts';
import { measuresOf } from './song-shape.ts';

/** A song bar whose place on the page is known. */
export interface Anchor {
  bar: number;
  printed: number;
}

export interface Place {
  /** Which printed bar, or null when nothing was found on the page. */
  printed: number | null;
  /** False when the song and the page have different numbers of bars, so this is a guess. */
  sure: boolean;
}

interface Stretch {
  from: number;
  to: number;
  printedFrom: number;
  printedTo: number;
}

/** Pairs each printed line with the bars read from it. Older transcriptions didn't record lines, so the whole song is one stretch. */
function stretches(song: SongAST, printed: PrintedBar[]): Stretch[] {
  const lines = measuresOf(song).map((m) => m.line);
  const whole = [{ from: 0, to: lines.length - 1, printedFrom: 0, printedTo: printed.length - 1 }];
  const out: Stretch[] = [];
  for (const [bar, line] of lines.entries()) {
    const last = out.at(-1);
    if (last && lines[last.from] === line) {
      last.to = bar;
      continue;
    }
    const printedFrom = printed.findIndex((p) => p.line === line);
    if (!line || printedFrom < 0) return whole;
    out.push({ from: bar, to: bar, printedFrom, printedTo: printed.findLastIndex((p) => p.line === line) });
  }
  return out;
}

/** Where each bar of the song is printed. `moved` holds the places the player has put right. */
export function placeBars(song: SongAST, printed: PrintedBar[], moved: Anchor[]): Place[] {
  if (printed.length === 0) return measuresOf(song).map(() => ({ printed: null, sure: false }));
  return stretches(song, printed).flatMap((s) => {
    const own = moved.filter((a) => a.bar >= s.from && a.bar <= s.to);
    const agree = s.to - s.from === s.printedTo - s.printedFrom;
    const ends = [
      { bar: s.from, printed: s.printedFrom },
      { bar: s.to, printed: s.printedTo },
    ];
    const anchors = agree && own.length > 0 ? own : [...own, ...ends];
    return Array.from({ length: s.to - s.from + 1 }, (_, i) => {
      const bar = s.from + i;
      const nearest = anchors.reduce((a, b) => (Math.abs(b.bar - bar) < Math.abs(a.bar - bar) ? b : a));
      const at = nearest.printed + bar - nearest.bar;
      return { printed: Math.max(0, Math.min(printed.length - 1, at)), sure: agree || own.includes(nearest) };
    });
  });
}
