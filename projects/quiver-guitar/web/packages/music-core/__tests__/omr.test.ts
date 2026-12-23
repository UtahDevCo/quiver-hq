import { describe, expect, it } from 'vitest';
import fixtureJson from '../../../../internal/testsong/fixture.json';
import {
  applyOmrMismatchFix,
  crossValidateStaffAndTab,
  TUNING_PRESETS,
} from '../index.ts';
import type {
  OmrBarAudit,
  OmrMismatch,
  OmrNoteCandidate,
  SongAST,
} from '../index.ts';

const fixture = fixtureJson as SongAST;
const E_STANDARD = TUNING_PRESETS['e-standard'].strings; // [40, 45, 50, 55, 59, 64]
const DROP_D = TUNING_PRESETS['drop-d'].strings; // [38, 45, 50, 55, 59, 64]

describe('Phase 3: Hybrid Staff+Tab OMR Mathematical Cross-Validator', () => {
  it('marks exact sounding match and +12 written guitar octave match as verified', () => {
    const candidates: OmrNoteCandidate[] = [
      // Exact sounding pitch: string 6 (E2=40) + fret 3 = 43 (G2)
      {
        measureIndex: 0,
        beatIndex: 0,
        string: 6,
        fret: 3,
        staffMidi: 43,
        staffConfidence: 0.96,
        tabConfidence: 0.94,
      },
      // +12 written guitar treble-clef octave: string 1 (E4=64) + fret 0 = 64 -> written 76 (E5)
      {
        measureIndex: 0,
        beatIndex: 1,
        string: 1,
        fret: 0,
        staffMidi: 76,
        staffConfidence: 0.92,
        tabConfidence: 0.9,
      },
      // +12 written octave on string 3 (G3=55) + fret 2 = 57 (A3) -> written 69 (A4)
      {
        measureIndex: 0,
        beatIndex: 2,
        string: 3,
        fret: 2,
        staffMidi: 69,
        staffConfidence: 0.95,
        tabConfidence: 0.95,
      },
    ];

    const audits: OmrBarAudit[] = crossValidateStaffAndTab(candidates, E_STANDARD, 2);

    expect(audits).toHaveLength(1);
    expect(audits[0].measureIndex).toBe(0);
    expect(audits[0].status).toBe('verified');
    expect(audits[0].mismatches).toEqual([]);
    expect(audits[0].confidence).toBeGreaterThanOrEqual(0.85);
  });

  it('detects 1-semitone tab misread (sounding & +12 written) as amber with exact suggestedFret', () => {
    const candidates: OmrNoteCandidate[] = [
      // Sounding pitch: string 6 (40) + fret 2 = 42, staff detected 43 -> +1 st -> suggest fret 3
      {
        measureIndex: 1,
        beatIndex: 0,
        string: 6,
        fret: 2,
        staffMidi: 43,
        staffConfidence: 0.95,
        tabConfidence: 0.9,
      },
      // Written +12 octave: string 2 (59) + fret 4 = 63, written staff detected 74 (sounding 62) -> -1 st -> suggest fret 3
      {
        measureIndex: 1,
        beatIndex: 1,
        string: 2,
        fret: 4,
        staffMidi: 74,
        staffConfidence: 0.93,
        tabConfidence: 0.91,
      },
    ];

    const audits = crossValidateStaffAndTab(candidates, E_STANDARD);

    expect(audits).toHaveLength(1);
    expect(audits[0].measureIndex).toBe(1);
    expect(audits[0].status).toBe('amber');
    expect(audits[0].mismatches).toHaveLength(2);

    expect(audits[0].mismatches[0]).toMatchObject({
      measureIndex: 1,
      beatIndex: 0,
      string: 6,
      fret: 2,
      expectedTabMidi: 42,
      detectedStaffMidi: 43,
      deltaSemitones: 1,
      suggestedFret: 3,
    });
    expect(audits[0].mismatches[0].message).toContain('suggest fret 3');

    expect(audits[0].mismatches[1]).toMatchObject({
      measureIndex: 1,
      beatIndex: 1,
      string: 2,
      fret: 4,
      expectedTabMidi: 63,
      detectedStaffMidi: 74,
      deltaSemitones: -1,
      suggestedFret: 3,
    });
    expect(audits[0].mismatches[1].message).toContain('suggest fret 3');
  });

  it('marks low-confidence bar without pitch mismatch as amber (0.5..0.85) and very low as error (<0.5)', () => {
    const candidates: OmrNoteCandidate[] = [
      // Bar 4: exact pitch match, but confidence 0.72 -> amber
      {
        measureIndex: 4,
        beatIndex: 0,
        string: 5,
        fret: 3,
        staffMidi: 48, // A2(45) + 3 = 48
        staffConfidence: 0.76,
        tabConfidence: 0.68,
      },
      // Bar 2: exact pitch match, but confidence 0.40 -> error
      {
        measureIndex: 2,
        beatIndex: 0,
        string: 4,
        fret: 2,
        staffMidi: 64, // D3(50) + 2 = 52 -> +12 written = 64
        staffConfidence: 0.45,
        tabConfidence: 0.35,
      },
    ];

    const audits = crossValidateStaffAndTab(candidates, E_STANDARD);

    // Audits are sorted ascending by measureIndex
    expect(audits.map((a) => a.measureIndex)).toEqual([2, 4]);

    expect(audits[0].status).toBe('error');
    expect(audits[0].confidence).toBeCloseTo(0.4, 4);
    expect(audits[0].mismatches).toEqual([]);

    expect(audits[1].status).toBe('amber');
    expect(audits[1].confidence).toBeCloseTo(0.72, 4);
    expect(audits[1].mismatches).toEqual([]);
  });

  it('returns suggestedFret: null when corrected fret falls outside 0..22 and supports alternate tunings', () => {
    const candidates: OmrNoteCandidate[] = [
      // String 6 in Drop D is 38 (D2). Tab fret 0 = 38, staff = 35 (-3 st -> fret -3, impossible)
      {
        measureIndex: 0,
        beatIndex: 0,
        string: 6,
        fret: 0,
        staffMidi: 35,
        staffConfidence: 0.9,
        tabConfidence: 0.9,
      },
      // String 6 in Drop D: fret 0 = 38, exact match with 38
      {
        measureIndex: 0,
        beatIndex: 1,
        string: 6,
        fret: 0,
        staffMidi: 38,
        staffConfidence: 0.95,
        tabConfidence: 0.95,
      },
    ];

    const audits = crossValidateStaffAndTab(candidates, DROP_D);
    expect(audits).toHaveLength(1);
    expect(audits[0].status).toBe('amber');
    expect(audits[0].mismatches).toHaveLength(1);
    expect(audits[0].mismatches[0].deltaSemitones).toBe(-3);
    expect(audits[0].mismatches[0].suggestedFret).toBeNull();
  });

  it('returns empty array for empty candidates', () => {
    expect(crossValidateStaffAndTab([], E_STANDARD)).toEqual([]);
  });

  it('applyOmrMismatchFix immutably updates the target note in fixture.json without mutating the original AST', () => {
    // Measure 0, beat 0, string 6 in fixture.json is currently { string: 6, fret: 3, finger: 3 }
    const originalSnapshot = JSON.stringify(fixture);
    const originalNote = fixture.sections[0].measures[0].beats[0].notes.find((n) => n.string === 6);
    expect(originalNote).toMatchObject({ string: 6, fret: 3, finger: 3 });

    // Suppose OMR detected staffMidi = 44 (G#2) instead of 43 (G2), suggesting fret 4
    const [audit] = crossValidateStaffAndTab(
      [
        {
          measureIndex: 0,
          beatIndex: 0,
          string: 6,
          fret: 3,
          staffMidi: 44,
          staffConfidence: 0.94,
          tabConfidence: 0.9,
        },
      ],
      fixture.tuning.strings,
      fixture.capo,
    );

    expect(audit.status).toBe('amber');
    expect(audit.mismatches).toHaveLength(1);
    const mismatch = audit.mismatches[0];
    expect(mismatch.suggestedFret).toBe(4);

    const fixedSong = applyOmrMismatchFix(fixture, mismatch);

    // Original AST must remain completely untouched
    expect(JSON.stringify(fixture)).toBe(originalSnapshot);
    expect(fixture.sections[0].measures[0].beats[0].notes.find((n) => n.string === 6)?.fret).toBe(3);

    // Returned AST has updated fret while preserving finger and sibling notes
    expect(fixedSong).not.toBe(fixture);
    expect(fixedSong.sections[0]).not.toBe(fixture.sections[0]);
    expect(fixedSong.sections[0].measures[0]).not.toBe(fixture.sections[0].measures[0]);
    expect(fixedSong.sections[0].measures[0].beats[0]).not.toBe(
      fixture.sections[0].measures[0].beats[0],
    );

    const updatedNote = fixedSong.sections[0].measures[0].beats[0].notes.find(
      (n) => n.string === 6,
    );
    expect(updatedNote).toMatchObject({ string: 6, fret: 4, finger: 3 });

    // Unaffected beats/sections preserve structural sharing
    expect(fixedSong.sections[0].measures[0].beats[1]).toBe(
      fixture.sections[0].measures[0].beats[1],
    );
    if (fixture.sections.length > 1) {
      expect(fixedSong.sections[1]).toBe(fixture.sections[1]);
    }
  });

  it('applyOmrMismatchFix returns original song reference when suggestedFret is null or target is missing', () => {
    const nullSuggestion: OmrMismatch = {
      measureIndex: 0,
      beatIndex: 0,
      string: 6,
      fret: 3,
      expectedTabMidi: 43,
      detectedStaffMidi: 35,
      deltaSemitones: -8,
      suggestedFret: null,
      message: 'Out of range',
    };
    expect(applyOmrMismatchFix(fixture, nullSuggestion)).toBe(fixture);

    const missingTarget: OmrMismatch = {
      measureIndex: 9999,
      beatIndex: 0,
      string: 6,
      fret: 3,
      expectedTabMidi: 43,
      detectedStaffMidi: 44,
      deltaSemitones: 1,
      suggestedFret: 4,
      message: 'Non-existent bar',
    };
    expect(applyOmrMismatchFix(fixture, missingTarget)).toBe(fixture);
  });
});
