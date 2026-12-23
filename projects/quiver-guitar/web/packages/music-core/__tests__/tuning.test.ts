import { describe, expect, it } from 'vitest';
import fixtureJson from '../../../../internal/testsong/fixture.json';
import {
  TUNING_PRESETS,
  computeCapoCompensation,
  getConcertMidi,
  getIntervalLabel,
  midiToNoteName,
  noteNameToPitchClass,
  recommendCapoSweetSpots,
  transposeChordSymbol,
} from '../index.ts';
import type { GuitarProfile, SongAST } from '../types.ts';

const fixture = fixtureJson as SongAST;

describe('tuning & capo intelligence', () => {
  it('provides all 7 built-in tuning presets with valid 6-string MIDI arrays and labels', () => {
    const expectedIds = [
      'e-standard',
      'eb-standard',
      'drop-d',
      'drop-db',
      'dadgad',
      'open-g',
      'open-d',
    ];
    for (const id of expectedIds) {
      const preset = TUNING_PRESETS[id];
      expect(preset).toBeDefined();
      expect(preset.strings).toHaveLength(6);
      expect(preset.labels).toHaveLength(6);
    }
    expect(TUNING_PRESETS['e-standard'].strings).toEqual([40, 45, 50, 55, 59, 64]);
    expect(TUNING_PRESETS['eb-standard'].strings).toEqual([39, 44, 49, 54, 58, 63]);
    expect(TUNING_PRESETS.dadgad.strings).toEqual([38, 45, 50, 55, 57, 62]);
  });

  it('converts MIDI pitches to note names and note names to pitch classes', () => {
    expect(midiToNoteName(40)).toBe('E2');
    expect(midiToNoteName(64)).toBe('E4');
    expect(midiToNoteName(60)).toBe('C4');
    expect(midiToNoteName(39, true)).toBe('Eb2');
    expect(midiToNoteName(63, true)).toBe('Eb4');

    expect(noteNameToPitchClass('C')).toBe(0);
    expect(noteNameToPitchClass('C#')).toBe(1);
    expect(noteNameToPitchClass('Db3')).toBe(1);
    expect(noteNameToPitchClass('F#')).toBe(6);
    expect(noteNameToPitchClass('Bb')).toBe(10);
    expect(noteNameToPitchClass('E2')).toBe(4);
  });

  it('transposes chords including qualities and slash bass notes', () => {
    expect(transposeChordSymbol('G', 2)).toBe('A');
    expect(transposeChordSymbol('F#m', 2)).toBe('G#m');
    expect(transposeChordSymbol('Bm7', 2)).toBe('C#m7');
    expect(transposeChordSymbol('A/E', 2)).toBe('B/F#');
    expect(transposeChordSymbol('G/B', 2)).toBe('A/C#');
    expect(transposeChordSymbol('D/E', 2)).toBe('E/F#');
    expect(transposeChordSymbol('Cadd9', -2)).toBe('Bbadd9');
    expect(transposeChordSymbol('Dsus4', 3)).toBe('Fsus4');
    expect(transposeChordSymbol('N.C.', 5)).toBe('N.C.');
  });

  it('computes concert MIDI and chord-tone interval labels accurately', () => {
    const eStd = TUNING_PRESETS['e-standard'].strings;
    // the fixture: E Standard + Capo 2, G chord (string 6 fret 3 -> 40 + 2 + 3 = 45 = A2)
    const bassMidi = getConcertMidi(eStd, 2, 6, 3);
    expect(bassMidi).toBe(45);
    expect(getIntervalLabel(bassMidi, 'G', 2)).toBe('R');

    // String 3 open at Capo 2 -> 55 + 2 + 0 = 57 = A3 -> Root of G (capo 2 = A)
    expect(getIntervalLabel(getConcertMidi(eStd, 2, 3, 0), 'G', 2)).toBe('R');
    // String 2 open at Capo 2 -> 59 + 2 + 0 = 61 = C#4 -> Major 3rd of G (capo 2 = A)
    expect(getIntervalLabel(getConcertMidi(eStd, 2, 2, 0), 'G', 2)).toBe('3');
    // String 4 open at Capo 2 -> 50 + 2 + 0 = 52 = E3 -> 5th of G (capo 2 = A)
    expect(getIntervalLabel(getConcertMidi(eStd, 2, 4, 0), 'G', 2)).toBe('5');

    // Bm7: B(11), D(2=b3), F#(6=5), A(9=b7) at capo 0
    expect(getIntervalLabel(50, 'Bm7', 0)).toBe('b3');
    expect(getIntervalLabel(57, 'Bm7', 0)).toBe('b7');
    // Cadd9: D (62) is 9th of C
    expect(getIntervalLabel(62, 'Cadd9', 0)).toBe('9');
  });

  it('computes Eb Standard capo compensation for the fixture (E Standard + Capo 2 -> Capo 3 or -1 st)', () => {
    const ebProfile: GuitarProfile = {
      id: 'default',
      name: 'My Acoustic (Eb Standard)',
      tuningId: 'eb-standard',
      tuningName: 'Eb Standard',
      strings: TUNING_PRESETS['eb-standard'].strings,
      defaultCapoMode: 'compensate',
    };

    const advice = computeCapoCompensation(fixture.tuning, fixture.capo, ebProfile);
    expect(advice.needsCompensation).toBe(true);
    expect(advice.isUniformShift).toBe(true);
    expect(advice.deltaSemitones).toBe(-1);
    expect(advice.compensatedCapo).toBe(3);
    expect(advice.audioPitchShiftSemitones).toBe(-1);
    expect(advice.summary).toContain('Eb Standard');
    expect(advice.summary).toContain('Fret 3');
    expect(advice.summary).toContain('-1 st');
  });

  it('reports exact per-string retune deltas for non-uniform tuning differences (Drop D vs Eb Standard)', () => {
    const ebProfile: GuitarProfile = {
      id: 'eb',
      name: 'Eb Acoustic',
      tuningId: 'eb-standard',
      tuningName: 'Eb Standard',
      strings: TUNING_PRESETS['eb-standard'].strings,
      defaultCapoMode: 'compensate',
    };

    const advice = computeCapoCompensation(TUNING_PRESETS['drop-d'], 0, ebProfile);
    expect(advice.needsCompensation).toBe(true);
    expect(advice.isUniformShift).toBe(false);
    expect(advice.compensatedCapo).toBeNull();
    // String 6: Eb2(39) -> D2(38) is -1 st; Strings 5..1: Eb-std -> E-std is +1 st
    expect(advice.retuneInstructions).toHaveLength(6);
    expect(advice.retuneInstructions[0]).toContain('String 6: -1 st');
    expect(advice.retuneInstructions[1]).toContain('String 5: +1 st');
  });

  it('recommends capo sweet spots for the fixture chords in concert pitch', () => {
    const writtenChords: string[] = [];
    for (const sec of fixture.sections) {
      for (const m of sec.measures) {
        if (m.chord) writtenChords.push(m.chord);
        for (const b of m.beats) {
          if (b.chord) writtenChords.push(b.chord);
        }
      }
    }

    // Pass written chords with sourceCapo = fixture.capo (2) on E Standard
    const recsEStd = recommendCapoSweetSpots(writtenChords, TUNING_PRESETS['e-standard'], fixture.capo);
    expect(recsEStd).toHaveLength(10);
    // Capo 2 should be the #1 or #2 sweet spot (giving G, A, Em, C, D, A/E, G/B, D/E)
    const capo2 = recsEStd.find((r) => r.capo === 2)!;
    expect(capo2.openChordCount).toBeGreaterThanOrEqual(7);
    expect(recsEStd[0].capo).toBe(2);

    // On Eb Standard guitar, Capo 3 produces the exact same open shapes!
    const recsEbStd = recommendCapoSweetSpots(writtenChords, TUNING_PRESETS['eb-standard'], fixture.capo);
    expect(recsEbStd[0].capo).toBe(3);
  });
});
