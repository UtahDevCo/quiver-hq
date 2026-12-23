import { describe, expect, it } from 'vitest';
import fixtureJson from '../../../../internal/testsong/fixture.json';
import {
  BUILTIN_VOICINGS,
  TUNING_PRESETS,
  applyScopedVoicingReplace,
  getVoicingsForChord,
  parseChordFormula,
  solveAltTuningVoicings,
  validateVoicingChecksum,
} from '../index.ts';
import type { SongAST } from '../types.ts';

const fixture = fixtureJson as SongAST;

describe('voicings dictionary, alt-tuning solver & scoped replace', () => {
  it('validates every single built-in voicing against E Standard checksum', () => {
    const eStd = TUNING_PRESETS['e-standard'].strings;
    const chordKeys = Object.keys(BUILTIN_VOICINGS);
    expect(chordKeys.length).toBeGreaterThanOrEqual(30);

    for (const chord of chordKeys) {
      for (const voicing of BUILTIN_VOICINGS[chord]) {
        const res = validateVoicingChecksum(voicing, eStd);
        expect(res.valid, `Built-in voicing ${voicing.name} for ${chord} failed checksum`).toBe(true);
      }
    }
  });

  it('covers every chord used in the fixture', () => {
    const chords = new Set<string>();
    for (const sec of fixture.sections) {
      for (const m of sec.measures) {
        if (m.chord) chords.add(m.chord);
        for (const b of m.beats) {
          if (b.chord) chords.add(b.chord);
        }
      }
    }

    for (const chord of chords) {
      const voicings = getVoicingsForChord(chord, TUNING_PRESETS['e-standard']);
      expect(voicings.length, `No voicings found for the fixture chord ${chord}`).toBeGreaterThan(0);
    }
  });

  it('parses chord formulas accurately including slash chords and extensions', () => {
    const g = parseChordFormula('G');
    expect(g.rootPc).toBe(7);
    expect(g.bassPc).toBe(7);
    expect(g.intervals).toEqual([0, 4, 7]);

    const bm7 = parseChordFormula('Bm7');
    expect(bm7.rootPc).toBe(11);
    expect(bm7.intervals).toEqual([0, 3, 7, 10]);

    const aOverE = parseChordFormula('A/E');
    expect(aOverE.rootPc).toBe(9);
    expect(aOverE.bassPc).toBe(4);
    expect(aOverE.intervals).toEqual([0, 4, 7]);
  });

  it('solves valid voicings in DADGAD, Drop D, Open G, and Eb Standard with checksum verification', () => {
    const testCases: Array<{ tuningId: string; chords: string[] }> = [
      { tuningId: 'dadgad', chords: ['D', 'G', 'A', 'Bm7', 'Em'] },
      { tuningId: 'drop-d', chords: ['D', 'G', 'A', 'Bm7', 'F#m'] },
      { tuningId: 'open-g', chords: ['G', 'C', 'D', 'Em', 'Am'] },
      { tuningId: 'eb-standard', chords: ['G', 'C', 'D', 'Em', 'F#m7'] },
    ];

    for (const { tuningId, chords } of testCases) {
      const tuning = TUNING_PRESETS[tuningId];
      for (const chord of chords) {
        const solved = solveAltTuningVoicings(chord, tuning.strings, 0, {
          maxSpan: 4,
          limit: 5,
        });
        expect(
          solved.length,
          `Expected solver to find voicings for ${chord} in ${tuning.name}`,
        ).toBeGreaterThan(0);

        for (const voicing of solved) {
          const check = validateVoicingChecksum(voicing, tuning.strings);
          expect(
            check.valid,
            `Solved voicing ${JSON.stringify(voicing.frets)} for ${chord} in ${tuning.name} failed checksum`,
          ).toBe(true);

          // Verify hand span <= 4
          const nonZero = voicing.frets.filter((f) => f > 0);
          if (nonZero.length > 1) {
            expect(Math.max(...nonZero) - Math.min(...nonZero)).toBeLessThanOrEqual(4);
          }
        }
      }
    }
  });

  it('applies scoped voicing replacements immutably for beat, section, and song scopes', () => {
    const altG = BUILTIN_VOICINGS.G[2]; // E-Shape Barre (3rd)

    const beatUpdated = applyScopedVoicingReplace(fixture, 'G', altG, 'beat', {
      measureIndex: 0,
      beatIndex: 0,
    });
    expect(beatUpdated).not.toBe(fixture);
    expect(fixture.voicingOverrides).toEqual({});
    expect(beatUpdated.voicingOverrides['0:0']).toEqual(altG);

    const sectionUpdated = applyScopedVoicingReplace(beatUpdated, 'G', altG, 'section', {
      sectionId: 'chorus',
    });
    expect(sectionUpdated.voicingOverrides['chorus:G']).toEqual(altG);
    expect(sectionUpdated.voicingOverrides['0:0']).toEqual(altG);

    const songUpdated = applyScopedVoicingReplace(sectionUpdated, 'G', altG, 'song');
    expect(songUpdated.voicingOverrides['G']).toEqual(altG);
  });
});
