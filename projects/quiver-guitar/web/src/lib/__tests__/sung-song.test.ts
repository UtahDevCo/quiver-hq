import { describe, expect, it } from 'vitest';
import { TUNING_PRESETS, type SongAST } from '@music-core';
import { lyricLines, sungBarCount } from '../song-shape.ts';
import { sungSong } from '../sung-song.ts';

const beat = (extra: object) => ({ duration: 4, notes: [{ string: 1, fret: 3 }], ...extra });
const song = {
  id: 's', title: 'T', artist: '', tempo: 100, keySignature: 'C', capo: 0, syncPoints: [], voicingOverrides: {},
  timeSignature: { numerator: 2, denominator: 4 },
  tuning: TUNING_PRESETS['e-standard'],
  sections: [
    {
      id: 'a', name: 'A',
      measures: [
        { index: 0, beats: [beat({ chord: 'C' }), beat({})] },
        { index: 1, beats: [beat({ lyric: 'One', verses: ['Two'] }), beat({ chord: 'G' })] },
        { index: 2, beats: [beat({ lyric: 'more', verses: ['again'] }), beat({})] },
        { index: 3, beats: [beat({}), beat({})] },
      ],
    },
  ],
} as unknown as SongAST;

describe('sungSong', () => {
  const measures = (s: SongAST) => sungSong(s, s.tuning).sections[0].measures;

  it('plays the bars of each verse where its words are highlighted', () => {
    expect(measures(song).map((m) => m.index)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(measures(song)).toHaveLength(sungBarCount(song));
    expect(lyricLines(song).find((l) => l.verse === 1)?.start).toBe(4);
  });

  it('strums each chord as it arrives when the notes were left out', () => {
    const wordsOnly = {
      ...song,
      sections: song.sections.map((s) => ({ ...s, measures: s.measures.map((m) => ({ ...m, beats: m.beats.map((b) => ({ ...b, notes: [] })) })) })),
    };
    const strummed = measures(wordsOnly).map((m) => m.beats.map((b) => b.notes.length > 0));
    expect(strummed.slice(0, 4)).toEqual([[true, false], [true, true], [true, false], [true, false]]);
    expect(measures(wordsOnly)[0].beats[0].notes.map((n) => `${n.string}:${n.fret}`)).toEqual(['5:3', '4:2', '3:0', '2:1', '1:0']);
  });
});
