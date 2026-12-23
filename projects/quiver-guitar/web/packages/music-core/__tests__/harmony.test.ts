import { describe, expect, it } from 'vitest';
import {
  MAJOR_KEYS,
  MINOR_KEY_ROOTS,
  TUNING_PRESETS,
  analyzeVoiceLeading,
  buildProgressionSongAST,
  compileSongToAlphaTex,
  getColorChords,
  getCuratedProgressions,
  getDiatonicPalette,
  getInversionChords,
  getKeyHarmonyExplorer,
  getNextChordSuggestions,
  getScaleNotes,
  getVoicingsForChord,
  parseKeySignature,
} from '../index.ts';

const eStandard = TUNING_PRESETS['e-standard'];
const ebStandard = TUNING_PRESETS['eb-standard'];
const dropD = TUNING_PRESETS['drop-d'];

describe('Key-Aware Chord Finder, Inversions & Harmonic Transition Explorer', () => {
  it('parses key signatures cleanly for major and minor keys', () => {
    expect(parseKeySignature('G')).toEqual({ root: 'G', mode: 'major' });
    expect(parseKeySignature('Bm')).toEqual({ root: 'B', mode: 'minor' });
    expect(parseKeySignature('F#m')).toEqual({ root: 'F#', mode: 'minor' });
    expect(parseKeySignature('Bb major')).toEqual({ root: 'Bb', mode: 'major' });
    expect(parseKeySignature('Eb minor')).toEqual({ root: 'Eb', mode: 'minor' });
    expect(parseKeySignature('am')).toEqual({ root: 'A', mode: 'minor' });
    expect(parseKeySignature('')).toEqual({ root: 'C', mode: 'major' });
    expect(parseKeySignature(undefined)).toEqual({ root: 'C', mode: 'major' });
  });

  it('uses musically correct sharp vs flat enharmonic spelling per key', () => {
    // Sharp major keys
    expect(getScaleNotes('G', 'major')).toEqual(['G', 'A', 'B', 'C', 'D', 'E', 'F#']);
    expect(getScaleNotes('D', 'major')).toEqual(['D', 'E', 'F#', 'G', 'A', 'B', 'C#']);

    // Flat major keys
    expect(getScaleNotes('F', 'major')).toEqual(['F', 'G', 'A', 'Bb', 'C', 'D', 'E']);
    expect(getScaleNotes('Bb', 'major')).toEqual(['Bb', 'C', 'D', 'Eb', 'F', 'G', 'A']);

    // Minor keys
    expect(getScaleNotes('E', 'minor')).toEqual(['E', 'F#', 'G', 'A', 'B', 'C', 'D']);
    expect(getScaleNotes('A', 'minor')).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
    expect(getScaleNotes('D', 'minor')).toEqual(['D', 'E', 'F', 'G', 'A', 'Bb', 'C']);

    // Verify chromatic color chord spellings in G major (sharps for passing dim, flats for borrowed bVI/bIII)
    const gColors = getColorChords('G', 'major', eStandard);
    const byRoman = new Map(gColors.map((c) => [c.roman, c.chord]));
    expect(byRoman.get('V/vi')).toBe('B7');
    expect(byRoman.get('V/iii')).toBe('F#7');
    expect(byRoman.get('iv')).toBe('Cm');
    expect(byRoman.get('iv6')).toBe('Cm6');
    expect(byRoman.get('bVII')).toBe('F');
    expect(byRoman.get('bVI')).toBe('Eb');
    expect(byRoman.get('bIII')).toBe('Bb');
    expect(byRoman.get('#iv°7')).toBe('C#dim7');
    expect(byRoman.get('#i°7')).toBe('G#dim7');
    expect(byRoman.get('#v°7')).toBe('D#dim7');

    // Verify F major uses Bb and Eb
    const fPalette = getDiatonicPalette('F', 'major', eStandard);
    expect(fPalette.map((d) => d.chord)).toEqual(['F', 'Gm', 'Am', 'Bb', 'C', 'Dm', 'Edim']);
    const fColors = getColorChords('F', 'major', eStandard);
    const fByRoman = new Map(fColors.map((c) => [c.roman, c.chord]));
    expect(fByRoman.get('bVII')).toBe('Eb');
    expect(fByRoman.get('iv')).toBe('Bbm');
  });

  it('resolves non-empty voicings for all diatonic, inversion, and color chords on E Standard, Eb Standard, and Drop D', () => {
    const testKeys: Array<{ root: string; mode: 'major' | 'minor' }> = [
      { root: 'G', mode: 'major' },
      { root: 'F', mode: 'major' },
      { root: 'Bb', mode: 'major' },
      { root: 'D', mode: 'major' },
      { root: 'E', mode: 'minor' },
      { root: 'A', mode: 'minor' },
    ];
    const tunings = [eStandard, ebStandard, dropD];

    for (const tuning of tunings) {
      for (const { root, mode } of testKeys) {
        const diatonic = getDiatonicPalette(root, mode, tuning);
        expect(diatonic).toHaveLength(7);
        for (const entry of diatonic) {
          expect(entry.voicings.length, `${root} ${mode} ${entry.chord} on ${tuning.name}`).toBeGreaterThan(0);
          expect(entry.recommendedVoicing).toBeDefined();
          expect(entry.recommendedVoicing.frets).toHaveLength(6);
          // Verify real solver/builtin voicings exist (not fallback)
          const direct = getVoicingsForChord(entry.chord, tuning);
          expect(direct.length, `Direct voicing missing for ${entry.chord} on ${tuning.name}`).toBeGreaterThan(0);
          for (const ext of entry.extensions) {
            const extVoicings = getVoicingsForChord(ext, tuning);
            expect(extVoicings.length, `Extension voicing missing for ${ext} on ${tuning.name}`).toBeGreaterThan(0);
          }
        }

        const inversions = getInversionChords(root, mode, tuning);
        expect(inversions.length).toBeGreaterThanOrEqual(8);
        for (const inv of inversions) {
          expect(inv.voicings.length, `${root} ${mode} inv ${inv.chord} on ${tuning.name}`).toBeGreaterThan(0);
          const direct = getVoicingsForChord(inv.chord, tuning);
          expect(direct.length, `Direct voicing missing for inversion ${inv.chord} on ${tuning.name}`).toBeGreaterThan(0);
        }

        const colors = getColorChords(root, mode, tuning);
        expect(colors.length).toBeGreaterThanOrEqual(12);
        for (const col of colors) {
          expect(col.voicings.length, `${root} ${mode} color ${col.chord} on ${tuning.name}`).toBeGreaterThan(0);
          const direct = getVoicingsForChord(col.chord, tuning);
          expect(direct.length, `Direct voicing missing for color chord ${col.chord} on ${tuning.name}`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('supports all 12 major keys and all 12 minor keys cleanly', () => {
    expect(MAJOR_KEYS).toHaveLength(12);
    expect(MINOR_KEY_ROOTS).toHaveLength(12);

    for (const root of MAJOR_KEYS) {
      const explorer = getKeyHarmonyExplorer(root, 'major', eStandard);
      expect(explorer.diatonic).toHaveLength(7);
      expect(explorer.curatedProgressions).toHaveLength(8);
    }

    for (const root of MINOR_KEY_ROOTS) {
      const explorer = getKeyHarmonyExplorer(root, 'minor', eStandard);
      expect(explorer.diatonic).toHaveLength(7);
      expect(explorer.curatedProgressions).toHaveLength(8);
    }
  });

  it('returns ranked next-chord transition suggestions with common tones, bass motion, and voicings', () => {
    const fromG = getNextChordSuggestions('G', 'major', 'G', eStandard);
    expect(fromG.length).toBeGreaterThanOrEqual(6);
    expect(fromG.length).toBeLessThanOrEqual(10);
    expect(fromG.some((s) => s.toChord === 'D/F#')).toBe(true);
    expect(fromG.some((s) => s.toChord === 'Cadd9')).toBe(true);
    expect(fromG.some((s) => s.toChord === 'B7')).toBe(true);
    for (const s of fromG) {
      expect(s.toChord).not.toBe('G');
      expect(s.voicing.frets).toHaveLength(6);
      expect(s.bassMotion.length).toBeGreaterThan(0);
      expect(s.reason.length).toBeGreaterThan(0);
    }

    // Also works from an inversion and a borrowed chord
    const fromDFSharp = getNextChordSuggestions('G', 'major', 'D/F#', eStandard);
    expect(fromDFSharp.length).toBeGreaterThanOrEqual(6);
    expect(fromDFSharp[0].toChord).toBe('Em7');

    const fromCm = getNextChordSuggestions('G', 'major', 'Cm', eStandard);
    expect(fromCm.length).toBeGreaterThanOrEqual(6);
    expect(fromCm[0].toChord).toBe('G');

    // Minor key suggestions
    const fromEm = getNextChordSuggestions('E', 'minor', 'Em', eStandard);
    expect(fromEm.length).toBeGreaterThanOrEqual(6);
    expect(fromEm.some((s) => s.toChord === 'C')).toBe(true);
    expect(fromEm.some((s) => s.toChord === 'B7')).toBe(true);
  });

  it('returns 8 curated guitar-idiomatic progressions in major and minor keys', () => {
    const gProgs = getCuratedProgressions('G', 'major', eStandard);
    expect(gProgs).toHaveLength(8);
    const walkDown = gProgs.find((p) => p.name === 'Acoustic Walk-Down');
    expect(walkDown).toBeDefined();
    expect(walkDown!.chords.map((c) => c.chord)).toEqual([
      'G',
      'D/F#',
      'Em7',
      'D',
      'C',
      'G/B',
      'Am7',
      'D',
    ]);
    expect(walkDown!.bassLine).toBe('G → F# → E → D → C → B → A → D');

    // Verify transposition to flat key (F major)
    const fProgs = getCuratedProgressions('F', 'major', eStandard);
    expect(fProgs).toHaveLength(8);
    const fMinorPlagal = fProgs.find((p) => p.name === 'Bittersweet Minor Plagal');
    expect(fMinorPlagal!.chords.map((c) => c.chord)).toEqual(['F', 'Bb', 'Bbm', 'F']);

    // Verify minor key progressions (Em)
    const emProgs = getCuratedProgressions('E', 'minor', eStandard);
    expect(emProgs).toHaveLength(8);
    const andalusian = emProgs.find((p) => p.name === 'Andalusian Walk-Down');
    expect(andalusian!.chords.map((c) => c.chord)).toEqual(['Em', 'D', 'C', 'B7']);
    expect(andalusian!.bassLine).toBe('E → D → C → B');
  });

  it('analyzes voice leading accurately (anchor strings, bass delta, common tones, smoothness)', () => {
    const gOpen = getVoicingsForChord('G', eStandard)[0]; // [3, 2, 0, 0, 3, 3]
    const cAdd9 = getVoicingsForChord('Cadd9', eStandard)[0]; // [-1, 3, 2, 0, 3, 3]
    const dOverFSharp = getVoicingsForChord('D/F#', eStandard)[0]; // [2, -1, 0, 2, 3, 2]

    const gToCadd9 = analyzeVoiceLeading(gOpen, cAdd9, eStandard, 0);
    expect(gToCadd9.anchorStrings).toEqual([3, 2, 1]);
    expect(gToCadd9.commonPitchClasses).toContain('G');
    expect(gToCadd9.commonPitchClasses).toContain('D');
    expect(gToCadd9.smoothness).toBe('silky');

    const gToDFSharp = analyzeVoiceLeading(gOpen, dOverFSharp, eStandard, 0);
    expect(gToDFSharp.bassDeltaSemitones).toBe(-1);
    expect(gToDFSharp.bassMotionLabel).toContain('-1 st');
    expect(gToDFSharp.anchorStrings).toContain(2); // 3rd fret on string 2 (D)
    expect(gToDFSharp.smoothness).toBe('silky');
  });

  it('builds a playable SongAST from a progression scratchpad that compiles cleanly to alphaTex', () => {
    const gProgs = getCuratedProgressions('G', 'major', eStandard);
    const walkDown = gProgs[0]; // 8 chords x 2 beats = 16 beats = 4 measures

    const song = buildProgressionSongAST(
      'G Acoustic Walk-Down',
      'G',
      'major',
      92,
      eStandard,
      0,
      walkDown.chords.map((step) => ({
        chord: step.chord,
        roman: step.roman,
        beats: step.beats,
      })),
    );

    expect(song.title).toBe('G Acoustic Walk-Down');
    expect(song.keySignature).toBe('G');
    expect(song.tempo).toBe(92);
    expect(song.timeSignature).toEqual({ numerator: 4, denominator: 4 });
    expect(song.sections).toHaveLength(1);
    expect(song.sections[0].measures).toHaveLength(4);
    expect(song.sections[0].measures[0].beats).toHaveLength(4);
    expect(song.sections[0].measures[0].beats[0].chord).toBe('G');
    expect(song.sections[0].measures[0].beats[2].chord).toBe('D/F#');

    // Compile all 3 stages to alphaTex and verify output
    for (const stage of [1, 2, 3] as const) {
      const tex = compileSongToAlphaTex(song, { stage });
      expect(tex).toContain('\\title "G Acoustic Walk-Down"');
      expect(tex).toContain('\\tempo 92');
      expect(tex).toContain('"G"');
      expect(tex).toContain('"D/F#"');
      expect(tex).toContain('"Em7"');
      expect(tex).toContain('"G/B"');
    }
  });
});
