import { describe, expect, it } from 'vitest';
import type { SongAST } from '@music-core';
import { readPastedWords, readSplit, syllablesOf } from '../pasted-words.ts';
import { beatForTap, keepTaps, liftFrom, placeWords, type Tap } from '../place-words.ts';
import { lyricLines, sungBarCount } from '../song-shape.ts';
import { splitWord } from '../syllables.ts';

const texts = (text: string, splits = {}) => syllablesOf(readPastedWords(text, splits)).map((s) => s.text);

function song(bars: number, beats = 4): SongAST {
  const measures = Array.from({ length: bars }, (_, index) => ({
    index,
    beats: Array.from({ length: beats }, (_, b) => ({ duration: 4, notes: [], ...(b === 0 ? { chord: 'G' } : {}) })),
  }));
  return { sections: [{ id: 's', name: '', measures }] } as unknown as SongAST;
}

const starts = Array.from({ length: 8 }, (_, i) => ({ bar: Math.floor(i / 4), beat: i % 4, tick: i * 960 }));

describe('splitting pasted words', () => {
  it('cuts words into sung syllables', () => {
    const words = ['Amazing,', 'grace', '“Little', 'night', 'every', 'wondering', 'can’t', 'loved', 'river', 'beautiful'];
    expect(words.map((w) => splitWord(w).join('|'))).toEqual([
      'A|maz|ing,', 'grace', '“Lit|tle', 'night', 'eve|ry', 'won|der|ing', 'can’t', 'loved', 'ri|ver', 'beau|ti|ful',
    ]);
  });
  it('leaves out chords, section names and tabs of chord names', () => {
    const pasted = '[Verse 1]\nG      C/E   F#m7\nA [G]well-known [C]road\n\nChorus:\nHello\n| G | D |\nA';
    expect(texts(pasted)).toEqual(['A', 'well\u2011', 'known', 'road', 'Hel-', 'lo', 'A']);
  });
  it('uses the player’s own split everywhere the word appears', () => {
    expect(readSplit('flower', 'flow-er')).toBe('flow-er');
    expect(readSplit('flower', 'flow-ers')).toBeNull();
    expect(texts('“Flower, flower', { flower: 'flow-er' })).toEqual(['“Flow-', 'er,', 'flow-', 'er']);
  });
});

describe('placing taps', () => {
  const last: Tap = { bar: 0, beat: 1, verse: 0 };
  it('goes to the nearest beat', () => {
    expect([400, 500, 1000].map((t) => beatForTap(starts, t, undefined, false)?.tick)).toEqual([0, 960, 960]);
  });
  it('moves on when the nearest beat has its syllable already, and shares it when tapped at once', () => {
    expect(beatForTap(starts, 960 + 400, last, false)?.tick).toBe(1920);
    expect(beatForTap(starts, 960 + 100, last, false)?.tick).toBe(960);
  });
  it('ignores tapping along on the run-up', () => {
    expect(beatForTap(starts, 0, last, true)).toBeNull();
    expect(beatForTap(starts, 1900, last, true)?.tick).toBe(1920);
  });
  it('lifts a bar and everything after it', () => {
    const taps = [0, 1, 2].map((bar) => ({ bar, beat: 0, verse: 0 })).concat({ bar: 0, beat: 0, verse: 1 });
    expect(liftFrom(taps, 1, 0)).toHaveLength(1);
    expect(liftFrom(taps, 0, 1)).toHaveLength(3);
    expect(liftFrom(taps, 5, 1)).toHaveLength(4);
  });
  it('keeps the taps up to the first changed syllable', () => {
    const read = (t: string) => syllablesOf(readPastedWords(t));
    const taps = [0, 1, 2].map((beat) => ({ bar: 0, beat, verse: 0 }));
    expect(keepTaps(read('one two three'), read('one two four'), taps)).toHaveLength(2);
  });
});

describe('singing what was tapped', () => {
  it('shows each verse as its own lines, broken where the words were', () => {
    const words = syllablesOf(readPastedWords('Hello well-known\nroad\nSecond time'));
    const taps: Tap[] = [
      [0, 0, 0], [0, 1, 0], [0, 2, 0], [0, 3, 0], [1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 1],
    ].map(([bar, beat, verse]) => ({ bar, beat, verse }));
    const placed = placeWords(song(3), words, taps);
    expect(placed.sections[0].measures[1].beats.slice(0, 2)).toEqual([
      { duration: 4, notes: [], chord: 'G', lyric: 'road', verses: ['Se-'], lineStarts: [0, 1] },
      { duration: 4, notes: [], verses: ['cond time'] },
    ]);
    expect(lyricLines(placed).map((l) => [l.start, l.verse, l.bits.map((b) => b.words).join('|')])).toEqual([
      [0, 0, 'Hello well\u2011known'], [1, 0, 'road'], [3, 1, 'Second time'],
    ]);
    expect(sungBarCount(placed)).toBe(4);
    expect(placeWords(placed, [], [])).toEqual(song(3));
  });
});
