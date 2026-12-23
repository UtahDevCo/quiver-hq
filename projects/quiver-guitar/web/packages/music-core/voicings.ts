import type { GuitarTuning, ReplaceScope, SongAST, Voicing } from './types.ts';
import { mod12, noteNameToPitchClass, TUNING_PRESETS } from './tuning.ts';

export interface ChordFormula {
  rootPc: number;
  bassPc: number;
  intervals: number[];
  /** Intervals that must be present for a voicing to be considered complete (5th is optional for 7th/extended chords). */
  requiredIntervals: number[];
}

/**
 * Parse a chord symbol into its root pitch class, bass pitch class, and interval formula.
 */
export function parseChordFormula(chordSymbol: string): ChordFormula {
  const trimmed = chordSymbol.trim();
  const match = /^([A-Ga-g])([#b]?)([^/]*)(?:\/([A-Ga-g])([#b]?))?$/.exec(trimmed);
  if (!match) {
    throw new Error(`Unable to parse chord symbol: "${chordSymbol}"`);
  }

  const [, rootLetter, rootAcc, rawQuality, bassLetter, bassAcc] = match;
  const rootPc = noteNameToPitchClass(`${rootLetter.toUpperCase()}${rootAcc}`);
  const bassPc = bassLetter
    ? noteNameToPitchClass(`${bassLetter.toUpperCase()}${bassAcc ?? ''}`)
    : rootPc;

  const q = (rawQuality ?? '').trim();
  const ql = q.toLowerCase();

  let intervals: number[];
  let requiredIntervals: number[];

  if (q === '' || ql === 'maj') {
    intervals = [0, 4, 7];
    requiredIntervals = [0, 4, 7];
  } else if (q === 'm' || ql === 'min' || q === '-') {
    intervals = [0, 3, 7];
    requiredIntervals = [0, 3, 7];
  } else if (q === '5') {
    intervals = [0, 7];
    requiredIntervals = [0, 7];
  } else if (ql === 'sus4' || ql === 'sus') {
    intervals = [0, 5, 7];
    requiredIntervals = [0, 5, 7];
  } else if (ql === 'sus2') {
    intervals = [0, 2, 7];
    requiredIntervals = [0, 2, 7];
  } else if (ql === 'add9') {
    intervals = [0, 4, 7, 2];
    requiredIntervals = [0, 4, 2];
  } else if (ql === 'madd9') {
    intervals = [0, 3, 7, 2];
    requiredIntervals = [0, 3, 2];
  } else if (ql === 'maj7' || q === 'M7' || q === 'Δ7') {
    intervals = [0, 4, 7, 11];
    requiredIntervals = [0, 4, 11];
  } else if (ql === 'm7' || ql === 'min7' || q === '-7') {
    intervals = [0, 3, 7, 10];
    requiredIntervals = [0, 3, 10];
  } else if (ql === '7') {
    intervals = [0, 4, 7, 10];
    requiredIntervals = [0, 4, 10];
  } else if (ql === '7sus4') {
    intervals = [0, 5, 7, 10];
    requiredIntervals = [0, 5, 10];
  } else if (ql === 'dim' || q === '°') {
    intervals = [0, 3, 6];
    requiredIntervals = [0, 3, 6];
  } else if (ql === 'dim7' || q === '°7') {
    intervals = [0, 3, 6, 9];
    requiredIntervals = [0, 3, 6, 9];
  } else if (ql === 'm7b5' || q === 'ø' || q === 'ø7') {
    intervals = [0, 3, 6, 10];
    requiredIntervals = [0, 3, 6, 10];
  } else if (ql === 'aug' || q === '+') {
    intervals = [0, 4, 8];
    requiredIntervals = [0, 4, 8];
  } else if (ql === '6') {
    intervals = [0, 4, 7, 9];
    requiredIntervals = [0, 4, 9];
  } else if (ql === 'm6' || ql === 'min6') {
    intervals = [0, 3, 7, 9];
    requiredIntervals = [0, 3, 9];
  } else if (ql === '9') {
    intervals = [0, 4, 7, 10, 2];
    requiredIntervals = [0, 4, 10, 2];
  } else if (ql === 'm9' || ql === 'min9') {
    intervals = [0, 3, 7, 10, 2];
    requiredIntervals = [0, 3, 10, 2];
  } else if (ql === 'maj9' || q === 'M9') {
    intervals = [0, 4, 7, 11, 2];
    requiredIntervals = [0, 4, 11, 2];
  } else if (ql.startsWith('m')) {
    intervals = [0, 3, 7];
    requiredIntervals = [0, 3, 7];
  } else {
    intervals = [0, 4, 7];
    requiredIntervals = [0, 4, 7];
  }

  return { rootPc, bassPc, intervals, requiredIntervals };
}

function v(
  chord: string,
  name: string,
  frets: number[],
  fingers: number[],
  baseFret = 1,
  barre?: number,
): Voicing {
  return {
    id: `builtin-${chord}-${frets.join('_')}`,
    name,
    chord,
    frets,
    fingers,
    baseFret,
    barre,
    tuningId: 'e-standard',
    source: 'builtin',
  };
}

/**
 * Permissive MIT built-in guitar chord voicing dictionary (E Standard / uniform-shifted tunings).
 * Every voicing uses frets ordered [s6, s5, s4, s3, s2, s1].
 */
export const BUILTIN_VOICINGS: Record<string, Voicing[]> = {
  G: [
    v('G', 'Open G (4-finger)', [3, 2, 0, 0, 3, 3], [2, 1, 0, 0, 3, 4], 1),
    v('G', 'Open G (3-finger)', [3, 2, 0, 0, 0, 3], [2, 1, 0, 0, 0, 3], 1),
    v('G', 'E-Shape Barre (3rd)', [3, 5, 5, 4, 3, 3], [1, 3, 4, 2, 1, 1], 3, 3),
  ],
  'F#m': [
    v('F#m', 'Em-Shape Barre (2nd)', [2, 4, 4, 2, 2, 2], [1, 3, 4, 1, 1, 1], 2, 2),
    v('F#m', 'Compact Upper (4th)', [-1, -1, 4, 2, 2, 2], [0, 0, 3, 1, 1, 1], 1, 2),
    v('F#m', 'Am-Shape Barre (9th)', [-1, 9, 11, 11, 10, 9], [0, 1, 3, 4, 2, 1], 9, 9),
  ],
  'F#m7': [
    v('F#m7', 'Em7-Shape Barre (2nd)', [2, 4, 2, 2, 2, 2], [1, 3, 1, 1, 1, 1], 2, 2),
    v('F#m7', 'Open-Top F#m7', [2, -1, 2, 2, 2, 0], [1, 0, 2, 3, 4, 0], 1),
    v('F#m7', 'Am7-Shape Barre (9th)', [-1, 9, 11, 9, 10, 9], [0, 1, 3, 1, 2, 1], 9, 9),
  ],
  Bm7: [
    v('Bm7', 'Am7-Shape Barre (2nd)', [-1, 2, 4, 2, 3, 2], [0, 1, 3, 1, 2, 1], 2, 2),
    v('Bm7', 'Open Folk Bm7', [-1, 2, 0, 2, 0, 2], [0, 1, 0, 2, 0, 3], 1),
    v('Bm7', 'Em7-Shape Barre (7th)', [7, 9, 7, 7, 7, 7], [1, 3, 1, 1, 1, 1], 7, 7),
  ],
  Bm: [
    v('Bm', 'Am-Shape Barre (2nd)', [-1, 2, 4, 4, 3, 2], [0, 1, 3, 4, 2, 1], 2, 2),
    v('Bm', 'Em-Shape Barre (7th)', [7, 9, 9, 7, 7, 7], [1, 3, 4, 1, 1, 1], 7, 7),
  ],
  A: [
    v('A', 'Open A', [-1, 0, 2, 2, 2, 0], [0, 0, 1, 2, 3, 0], 1),
    v('A', 'E-Shape Barre (5th)', [5, 7, 7, 6, 5, 5], [1, 3, 4, 2, 1, 1], 5, 5),
  ],
  'C#m7': [
    v('C#m7', 'Am7-Shape Barre (4th)', [-1, 4, 6, 4, 5, 4], [0, 1, 3, 1, 2, 1], 4, 4),
    v('C#m7', 'Open-Top C#m7', [-1, 4, 2, 4, 5, 0], [0, 2, 1, 3, 4, 0], 1),
    v('C#m7', 'Em7-Shape Barre (9th)', [9, 11, 9, 9, 9, 9], [1, 3, 1, 1, 1, 1], 9, 9),
  ],
  'A/E': [
    v('A/E', 'Open A/E', [0, 0, 2, 2, 2, 0], [0, 0, 1, 2, 3, 0], 1),
    v('A/E', 'Mid-Neck A/E', [0, 7, 7, 6, 5, 5], [0, 3, 4, 2, 1, 1], 5),
  ],
  'G/B': [
    v('G/B', 'Open G/B (3-finger)', [-1, 2, 0, 0, 3, 3], [0, 1, 0, 0, 3, 4], 1),
    v('G/B', 'Open G/B (Simple)', [-1, 2, 0, 0, 0, 3], [0, 1, 0, 0, 0, 3], 1),
  ],
  'D/E': [
    v('D/E', 'Open D/E', [0, -1, 0, 2, 3, 2], [0, 0, 0, 1, 3, 2], 1),
    v('D/E', 'Full 6-String D/E', [0, 0, 0, 2, 3, 2], [0, 0, 0, 1, 3, 2], 1),
  ],
  Em: [
    v('Em', 'Open Em', [0, 2, 2, 0, 0, 0], [0, 2, 3, 0, 0, 0], 1),
    v('Em', 'Am-Shape Barre (7th)', [-1, 7, 9, 9, 8, 7], [0, 1, 3, 4, 2, 1], 7, 7),
  ],
  Em7: [
    v('Em7', 'Open Em7 (4-finger)', [0, 2, 2, 0, 3, 3], [0, 1, 2, 0, 3, 4], 1),
    v('Em7', 'Open Em7 (1-finger)', [0, 2, 0, 0, 0, 0], [0, 2, 0, 0, 0, 0], 1),
    v('Em7', 'Am7-Shape Barre (7th)', [-1, 7, 9, 7, 8, 7], [0, 1, 3, 1, 2, 1], 7, 7),
  ],
  C: [
    v('C', 'Open C', [-1, 3, 2, 0, 1, 0], [0, 3, 2, 0, 1, 0], 1),
    v('C', 'A-Shape Barre (3rd)', [-1, 3, 5, 5, 5, 3], [0, 1, 2, 3, 4, 1], 3, 3),
    v('C', 'E-Shape Barre (8th)', [8, 10, 10, 9, 8, 8], [1, 3, 4, 2, 1, 1], 8, 8),
  ],
  Cadd9: [
    v('Cadd9', 'Open Cadd9', [-1, 3, 2, 0, 3, 3], [0, 2, 1, 0, 3, 4], 1),
    v('Cadd9', 'Open Cadd9 (Open E)', [-1, 3, 2, 0, 3, 0], [0, 2, 1, 0, 3, 0], 1),
  ],
  D: [
    v('D', 'Open D', [-1, -1, 0, 2, 3, 2], [0, 0, 0, 1, 3, 2], 1),
    v('D', 'A-Shape Barre (5th)', [-1, 5, 7, 7, 7, 5], [0, 1, 2, 3, 4, 1], 5, 5),
  ],
  Dsus4: [
    v('Dsus4', 'Open Dsus4', [-1, -1, 0, 2, 3, 3], [0, 0, 0, 1, 3, 4], 1),
    v('Dsus4', 'A-Shape Barre (5th)', [-1, 5, 7, 7, 8, 5], [0, 1, 2, 3, 4, 1], 5, 5),
  ],
  Dsus2: [
    v('Dsus2', 'Open Dsus2', [-1, -1, 0, 2, 3, 0], [0, 0, 0, 1, 3, 0], 1),
  ],
  Am: [
    v('Am', 'Open Am', [-1, 0, 2, 2, 1, 0], [0, 0, 2, 3, 1, 0], 1),
    v('Am', 'Em-Shape Barre (5th)', [5, 7, 7, 5, 5, 5], [1, 3, 4, 1, 1, 1], 5, 5),
  ],
  Dm: [
    v('Dm', 'Open Dm', [-1, -1, 0, 2, 3, 1], [0, 0, 0, 2, 3, 1], 1),
    v('Dm', 'Am-Shape Barre (5th)', [-1, 5, 7, 7, 6, 5], [0, 1, 3, 4, 2, 1], 5, 5),
  ],
  E: [
    v('E', 'Open E', [0, 2, 2, 1, 0, 0], [0, 2, 3, 1, 0, 0], 1),
    v('E', 'A-Shape Barre (7th)', [-1, 7, 9, 9, 9, 7], [0, 1, 2, 3, 4, 1], 7, 7),
  ],
  B: [
    v('B', 'A-Shape Barre (2nd)', [-1, 2, 4, 4, 4, 2], [0, 1, 2, 3, 4, 1], 2, 2),
    v('B', 'E-Shape Barre (7th)', [7, 9, 9, 8, 7, 7], [1, 3, 4, 2, 1, 1], 7, 7),
  ],
  F: [
    v('F', 'E-Shape Barre (1st)', [1, 3, 3, 2, 1, 1], [1, 3, 4, 2, 1, 1], 1, 1),
    v('F', 'Compact F', [-1, -1, 3, 2, 1, 1], [0, 0, 3, 2, 1, 1], 1, 1),
    v('F', 'A-Shape Barre (8th)', [-1, 8, 10, 10, 10, 8], [0, 1, 2, 3, 4, 1], 8, 8),
  ],
  Fmaj7: [
    v('Fmaj7', 'Open Fmaj7', [-1, -1, 3, 2, 1, 0], [0, 0, 3, 2, 1, 0], 1),
    v('Fmaj7', 'Thumb-Bass Fmaj7', [1, -1, 2, 2, 1, 0], [1, 0, 3, 4, 2, 0], 1),
  ],
  Gmaj7: [
    v('Gmaj7', 'Open Gmaj7', [3, 2, 0, 0, 0, 2], [2, 1, 0, 0, 0, 3], 1),
    v('Gmaj7', 'Jazz Shell Gmaj7', [3, -1, 4, 4, 3, -1], [1, 0, 3, 4, 2, 0], 3),
  ],
  Cmaj7: [
    v('Cmaj7', 'Open Cmaj7', [-1, 3, 2, 0, 0, 0], [0, 3, 2, 0, 0, 0], 1),
    v('Cmaj7', 'A-Shape Cmaj7 (3rd)', [-1, 3, 5, 4, 5, 3], [0, 1, 3, 2, 4, 1], 3, 3),
  ],
  Am7: [
    v('Am7', 'Open Am7', [-1, 0, 2, 0, 1, 0], [0, 0, 2, 0, 1, 0], 1),
    v('Am7', 'Em7-Shape Barre (5th)', [5, 7, 5, 5, 5, 5], [1, 3, 1, 1, 1, 1], 5, 5),
  ],
  Dm7: [
    v('Dm7', 'Open Dm7', [-1, -1, 0, 2, 1, 1], [0, 0, 0, 2, 1, 1], 1, 1),
    v('Dm7', 'Am7-Shape Barre (5th)', [-1, 5, 7, 5, 6, 5], [0, 1, 3, 1, 2, 1], 5, 5),
  ],
  E7: [
    v('E7', 'Open E7', [0, 2, 0, 1, 0, 0], [0, 2, 0, 1, 0, 0], 1),
    v('E7', 'Open E7 (Full)', [0, 2, 2, 1, 3, 0], [0, 2, 3, 1, 4, 0], 1),
  ],
  A7: [
    v('A7', 'Open A7', [-1, 0, 2, 0, 2, 0], [0, 0, 1, 0, 2, 0], 1),
    v('A7', 'E7-Shape Barre (5th)', [5, 7, 5, 6, 5, 5], [1, 3, 1, 2, 1, 1], 5, 5),
  ],
  D7: [
    v('D7', 'Open D7', [-1, -1, 0, 2, 1, 2], [0, 0, 0, 2, 1, 3], 1),
    v('D7', 'C7-Shape D7', [-1, 5, 4, 5, 3, -1], [0, 3, 2, 4, 1, 0], 3),
  ],
  G7: [
    v('G7', 'Open G7', [3, 2, 0, 0, 0, 1], [3, 2, 0, 0, 0, 1], 1),
    v('G7', 'E7-Shape Barre (3rd)', [3, 5, 3, 4, 3, 3], [1, 3, 1, 2, 1, 1], 3, 3),
  ],
  C7: [
    v('C7', 'Open C7', [-1, 3, 2, 3, 1, 0], [0, 3, 2, 4, 1, 0], 1),
    v('C7', 'A7-Shape Barre (3rd)', [-1, 3, 5, 3, 5, 3], [0, 1, 3, 1, 4, 1], 3, 3),
  ],
  'F#7': [
    v('F#7', 'E7-Shape Barre (2nd)', [2, 4, 2, 3, 2, 2], [1, 3, 1, 2, 1, 1], 2, 2),
  ],
  B7: [
    v('B7', 'Open B7', [-1, 2, 1, 2, 0, 2], [0, 2, 1, 3, 0, 4], 1),
    v('B7', 'A7-Shape Barre (2nd)', [-1, 2, 4, 2, 4, 2], [0, 1, 3, 1, 4, 1], 2, 2),
  ],
  'A/C#': [
    v('A/C#', 'Open A/C#', [-1, 4, 2, 2, 2, 0], [0, 4, 1, 1, 1, 0], 1),
  ],
  'D/F#': [
    v('D/F#', 'Thumb-Bass D/F#', [2, -1, 0, 2, 3, 2], [1, 0, 0, 2, 4, 3], 1),
    v('D/F#', 'Full D/F#', [2, 0, 0, 2, 3, 2], [1, 0, 0, 2, 4, 3], 1),
  ],
  'C/G': [
    v('C/G', 'Open C/G', [3, 3, 2, 0, 1, 0], [3, 4, 2, 0, 1, 0], 1),
  ],
  'E/G#': [
    v('E/G#', 'Open E/G#', [4, 2, 2, 1, 0, 0], [4, 2, 3, 1, 0, 0], 1),
  ],
  Asus2: [
    v('Asus2', 'Open Asus2', [-1, 0, 2, 2, 0, 0], [0, 0, 1, 2, 0, 0], 1),
  ],
  Asus4: [
    v('Asus4', 'Open Asus4', [-1, 0, 2, 2, 3, 0], [0, 0, 1, 2, 3, 0], 1),
  ],
};

/**
 * Validate a voicing's sounded MIDI pitches against `tuningStrings` and either `expectedMidis`
 * or the parsed chord formula of `voicing.chord`.
 */
export function validateVoicingChecksum(
  voicing: Voicing,
  tuningStrings: number[],
  expectedMidis?: number[],
): { valid: boolean; midis: number[]; pitchClasses: number[] } {
  if (voicing.frets.length !== 6 || tuningStrings.length !== 6) {
    return { valid: false, midis: [], pitchClasses: [] };
  }

  const midis: number[] = [];
  for (let i = 0; i < 6; i++) {
    const fret = voicing.frets[i];
    if (fret >= 0) {
      midis.push(tuningStrings[i] + fret);
    }
  }

  const pitchClasses = Array.from(new Set(midis.map((m) => mod12(m)))).sort((a, b) => a - b);

  if (midis.length < 2) {
    return { valid: false, midis, pitchClasses };
  }

  if (expectedMidis && expectedMidis.length > 0) {
    const sortedActual = [...midis].sort((a, b) => a - b);
    const sortedExpected = [...expectedMidis].sort((a, b) => a - b);
    const valid =
      sortedActual.length === sortedExpected.length &&
      sortedActual.every((m, idx) => m === sortedExpected[idx]);
    return { valid, midis, pitchClasses };
  }

  try {
    const formula = parseChordFormula(voicing.chord);
    const allowedPcs = new Set(formula.intervals.map((iv) => mod12(formula.rootPc + iv)));
    allowedPcs.add(formula.bassPc);

    // Every sounded note must belong to the chord
    for (const pc of pitchClasses) {
      if (!allowedPcs.has(pc)) {
        return { valid: false, midis, pitchClasses };
      }
    }

    // Lowest sounded note must match bass pitch class
    const lowestMidi = Math.min(...midis);
    if (mod12(lowestMidi) !== formula.bassPc) {
      return { valid: false, midis, pitchClasses };
    }

    // Required intervals must be covered
    const pcSet = new Set(pitchClasses);
    for (const reqIv of formula.requiredIntervals) {
      const reqPc = mod12(formula.rootPc + reqIv);
      if (!pcSet.has(reqPc)) {
        return { valid: false, midis, pitchClasses };
      }
    }

    return { valid: true, midis, pitchClasses };
  } catch {
    return { valid: false, midis, pitchClasses };
  }
}

export interface AltTuningSolverOptions {
  maxSpan?: number;
  neckRegion?: 'open' | 'mid' | 'high';
  limit?: number;
}

/**
 * Algorithmic chord voicing solver that works for ANY 6-string guitar tuning
 * (E Standard, Eb Standard, Drop D, DADGAD, Open G, Open D, etc.).
 */
export function solveAltTuningVoicings(
  chordSymbol: string,
  tuningStrings: number[],
  capo = 0,
  options: AltTuningSolverOptions = {},
): Voicing[] {
  if (tuningStrings.length !== 6) return [];

  const maxSpan = options.maxSpan ?? 4;
  const limit = options.limit ?? 6;
  const neckRegion = options.neckRegion;

  let formula: ChordFormula;
  try {
    formula = parseChordFormula(chordSymbol);
  } catch {
    return [];
  }

  const allowedPcs = new Set(formula.intervals.map((iv) => mod12(formula.rootPc + iv)));
  allowedPcs.add(formula.bassPc);
  const requiredPcs = formula.requiredIntervals.map((iv) => mod12(formula.rootPc + iv));

  // Determine search windows [winStart, winEnd]
  let windows: Array<[number, number]>;
  if (neckRegion === 'open') {
    windows = [[1, Math.min(5, 1 + maxSpan)]];
  } else if (neckRegion === 'mid') {
    windows = [
      [3, 3 + maxSpan],
      [5, 5 + maxSpan],
    ];
  } else if (neckRegion === 'high') {
    windows = [
      [7, 7 + maxSpan],
      [9, 9 + maxSpan],
    ];
  } else {
    windows = [
      [1, 1 + maxSpan],
      [3, 3 + maxSpan],
      [5, 5 + maxSpan],
      [7, 7 + maxSpan],
      [9, 9 + maxSpan],
    ];
  }

  const bestByKey = new Map<string, { frets: number[]; score: number; baseFret: number }>();

  for (const [winStart, winEnd] of windows) {
    const allowOpen = neckRegion !== 'mid' && neckRegion !== 'high' && winStart <= 4;

    // Candidate frets for each string (0..5 = String 6..String 1)
    const stringCandidates: number[][] = [];
    for (let s = 0; s < 6; s++) {
      const cands: number[] = [-1];
      if (allowOpen) {
        const openPc = mod12(tuningStrings[s] + capo);
        if (allowedPcs.has(openPc)) {
          cands.push(0);
        }
      }
      for (let f = winStart; f <= winEnd; f++) {
        const pc = mod12(tuningStrings[s] + capo + f);
        if (allowedPcs.has(pc)) {
          cands.push(f);
        }
      }
      stringCandidates.push(cands);
    }

    const current = new Array<number>(6).fill(-1);

    const search = (s: number) => {
      if (s === 6) {
        // Evaluate complete candidate
        let lowestMidi = Infinity;
        let soundedCount = 0;
        let openCount = 0;
        let minFret = Infinity;
        let maxFret = 0;
        let firstSounded = -1;
        let lastSounded = -1;
        const pcs = new Set<number>();

        for (let i = 0; i < 6; i++) {
          const f = current[i];
          if (f >= 0) {
            soundedCount++;
            if (firstSounded === -1) firstSounded = i;
            lastSounded = i;
            const midi = tuningStrings[i] + capo + f;
            if (midi < lowestMidi) lowestMidi = midi;
            pcs.add(mod12(midi));
            if (f === 0) {
              openCount++;
            } else {
              if (f < minFret) minFret = f;
              if (f > maxFret) maxFret = f;
            }
          }
        }

        if (soundedCount < 3) return;
        if (mod12(lowestMidi) !== formula.bassPc) return;

        // Check hand span (excluding open strings)
        const span = maxFret > 0 ? maxFret - minFret : 0;
        if (span > maxSpan) return;

        // Check required intervals
        for (const reqPc of requiredPcs) {
          if (!pcs.has(reqPc)) return;
        }

        // Count interior muted strings
        let interiorMutes = 0;
        for (let i = firstSounded + 1; i < lastSounded; i++) {
          if (current[i] === -1) interiorMutes++;
        }
        // Reject more than 1 interior mute for playability
        if (interiorMutes > 1) return;

        // Check finger budget: at most 4 distinct non-zero fretted notes unless a barre covers the lowest fret
        const nonZeroFrets = current.filter((f) => f > 0);
        if (nonZeroFrets.length > 4) {
          const atMinFret = nonZeroFrets.filter((f) => f === minFret).length;
          const aboveMinFret = nonZeroFrets.length - atMinFret;
          if (aboveMinFret > 3) return;
        }

        // Score playability
        let score = 0;
        score += soundedCount * 2.5;
        score += openCount * 3.5;
        score -= interiorMutes * 5.0;
        score -= span * 1.8;
        if (firstSounded <= 1) score += 2.0; // bass on string 6 or 5
        const avgFret =
          nonZeroFrets.length > 0
            ? nonZeroFrets.reduce((a, b) => a + b, 0) / nonZeroFrets.length
            : 0;
        if (!neckRegion || neckRegion === 'open') {
          score -= avgFret * 0.6;
        }
        // Bonus for covering the 5th when it's in the formula
        if (formula.intervals.includes(7) && pcs.has(mod12(formula.rootPc + 7))) {
          score += 1.5;
        }

        const key = current.join(',');
        const existing = bestByKey.get(key);
        const baseFret = maxFret <= 4 ? 1 : minFret;
        if (!existing || score > existing.score) {
          bestByKey.set(key, { frets: [...current], score, baseFret });
        }
        return;
      }

      for (const f of stringCandidates[s]) {
        current[s] = f;
        search(s + 1);
      }
    };

    search(0);
  }

  return Array.from(bestByKey.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry, idx) => {
      const openCount = entry.frets.filter((f) => f === 0).length;
      const posLabel =
        openCount > 0 && entry.baseFret === 1
          ? 'Open'
          : `Fret ${entry.baseFret}`;
      return {
        id: `solver-${chordSymbol}-${entry.frets.join('_')}`,
        name: `${chordSymbol} (${posLabel} #${idx + 1})`,
        chord: chordSymbol,
        frets: entry.frets,
        baseFret: entry.baseFret,
        source: 'solver',
      };
    });
}

function isStandardIntervalTuning(strings: number[]): boolean {
  if (strings.length !== 6) return false;
  const eStd = TUNING_PRESETS['e-standard'].strings;
  const delta = strings[0] - eStd[0];
  return strings.every((s, i) => s - eStd[i] === delta);
}

/**
 * Retrieve voicings for `chordSymbol` in `tuning`, combining custom voicings, built-in voicings
 * (for E Standard / Eb Standard / uniformly shifted tunings), and algorithmic solver results, deduplicated.
 */
export function getVoicingsForChord(
  chordSymbol: string,
  tuning: GuitarTuning,
  customVoicings: Voicing[] = [],
): Voicing[] {
  const results: Voicing[] = [];
  const seen = new Set<string>();

  const addIfNew = (voicing: Voicing) => {
    const key = voicing.frets.join(',');
    if (!seen.has(key)) {
      seen.add(key);
      results.push(voicing);
    }
  };

  // 1. Custom voicings matching chord & tuning
  for (const cv of customVoicings) {
    if (cv.chord === chordSymbol && (!cv.tuningId || cv.tuningId === tuning.id)) {
      addIfNew(cv);
    }
  }

  // 2. Built-in voicings (valid for standard-interval tunings like E Standard, Eb Standard)
  if (isStandardIntervalTuning(tuning.strings)) {
    const builtins = BUILTIN_VOICINGS[chordSymbol] ?? [];
    for (const bv of builtins) {
      addIfNew({ ...bv, tuningId: tuning.id });
    }
  }

  // 3. Algorithmic solver results
  // For uniformly shifted standard tunings (e.g. Eb Standard), written chord shapes are relative to E Standard intervals.
  const solverStrings = isStandardIntervalTuning(tuning.strings)
    ? TUNING_PRESETS['e-standard'].strings
    : tuning.strings;
  const solved = solveAltTuningVoicings(chordSymbol, solverStrings, 0, { limit: 6 });
  for (const sv of solved) {
    addIfNew({ ...sv, tuningId: tuning.id });
  }

  return results;
}

/**
 * Pure immutable transform that updates `song.voicingOverrides` for a beat, section, or entire song.
 */
export function applyScopedVoicingReplace(
  song: SongAST,
  chordSymbol: string,
  voicing: Voicing,
  scope: ReplaceScope,
  target?: { sectionId?: string; measureIndex?: number; beatIndex?: number },
): SongAST {
  const nextOverrides: Record<string, Voicing> = { ...song.voicingOverrides };

  if (scope === 'beat') {
    if (target?.measureIndex === undefined || target?.beatIndex === undefined) {
      throw new Error('beat scope requires target.measureIndex and target.beatIndex');
    }
    nextOverrides[`${target.measureIndex}:${target.beatIndex}`] = { ...voicing };
  } else if (scope === 'section') {
    if (!target?.sectionId) {
      throw new Error('section scope requires target.sectionId');
    }
    nextOverrides[`${target.sectionId}:${chordSymbol}`] = { ...voicing };
  } else {
    nextOverrides[chordSymbol] = { ...voicing };
  }

  return {
    ...song,
    voicingOverrides: nextOverrides,
  };
}
