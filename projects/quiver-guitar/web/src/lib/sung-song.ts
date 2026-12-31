import type { Beat, GuitarTuning, Measure, SongAST } from '@music-core';
import { flattenBeats, shapeFor, sungBarRanges } from './song-shape.ts';

/**
 * The song as it's sung: every verse written out one after another, so a bar's number counts the bars
 * sung so far. A song shared without its notes gets each chord strummed as it arrives.
 */
export function sungSong(song: SongAST, tuning: GuitarTuning): SongAST {
  const flat = flattenBeats(song);
  const strummed = !flat.some((b) => b.data.notes.length > 0);
  const strums = new Map<Beat, Beat['notes']>();
  if (strummed) {
    let last: (typeof flat)[number] | undefined;
    for (const b of flat) {
      if (b.bar !== last?.bar || b.chord !== last.chord) strums.set(b.data, strum(shapeFor(song, b, tuning)?.frets));
      last = b;
    }
  }
  const bars = song.sections.flatMap((s) => s.measures);
  const measures: Measure[] = sungBarRanges(song)
    .flatMap(({ from, to }) => bars.filter((m) => m.index >= from && m.index <= to))
    .map((m, index) => ({
      index,
      beats: m.beats.map((b) => ({ ...b, chord: undefined, lyric: undefined, verses: undefined, notes: strummed ? (strums.get(b) ?? []) : b.notes })),
    }));
  return { ...song, voicingOverrides: {}, sections: [{ id: 'sung', name: '', measures }] };
}

/** Rings on, because the beats after it are rests. */
function strum(frets: number[] = []): Beat['notes'] {
  return frets.flatMap((fret, i) => (fret < 0 ? [] : [{ string: 6 - i, fret, technique: 'lr' as const }]));
}
