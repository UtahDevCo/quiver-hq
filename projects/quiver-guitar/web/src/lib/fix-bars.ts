import type { Beat, Measure, SongAST } from '@music-core';
import { beatLength, measuresOf } from './song-shape.ts';

/** How long after a wrong note someone presses the button. */
const REACTION_MS = 400;

/** The bar a press was about: whatever was sounding a moment earlier, but never music from before Play was pressed. */
export function barHeard(starts: Array<{ bar: number; tick: number }>, tick: number, ticksPerMs: number, playedFrom: number): number {
  const heard = Math.max(playedFrom, tick - REACTION_MS * ticksPerMs);
  return starts.findLast((s) => s.tick <= heard)?.bar ?? 0;
}

const tidy = (measure: Measure) =>
  measure.beats.map((b) => [
    b.duration,
    Boolean(b.dotted),
    Boolean(b.triplet),
    b.notes
      .map((n) => [n.string, n.fret, n.technique ?? ''].join('/'))
      .sort()
      .join(' '),
  ]);

export function playsTheSame(a: Measure, b: Measure): boolean {
  return JSON.stringify(tidy(a)) === JSON.stringify(tidy(b));
}

function onsets(beats: Beat[]): number[] {
  let at = 0;
  return beats.map((b) => {
    const start = at;
    at += beatLength(b);
    return start;
  });
}

function nearestBeat(starts: number[], at: number): number {
  return starts.reduce((best, s, i) => (Math.abs(s - at) < Math.abs(starts[best] - at) ? i : best), 0);
}

const bare = ({ lyric: _lyric, verses: _verses, lineStarts: _lineStarts, ...beat }: Beat): Beat => beat;

/** Puts the words from one version of a bar under the nearest beats of another. */
function moveWords(from: Beat[], to: Beat[]): Beat[] {
  const out = to.map(bare);
  if (out.length === 0) return out;
  const starts = onsets(to);
  onsets(from).forEach((at, i) => {
    const { lyric, verses = [], lineStarts = [] } = from[i];
    if (!lyric && verses.length === 0 && lineStarts.length === 0) return;
    const beat = out[nearestBeat(starts, at)];
    const join = (a = '', b = '') => [a, b].filter(Boolean).join(' ');
    const words = join(beat.lyric, lyric);
    if (words) beat.lyric = words;
    const later = Array.from({ length: Math.max(verses.length, beat.verses?.length ?? 0) }, (_, v) => join(beat.verses?.[v], verses[v]));
    if (later.length > 0) beat.verses = later;
    const opens = [...new Set([...(beat.lineStarts ?? []), ...lineStarts])];
    if (opens.length > 0) beat.lineStarts = opens;
  });
  return out;
}

/** Replaces one bar with a new reading. Words the player tapped in stay, and so do the shapes they chose for its chords. */
export function withReading(song: SongAST, bar: number, reading: Measure): SongAST {
  const old = measuresOf(song)[bar];
  const tapped = measuresOf(song).some((m) => m.beats.some((b) => b.lineStarts));
  const { check: _check, line: _line, ...read } = reading;
  const next: Measure = {
    ...read,
    index: old.index,
    ...(old.line ? { line: old.line } : {}),
    beats: tapped ? moveWords(old.beats, reading.beats) : reading.beats,
  };
  const voicingOverrides = Object.fromEntries(
    Object.entries(song.voicingOverrides ?? {}).flatMap(([key, shape]) => {
      const [b, beat] = key.split(':').map(Number);
      if (b !== bar) return [[key, shape]];
      const chord = old.beats[beat]?.chord ?? (beat === 0 ? old.chord : undefined);
      const at = next.beats.findIndex((x) => x.chord && x.chord === chord);
      return at < 0 ? [] : [[`${bar}:${at}`, shape]];
    }),
  );
  return {
    ...song,
    voicingOverrides,
    sections: song.sections.map((s) => ({ ...s, measures: s.measures.map((m) => (m === old ? next : m)) })),
  };
}

/** The old bar and the new one as a tiny song, so both can be seen and heard without touching the real one. */
export function comparison(song: SongAST, versions: Measure[]): SongAST {
  const measures = versions.map((m, index) => ({ ...m, index }));
  return { ...song, voicingOverrides: {}, sections: [{ id: 'compare', name: '', measures }] };
}
