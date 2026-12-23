import { describe, expect, it } from 'vitest';
import type { SongAST } from '@music-core';
import amazingGrace from '../../../../internal/seeddata/songs/amazing-grace.json';
import { barGroups, chordRows, chordSpans, lyricLines } from '../song-shape.ts';

const song = amazingGrace as unknown as SongAST;

describe('lyricLines', () => {
  it('breaks a hymn where the singer breathes and joins split words', () => {
    const text = lyricLines(song).map((l) => l.bits.map((b) => b.words).join(' ').replace(/- /g, '').replace(/\s+/g, ' ').trim());
    expect(text).toEqual([
      'Amazing grace! How sweet the sound',
      'That saved a wretch like me!',
      'I once was lost, but now am found;',
      'Was blind, but now I see.',
    ]);
  });
});

describe('barGroups', () => {
  it('keeps the bar map to 16 buttons or fewer in a 137-bar song', () => {
    const measure = song.sections[0].measures[1];
    const measures = Array.from({ length: 137 }, (_, index) => ({ ...measure, index }));
    const groups = barGroups({ ...song, sections: [{ id: 'a', name: '', measures }] });
    expect(groups.length).toBeLessThanOrEqual(16);
    expect(groups.at(-1)!.to).toBe(136);
  });
});

describe('chordSpans', () => {
  const cells = (s: SongAST) => chordSpans(s).map((c) => `${c.chord}: ${c.words}`);

  it('keeps every word sung over one chord together, across bar lines', () => {
    expect(cells(song)).toEqual([
      'C: Amazing grace!',
      'G7: How',
      'Am: sweet',
      'F: the',
      'C: sound That saved a wretch',
      'G7: like',
      'C: me! I once was lost, but',
      'F: now am',
      'C: found; Was',
      'Am: blind,',
      'C: but now',
      'G7: I',
      'C: see.',
    ]);
  });

  it('loses no time and no cells when it lays out rows', () => {
    expect(chordRows(song).flat().map((c) => c.length)).toEqual(chordSpans(song).map((c) => c.length));
  });
});
