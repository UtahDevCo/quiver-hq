import { describe, expect, it } from 'vitest';
import * as alphaTab from '@coderline/alphatab';
import fixtureJson from '../../../../internal/testsong/fixture.json';
import {
  BUILTIN_VOICINGS,
  TUNING_PRESETS,
  applyScopedVoicingReplace,
  concertChordName,
  compileSongToAlphaTex,
} from '../index.ts';
import type { SongAST } from '../types.ts';

const fixture = fixtureJson as SongAST;

function parseWithAlphaTab(tex: string) {
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(tex, new alphaTab.Settings());
  return importer.readScore();
}

describe('alphaTex compiler verified against @coderline/alphatab', () => {
  it('compiles the fixture to Stage 1, Stage 2, and Stage 3 and parses cleanly with AlphaTexImporter', () => {
    const totalMeasures = fixture.sections.reduce((acc, s) => acc + s.measures.length, 0);

    for (const stage of [1, 2, 3] as const) {
      const tex = compileSongToAlphaTex(fixture, { stage });
      expect(tex).toContain('\\title "Fixture Song"');
      expect(tex).toContain('\\artist "Test Players"');
      expect(tex).toContain('\\tempo 90');
      expect(tex).toContain('\\instrument 25');
      expect(tex).toContain('\\tuning E4 B3 G3 D3 A2 E2');
      expect(tex).toContain('\\capo 2');

      const score = parseWithAlphaTab(tex);
      expect(score.title).toBe('Fixture Song');
      expect(score.artist).toBe('Test Players');
      expect(score.masterBars.length).toBe(totalMeasures);
      expect(score.tracks[0].staves[0].capo).toBe(2);
      expect(score.tracks[0].staves[0].stringTuning.tunings).toEqual([64, 59, 55, 50, 45, 40]);
    }
  });

  it('writes the staff at the pitch of the chord shapes, whatever the tuning and capo', () => {
    const written = (tuning: keyof typeof TUNING_PRESETS, displayCapo: number) =>
      parseWithAlphaTab(
        compileSongToAlphaTex(fixture, { stage: 1, writtenPitch: true, physicalTuning: TUNING_PRESETS[tuning], displayCapo }),
      ).tracks[0].staves[0].bars.flatMap((bar) =>
        bar.voices[0].beats.flatMap((beat) => beat.notes.map((note) => note.displayValue)),
      );
    const standard = written('e-standard', 0);
    const first = fixture.sections[0].measures[0].beats[0].notes[0];
    const open = TUNING_PRESETS['e-standard'].strings[6 - first.string];
    expect(standard).toContain(open + first.fret + 12);
    expect(written('e-standard', 4)).toEqual(standard);
    expect(written('eb-standard', 2)).toEqual(standard);
  });

  it('holds the previous chord until a chord named mid-bar arrives', () => {
    const note = [{ string: 5, fret: 3 }];
    const song: SongAST = {
      ...fixture,
      capo: 0,
      keySignature: 'C',
      sections: [
        {
          id: 'a',
          name: '',
          measures: [
            { index: 0, chord: 'C', beats: [{ duration: 2, chord: 'C', notes: note }, { duration: 2, notes: note }] },
            { index: 1, chord: 'Am', beats: [{ duration: 2, notes: note }, { duration: 2, chord: 'Am', notes: note }] },
          ],
        },
      ],
    };
    const names = parseWithAlphaTab(compileSongToAlphaTex(song, { stage: 2 })).tracks[0].staves[0].bars.map((bar) =>
      bar.voices[0].beats.map((b) => b.chord?.name ?? null),
    );
    expect(names).toEqual([['C', null], [null, 'Am']]);
    expect(['C', 'Am', 'G7'].map((c) => concertChordName(song, c, -1))).toEqual(['B', 'G#m', 'F#7']);
  });

  it('respects physicalTuning, displayCapo, and showConcertChords options', () => {
    const tex = compileSongToAlphaTex(fixture, {
      stage: 3,
      physicalTuning: TUNING_PRESETS['eb-standard'],
      displayCapo: 3,
      showConcertChords: true,
    });

    expect(tex).toContain('\\tuning Eb4 Bb3 Gb3 Db3 Ab2 Eb2');
    expect(tex).toContain('\\capo 3');
    // Written G + Capo 2 = Concert A
    expect(tex).toContain('ch "A"');
    // Stage 3 includes strum direction arrows
    expect(tex).toContain('ad');

    const score = parseWithAlphaTab(tex);
    expect(score.tracks[0].staves[0].capo).toBe(3);
    expect(score.tracks[0].staves[0].stringTuning.tunings).toEqual([63, 58, 54, 49, 44, 39]);
  });

  it('applies scoped voicingOverrides in Stage 3 compilation', () => {
    const barreG = BUILTIN_VOICINGS.G[2]; // [3, 5, 5, 4, 3, 3]
    const modified = applyScopedVoicingReplace(fixture, 'G', barreG, 'beat', {
      measureIndex: 0,
      beatIndex: 0,
    });

    const tex = compileSongToAlphaTex(modified, { stage: 3 });
    // First beat of measure 0 should emit the E-shape barre G frets
    expect(tex).toContain('(3.6 5.5 5.4 4.3 3.2 3.1).4');

    const totalMeasures = fixture.sections.reduce((acc, s) => acc + s.measures.length, 0);
    const score = parseWithAlphaTab(tex);
    expect(score.masterBars.length).toBe(totalMeasures);
  });
});
