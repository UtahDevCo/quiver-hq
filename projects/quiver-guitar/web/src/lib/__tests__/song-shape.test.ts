import { describe, expect, it } from 'vitest';
import type { SongAST } from '@music-core';
import amazingGrace from '../../../../internal/seeddata/songs/amazing-grace.json';
import { barGroups, lyricLines } from '../song-shape.ts';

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
