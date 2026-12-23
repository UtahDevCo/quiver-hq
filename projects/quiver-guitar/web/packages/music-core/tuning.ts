import type {
  CapoCompensationAdvice,
  CapoRecommendation,
  GuitarProfile,
  GuitarTuning,
} from './types.ts';

const SHARP_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const FLAT_NOTES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;
const GUITAR_DEFAULT_NOTES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

const NOTE_TO_PC: Record<string, number> = {
  C: 0,
  'B#': 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  Fb: 4,
  F: 5,
  'E#': 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
  Cb: 11,
};

export const TUNING_PRESETS: Record<string, GuitarTuning> = {
  'e-standard': {
    id: 'e-standard',
    name: 'E Standard',
    strings: [40, 45, 50, 55, 59, 64],
    labels: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
  },
  'eb-standard': {
    id: 'eb-standard',
    name: 'Eb Standard',
    strings: [39, 44, 49, 54, 58, 63],
    labels: ['Eb2', 'Ab2', 'Db3', 'Gb3', 'Bb3', 'Eb4'],
  },
  'drop-d': {
    id: 'drop-d',
    name: 'Drop D',
    strings: [38, 45, 50, 55, 59, 64],
    labels: ['D2', 'A2', 'D3', 'G3', 'B3', 'E4'],
  },
  'drop-db': {
    id: 'drop-db',
    name: 'Drop Db',
    strings: [37, 44, 49, 54, 58, 63],
    labels: ['Db2', 'Ab2', 'Db3', 'Gb3', 'Bb3', 'Eb4'],
  },
  dadgad: {
    id: 'dadgad',
    name: 'DADGAD',
    strings: [38, 45, 50, 55, 57, 62],
    labels: ['D2', 'A2', 'D3', 'G3', 'A3', 'D4'],
  },
  'open-g': {
    id: 'open-g',
    name: 'Open G',
    strings: [38, 43, 50, 55, 59, 62],
    labels: ['D2', 'G2', 'D3', 'G3', 'B3', 'D4'],
  },
  'open-d': {
    id: 'open-d',
    name: 'Open D',
    strings: [38, 45, 50, 54, 57, 62],
    labels: ['D2', 'A2', 'D3', 'F#3', 'A3', 'D4'],
  },
};

export const TUNING_PRESET_LIST: GuitarTuning[] = Object.values(TUNING_PRESETS);

export function getTuningPreset(id: string): GuitarTuning | undefined {
  return TUNING_PRESETS[id];
}

export function mod12(n: number): number {
  return ((n % 12) + 12) % 12;
}

/**
 * Convert a MIDI pitch number (e.g. 40 -> 'E2', 60 -> 'C4', 39 -> 'Eb2' when preferFlats=true) to a note name.
 */
export function midiToNoteName(midi: number, preferFlats = false): string {
  const pc = mod12(Math.round(midi));
  const octave = Math.floor(Math.round(midi) / 12) - 1;
  const table = preferFlats ? FLAT_NOTES : SHARP_NOTES;
  return `${table[pc]}${octave}`;
}

/**
 * Convert a note name (e.g. 'C', 'F#', 'Eb2', 'Bb3') to pitch class 0..11.
 */
export function noteNameToPitchClass(name: string): number {
  const trimmed = name.trim();
  const match = /^([A-Ga-g])([#b]?)/.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid note name: "${name}"`);
  }
  const key = match[1].toUpperCase() + (match[2] ?? '');
  const pc = NOTE_TO_PC[key];
  if (pc === undefined) {
    throw new Error(`Unknown note pitch class: "${name}"`);
  }
  return pc;
}

function pitchClassToSpelling(pc: number, preferFlats?: boolean, originalAccidental?: string): string {
  const normalized = mod12(pc);
  if (preferFlats === true) return FLAT_NOTES[normalized];
  if (preferFlats === false) return SHARP_NOTES[normalized];
  if (originalAccidental === '#') return SHARP_NOTES[normalized];
  if (originalAccidental === 'b') return FLAT_NOTES[normalized];
  return GUITAR_DEFAULT_NOTES[normalized];
}

/**
 * Transpose a chord symbol (including slash bass notes like 'A/E', 'G/B', 'D/E') by `semitones`.
 */
export function transposeChordSymbol(
  chord: string,
  semitones: number,
  preferFlats?: boolean,
): string {
  const trimmed = chord.trim();
  if (!trimmed || trimmed === 'N.C.' || trimmed === 'NC') return trimmed;

  const shift = mod12(semitones);
  if (shift === 0 && preferFlats === undefined) return trimmed;

  const match = /^([A-Ga-g])([#b]?)([^/]*)(?:\/([A-Ga-g])([#b]?))?$/.exec(trimmed);
  if (!match) return trimmed;

  const [, rootLetter, rootAcc, quality, bassLetter, bassAcc] = match;
  const rootPc = noteNameToPitchClass(`${rootLetter.toUpperCase()}${rootAcc}`);
  const newRoot = pitchClassToSpelling(rootPc + semitones, preferFlats, rootAcc);

  if (bassLetter) {
    const bassPc = noteNameToPitchClass(`${bassLetter.toUpperCase()}${bassAcc ?? ''}`);
    const newBass = pitchClassToSpelling(bassPc + semitones, preferFlats, bassAcc || rootAcc);
    return `${newRoot}${quality}/${newBass}`;
  }

  return `${newRoot}${quality}`;
}

/**
 * Compute concert MIDI pitch for a guitar note.
 * @param tuningStrings 6 MIDI pitches ordered String 6 (low) to String 1 (high)
 * @param capo Capo fret (0 = no capo)
 * @param stringNum 1-indexed string (1 = high E, 6 = low E)
 * @param fret Fret relative to capo (0 = open at capo)
 */
export function getConcertMidi(
  tuningStrings: number[],
  capo: number,
  stringNum: number,
  fret: number,
): number {
  const idx = 6 - stringNum;
  if (idx < 0 || idx >= tuningStrings.length) {
    throw new Error(`Invalid string number: ${stringNum}`);
  }
  return tuningStrings[idx] + capo + fret;
}

/**
 * Return the chord-tone interval label ('R', 'b3', '3', '4', '5', 'b7', '7', '9', etc.)
 * for a sounding concert MIDI note against a written (capo-relative) chord symbol.
 */
export function getIntervalLabel(midi: number, chordSymbol: string, capo = 0): string {
  const trimmed = chordSymbol.trim();
  const match = /^([A-Ga-g])([#b]?)([^/]*)/.exec(trimmed);
  if (!match) return '';

  const rootPc = noteNameToPitchClass(`${match[1].toUpperCase()}${match[2] ?? ''}`);
  const quality = (match[3] ?? '').toLowerCase();
  const concertRootPc = mod12(rootPc + capo);
  const diff = mod12(Math.round(midi) - concertRootPc);

  switch (diff) {
    case 0:
      return 'R';
    case 1:
      return 'b9';
    case 2:
      return quality.includes('sus2') ? '2' : '9';
    case 3:
      return 'b3';
    case 4:
      return '3';
    case 5:
      return quality.includes('11') ? '11' : '4';
    case 6:
      return 'b5';
    case 7:
      return '5';
    case 8:
      return quality.includes('aug') || quality.includes('#5') ? '#5' : 'b6';
    case 9:
      return quality.includes('13') ? '13' : '6';
    case 10:
      return 'b7';
    case 11:
      return '7';
    default:
      return '';
  }
}

function formatSemitones(delta: number): string {
  return `${delta > 0 ? '+' : ''}${delta} st`;
}

/**
 * Compare the score's tuning + capo against the user's physical guitar profile and advise
 * capo compensation, audio pitch-shift, or per-string retuning.
 */
export function computeCapoCompensation(
  scoreTuning: GuitarTuning,
  scoreCapo: number,
  physicalGuitar: GuitarProfile,
): CapoCompensationAdvice {
  const perStringDeltas = scoreTuning.strings.map(
    (scoreMidi, idx) => (physicalGuitar.strings[idx] ?? scoreMidi) - scoreMidi,
  );
  const isUniformShift = perStringDeltas.every((d) => d === perStringDeltas[0]);

  if (isUniformShift) {
    const deltaSemitones = perStringDeltas[0] ?? 0;
    const needsCompensation = deltaSemitones !== 0;

    if (!needsCompensation) {
      return {
        deltaSemitones: 0,
        compensatedCapo: scoreCapo,
        audioPitchShiftSemitones: 0,
        needsCompensation: false,
        isUniformShift: true,
        perStringDeltas,
        retuneInstructions: [],
        summary:
          scoreCapo > 0
            ? `Your guitar matches ${scoreTuning.name}. Put capo on Fret ${scoreCapo} as written.`
            : `Your guitar matches ${scoreTuning.name}. Play open (no capo).`,
      };
    }

    const targetCapo = scoreCapo - deltaSemitones;
    const compensatedCapo = targetCapo >= 0 && targetCapo <= 12 ? targetCapo : null;
    const audioPitchShiftSemitones = deltaSemitones;

    const summary =
      compensatedCapo !== null
        ? `Your guitar is ${physicalGuitar.tuningName} (${formatSemitones(deltaSemitones)}). Put capo on Fret ${compensatedCapo} to match concert pitch with identical shapes, or keep Capo ${scoreCapo} and pitch-shift backing audio ${formatSemitones(audioPitchShiftSemitones)}.`
        : `Your guitar is ${physicalGuitar.tuningName} (${formatSemitones(deltaSemitones)}), which is too high to compensate with a capo (needed Fret ${targetCapo}). Pitch-shift backing audio ${formatSemitones(audioPitchShiftSemitones)} or retune down ${formatSemitones(-deltaSemitones)}.`;

    return {
      deltaSemitones,
      compensatedCapo,
      audioPitchShiftSemitones,
      needsCompensation: true,
      isUniformShift: true,
      perStringDeltas,
      retuneInstructions: [],
      summary,
    };
  }

  // Non-uniform tuning difference (e.g. Drop D vs Eb Standard, or DADGAD vs E Standard).
  const retuneInstructions: string[] = [];
  for (let i = 0; i < perStringDeltas.length; i++) {
    const delta = perStringDeltas[i];
    if (delta !== 0) {
      const stringNum = 6 - i;
      const retuneDelta = -delta; // amount needed to reach scoreTuning
      const fromName = midiToNoteName(physicalGuitar.strings[i], delta < 0);
      const toName = midiToNoteName(scoreTuning.strings[i], false);
      retuneInstructions.push(
        `String ${stringNum}: ${formatSemitones(retuneDelta)} (${fromName} -> ${toName})`,
      );
    }
  }

  // Use the most common delta across strings as the reference shift
  const freq = new Map<number, number>();
  for (const d of perStringDeltas) {
    freq.set(d, (freq.get(d) ?? 0) + 1);
  }
  let dominantDelta = perStringDeltas[0] ?? 0;
  let maxCount = 0;
  for (const [d, count] of freq.entries()) {
    if (count > maxCount) {
      dominantDelta = d;
      maxCount = count;
    }
  }

  const summary = `Your guitar (${physicalGuitar.tuningName}) has different string intervals from ${scoreTuning.name}. Retune to match: ${retuneInstructions.join(', ')}.`;

  return {
    deltaSemitones: dominantDelta,
    compensatedCapo: null,
    audioPitchShiftSemitones: dominantDelta,
    needsCompensation: true,
    isUniformShift: false,
    perStringDeltas,
    retuneInstructions,
    summary,
  };
}

const OPEN_FRIENDLY_CHORDS = new Set([
  'G', 'C', 'D', 'A', 'E',
  'Em', 'Am', 'Dm',
  'G7', 'C7', 'D7', 'A7', 'E7',
  'Em7', 'Am7', 'Dm7',
  'Gmaj7', 'Cmaj7', 'Dmaj7', 'Amaj7',
  'Cadd9', 'Dsus4', 'Dsus2', 'Asus2', 'Asus4', 'Esus4',
  'G/B', 'D/F#', 'C/G', 'A/E', 'D/E', 'G/D', 'Am/G', 'C/B', 'Em/D',
]);

const MODERATE_CHORDS = new Set([
  'Fmaj7', 'Bm7', 'F#m7', 'F', 'Bm', 'B7', 'F#m', 'A/C#', 'E/G#',
]);

function scoreChordForOpenGuitar(chord: string): { points: number; isOpen: boolean } {
  const trimmed = chord.trim();
  if (OPEN_FRIENDLY_CHORDS.has(trimmed)) {
    return { points: 10, isOpen: true };
  }
  if (MODERATE_CHORDS.has(trimmed)) {
    return { points: 4, isOpen: false };
  }
  // Check base root without slash if it's an open-friendly root
  const base = trimmed.split('/')[0];
  if (OPEN_FRIENDLY_CHORDS.has(base)) {
    return { points: 7, isOpen: true };
  }
  if (MODERATE_CHORDS.has(base)) {
    return { points: 3, isOpen: false };
  }
  // Penalize sharp/flat barre chords
  return { points: 0, isOpen: false };
}

/**
 * Evaluate capos 0..9 against a song's chord progression (in concert pitch, or shifted by `sourceCapo`)
 * and return sorted sweet-spot recommendations maximizing open-chord friendliness.
 */
export function recommendCapoSweetSpots(
  chords: string[],
  physicalTuning?: GuitarTuning,
  sourceCapo = 0,
): CapoRecommendation[] {
  const uniqueSourceChords = Array.from(
    new Set(chords.map((c) => c.trim()).filter((c) => c.length > 0 && c !== 'N.C.')),
  );

  // Convert input chords to concert pitch first
  const concertChords = uniqueSourceChords.map((c) =>
    sourceCapo !== 0 ? transposeChordSymbol(c, sourceCapo) : c,
  );

  // Detect uniform pitch offset of physicalTuning relative to E Standard
  let tuningOffset = 0;
  if (physicalTuning && physicalTuning.strings.length === 6) {
    const eStd = TUNING_PRESETS['e-standard'].strings;
    const deltas = physicalTuning.strings.map((s, i) => s - eStd[i]);
    if (deltas.every((d) => d === deltas[0])) {
      tuningOffset = deltas[0];
    }
  }

  const recommendations: CapoRecommendation[] = [];

  for (let capo = 0; capo <= 9; capo++) {
    // To sound at concert pitch with `capo` on `physicalTuning`, written shapes are transposed by -(capo + tuningOffset)
    const transposeDelta = -(capo + tuningOffset);
    const transposedChords = concertChords.map((c) => transposeChordSymbol(c, transposeDelta));

    let totalPoints = 0;
    let openChordCount = 0;

    for (const c of transposedChords) {
      const { points, isOpen } = scoreChordForOpenGuitar(c);
      totalPoints += points;
      if (isOpen) openChordCount++;
    }

    // Small ergonomics preference for lower capos when scores are close
    const capoPenalty = capo > 7 ? 3 : capo > 5 ? 1.5 : capo * 0.1;
    const normalizedScore =
      concertChords.length > 0
        ? Math.round(((totalPoints / (concertChords.length * 10)) * 100 - capoPenalty) * 10) / 10
        : 0;

    const openList = transposedChords.filter((c) => scoreChordForOpenGuitar(c).isOpen);
    const reason =
      openChordCount > 0
        ? `Capo ${capo} unlocks ${openChordCount}/${concertChords.length} open-friendly shapes (${openList.slice(0, 5).join(', ')}).`
        : `Capo ${capo} requires mostly barre shapes (${transposedChords.slice(0, 4).join(', ')}).`;

    recommendations.push({
      capo,
      score: Math.max(0, normalizedScore),
      openChordCount,
      totalUniqueChords: concertChords.length,
      transposedChords,
      reason,
    });
  }

  return recommendations.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.capo - b.capo;
  });
}
