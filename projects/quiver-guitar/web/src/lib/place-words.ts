import type { Beat, SongAST } from '@music-core';
import type { Syllable } from './pasted-words.ts';

export interface Tap {
  bar: number;
  beat: number;
  /** 0 is the first time through the music. */
  verse: number;
}

export interface BeatStart {
  bar: number;
  beat: number;
  tick: number;
}

/** Past this much of a beat that already has its syllable, a tap means the next one. */
const NEXT_BEAT_FROM = 0.3;

/**
 * The beat a tap was meant for. Null when the player is only tapping along with words that are
 * already placed, which happens on the run-up after an undo.
 */
export function beatForTap(starts: BeatStart[], tick: number, last: Tap | undefined, runUp: boolean): BeatStart | null {
  if (starts.length === 0) return null;
  let i = starts.findLastIndex((s) => s.tick <= tick);
  if (i < 0) i = 0;
  const next = starts[i + 1];
  if (next && next.tick - tick < tick - starts[i].tick) i += 1;
  if (!last) return starts[i];
  const taken = starts.findIndex((s) => s.bar === last.bar && s.beat === last.beat);
  if (i > taken) return starts[i];
  if (runUp) return null;
  const after = starts[taken + 1];
  if (after && (tick - starts[taken].tick) / (after.tick - starts[taken].tick) > NEXT_BEAT_FROM) return after;
  return starts[taken];
}

/** Taps are in singing order, so lifting a bar lifts everything after it in that verse too. */
export function liftFrom(taps: Tap[], bar: number, verse: number): Tap[] {
  const cut = taps.findIndex((t) => t.verse > verse || (t.verse === verse && t.bar >= bar));
  return cut < 0 ? taps : taps.slice(0, cut);
}

/** After the words are edited, a tap still counts if every syllable up to it is the same. */
export function keepTaps(old: Syllable[], next: Syllable[], taps: Tap[]): Tap[] {
  let same = 0;
  while (same < old.length && same < next.length && old[same].text === next[same].text) same += 1;
  return taps.slice(0, same);
}

export function wordsAt(syllables: Syllable[], taps: Tap[], verse: number): Map<string, string> {
  const words = new Map<string, string>();
  taps.forEach((t, i) => {
    if (t.verse !== verse || !syllables[i]) return;
    const key = `${t.bar}:${t.beat}`;
    const there = words.get(key);
    words.set(key, there ? `${there} ${syllables[i].text}` : syllables[i].text);
  });
  return words;
}

/** Replaces all the song's words with the tapped ones. */
export function placeWords(song: SongAST, syllables: Syllable[], taps: Tap[]): SongAST {
  const verses = Array.from({ length: (taps.at(-1)?.verse ?? -1) + 1 }, (_, v) => wordsAt(syllables, taps, v));
  const opens = new Map<string, number[]>();
  taps.forEach((t, i) => {
    if (!syllables[i]?.opensLine) return;
    const key = `${t.bar}:${t.beat}`;
    opens.set(key, [...new Set([...(opens.get(key) ?? []), t.verse])]);
  });
  return {
    ...song,
    sections: song.sections.map((section) => ({
      ...section,
      measures: section.measures.map((measure) => ({
        ...measure,
        beats: measure.beats.map((beat, b): Beat => {
          const { lyric: _lyric, verses: _verses, lineStarts: _lineStarts, ...bare } = beat;
          const key = `${measure.index}:${b}`;
          const [first, ...later] = verses.map((v) => v.get(key) ?? '');
          while (later.at(-1) === '') later.pop();
          return {
            ...bare,
            ...(first ? { lyric: first } : {}),
            ...(later.length > 0 ? { verses: later } : {}),
            ...(opens.has(key) ? { lineStarts: opens.get(key) } : {}),
          };
        }),
      })),
    })),
  };
}
