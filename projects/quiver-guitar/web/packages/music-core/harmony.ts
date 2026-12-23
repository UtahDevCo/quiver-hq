import type { Beat, GuitarTuning, Measure, Note, SongAST, Voicing } from './types.ts';
import { getConcertMidi, mod12, noteNameToPitchClass, TUNING_PRESETS } from './tuning.ts';
import { getVoicingsForChord, parseChordFormula } from './voicings.ts';

export type KeyMode = 'major' | 'minor';
export type HarmonicFunction = 'tonic' | 'predominant' | 'dominant';
export type InversionType = '1st inversion' | '2nd inversion' | 'pedal point';
export type ColorChordCategory = 'secondary-dominant' | 'borrowed' | 'passing-diminished';
export type TransitionVibe =
  | 'Smooth Bassline'
  | 'Pop & Folk'
  | 'Emotional Lift'
  | 'Rock & Modal'
  | 'Jazz & Soul';

export interface ParsedKeySignature {
  root: string;
  mode: KeyMode;
}

export interface DiatonicChordEntry {
  degree: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  roman: string;
  chord: string;
  function: HarmonicFunction;
  roleDescription: string;
  extensions: string[];
  recommendedVoicing: Voicing;
  voicings: Voicing[];
}

export interface InversionChordEntry {
  chord: string;
  roman: string;
  inversionType: InversionType;
  bassNote: string;
  usageTip: string;
  voicings: Voicing[];
}

export interface ColorChordEntry {
  chord: string;
  roman: string;
  category: ColorChordCategory;
  vibe: string;
  resolvesTo: string;
  usageTip: string;
  voicings: Voicing[];
}

export interface TransitionSuggestion {
  toChord: string;
  toRoman: string;
  vibe: TransitionVibe;
  reason: string;
  bassMotion: string;
  commonTones: string[];
  voicing: Voicing;
}

export interface ProgressionChordStep {
  chord: string;
  roman: string;
  beats: number;
}

export interface CuratedProgression {
  id: string;
  name: string;
  vibe: TransitionVibe;
  description: string;
  chords: ProgressionChordStep[];
  bassLine: string;
}

export interface VoiceLeadingAnalysis {
  commonPitchClasses: string[];
  anchorStrings: number[];
  bassDeltaSemitones: number | null;
  bassMotionLabel: string;
  smoothness: 'silky' | 'smooth' | 'bold';
}

export interface ProgressionBuilderItem {
  chord: string;
  beats?: number;
  voicing?: Voicing;
  roman?: string;
}

export interface KeyHarmonyExplorer {
  keyRoot: string;
  mode: KeyMode;
  keyLabel: string;
  scaleNotes: string[];
  diatonic: DiatonicChordEntry[];
  inversions: InversionChordEntry[];
  colorChords: ColorChordEntry[];
  curatedProgressions: CuratedProgression[];
}

export const MAJOR_KEYS = [
  'C',
  'G',
  'D',
  'A',
  'E',
  'B',
  'F#',
  'F',
  'Bb',
  'Eb',
  'Ab',
  'Db',
] as const;

export const MINOR_KEYS = [
  'Am',
  'Em',
  'Bm',
  'F#m',
  'C#m',
  'G#m',
  'Dm',
  'Gm',
  'Cm',
  'Fm',
  'Bbm',
  'Ebm',
] as const;

export const MINOR_KEY_ROOTS = [
  'A',
  'E',
  'B',
  'F#',
  'C#',
  'G#',
  'D',
  'G',
  'C',
  'F',
  'Bb',
  'Eb',
] as const;

const SHARP_SPELLINGS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const FLAT_SPELLINGS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

const FLAT_MAJOR_ROOTS = new Set(['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb']);
const FLAT_MINOR_ROOTS = new Set(['D', 'G', 'C', 'F', 'Bb', 'Eb', 'Ab']);

const MAJOR_SCALE_INTERVALS = [0, 2, 4, 5, 7, 9, 11] as const;
const MINOR_SCALE_INTERVALS = [0, 2, 3, 5, 7, 8, 10] as const;

const CANONICAL_MAJOR_BY_PC: Record<number, string> = {
  0: 'C',
  1: 'Db',
  2: 'D',
  3: 'Eb',
  4: 'E',
  5: 'F',
  6: 'F#',
  7: 'G',
  8: 'Ab',
  9: 'A',
  10: 'Bb',
  11: 'B',
};

const CANONICAL_MINOR_BY_PC: Record<number, string> = {
  0: 'C',
  1: 'C#',
  2: 'D',
  3: 'Eb',
  4: 'E',
  5: 'F',
  6: 'F#',
  7: 'G',
  8: 'G#',
  9: 'A',
  10: 'Bb',
  11: 'B',
};

export function keyPrefersFlats(keyRoot: string, mode: KeyMode): boolean {
  const normalized = normalizeRootForMode(keyRoot, mode);
  return mode === 'major'
    ? FLAT_MAJOR_ROOTS.has(normalized)
    : FLAT_MINOR_ROOTS.has(normalized);
}

function normalizeRootForMode(rawRoot: string, mode: KeyMode): string {
  const trimmed = rawRoot.trim();
  if (!trimmed) return mode === 'major' ? 'C' : 'A';
  try {
    const pc = noteNameToPitchClass(trimmed);
    return mode === 'major' ? CANONICAL_MAJOR_BY_PC[pc] : CANONICAL_MINOR_BY_PC[pc];
  } catch {
    return mode === 'major' ? 'C' : 'A';
  }
}

export function spellPitchClass(pc: number, preferFlats: boolean): string {
  const normalized = mod12(pc);
  return preferFlats ? FLAT_SPELLINGS[normalized] : SHARP_SPELLINGS[normalized];
}

/**
 * Parse a song's key signature string (e.g. "Bm", "G", "F# minor", "Bb major", "Eb")
 * into a canonical `{ root, mode }` pair for the harmony explorer.
 */
export function parseKeySignature(raw?: string): ParsedKeySignature {
  if (!raw || !raw.trim()) {
    return { root: 'C', mode: 'major' };
  }
  const trimmed = raw.trim();
  const match = /^([A-Ga-g])([#b]?)(.*)$/.exec(trimmed);
  if (!match) {
    return { root: 'C', mode: 'major' };
  }
  const [, letter, acc, rest] = match;
  const restLower = rest.trim().toLowerCase();
  const isMinor =
    restLower === 'm' ||
    restLower.startsWith('min') ||
    restLower === '-' ||
    (restLower.startsWith('m') && !restLower.startsWith('maj'));
  const mode: KeyMode = isMinor ? 'minor' : 'major';
  const rawRoot = `${letter.toUpperCase()}${acc}`;
  const root = normalizeRootForMode(rawRoot, mode);
  return { root, mode };
}

/**
 * Return the 7 diatonic scale note spellings for `keyRoot` + `mode`.
 */
export function getScaleNotes(keyRoot: string, mode: KeyMode): string[] {
  const canonicalRoot = normalizeRootForMode(keyRoot, mode);
  const rootPc = noteNameToPitchClass(canonicalRoot);
  const preferFlats = keyPrefersFlats(canonicalRoot, mode);
  const intervals = mode === 'major' ? MAJOR_SCALE_INTERVALS : MINOR_SCALE_INTERVALS;
  return intervals.map((iv) => spellPitchClass(rootPc + iv, preferFlats));
}

function getVoicingsOrFallback(chord: string, tuning: GuitarTuning): Voicing[] {
  const voicings = getVoicingsForChord(chord, tuning);
  if (voicings.length > 0) return voicings;

  // Fallback: strip slash bass if an unusual tuning can't voice the exact inversion
  const slashIdx = chord.indexOf('/');
  if (slashIdx > 0) {
    const base = chord.slice(0, slashIdx);
    const baseVoicings = getVoicingsForChord(base, tuning);
    if (baseVoicings.length > 0) return baseVoicings;
  }

  // Final fallback: construct a minimal root triad placeholder
  return [
    {
      id: `fallback-${chord}`,
      name: `${chord} (Default)`,
      chord,
      frets: [-1, -1, 0, 2, 3, 2],
      baseFret: 1,
      tuningId: tuning.id,
      source: 'solver',
    },
  ];
}

function getChordPitchClasses(chord: string): number[] {
  try {
    const formula = parseChordFormula(chord);
    const set = new Set<number>();
    for (const iv of formula.intervals) {
      set.add(mod12(formula.rootPc + iv));
    }
    set.add(formula.bassPc);
    return Array.from(set);
  } catch {
    return [];
  }
}

function getBassPitchClass(chord: string): number | null {
  try {
    return parseChordFormula(chord).bassPc;
  } catch {
    return null;
  }
}

function getBassNoteName(chord: string, preferFlats: boolean): string {
  const slashIdx = chord.indexOf('/');
  if (slashIdx > 0) {
    return chord.slice(slashIdx + 1).trim();
  }
  const match = /^([A-Ga-g][#b]?)/.exec(chord.trim());
  if (match) return match[1];
  const pc = getBassPitchClass(chord);
  return pc !== null ? spellPitchClass(pc, preferFlats) : '';
}

function shortestSignedSemitoneDelta(fromPc: number, toPc: number): number {
  let diff = mod12(toPc - fromPc);
  if (diff > 6) diff -= 12;
  return diff;
}

function formatBassMotionFromPcs(fromPc: number | null, toPc: number | null): string {
  if (fromPc === null || toPc === null) return 'Smooth shift';
  const delta = shortestSignedSemitoneDelta(fromPc, toPc);
  if (delta === 0) return 'Static pedal (0 st)';
  if (delta === -1) return 'Half-step down (-1 st)';
  if (delta === 1) return 'Half-step up (+1 st)';
  if (delta === -2) return 'Whole-step down (-2 st)';
  if (delta === 2) return 'Whole-step up (+2 st)';
  if (delta === -3) return 'Minor 3rd down (-3 st)';
  if (delta === 3) return 'Minor 3rd up (+3 st)';
  if (delta === -4) return 'Major 3rd down (-4 st)';
  if (delta === 4) return 'Major 3rd up (+4 st)';
  if (delta === -5) return 'Down a 4th (-5 st)';
  if (delta === 5) return 'Up a 4th (+5 st)';
  return 'Tritone shift (±6 st)';
}

function formatBassMotionFromMidiDelta(delta: number | null): string {
  if (delta === null) return 'No bass reference';
  if (delta === 0) return 'Static pedal (0 st)';
  const abs = Math.abs(delta);
  const dir = delta > 0 ? 'up' : 'down';
  const sign = delta > 0 ? '+' : '';
  if (abs === 1) return `Half-step ${dir} (${sign}${delta} st)`;
  if (abs === 2) return `Whole-step ${dir} (${sign}${delta} st)`;
  if (abs === 3) return `Minor 3rd ${dir} (${sign}${delta} st)`;
  if (abs === 4) return `Major 3rd ${dir} (${sign}${delta} st)`;
  if (abs === 5) return `4th ${dir} (${sign}${delta} st)`;
  if (abs === 6) return `Tritone ${dir} (${sign}${delta} st)`;
  if (abs === 7) return `5th ${dir} (${sign}${delta} st)`;
  return `Leap ${dir} (${sign}${delta} st)`;
}

function pickBestVoiceLedVoicing(
  fromVoicing: Voicing | undefined,
  candidates: Voicing[],
  tuning: GuitarTuning,
): Voicing {
  if (!fromVoicing || candidates.length <= 1) {
    return candidates[0];
  }

  let best = candidates[0];
  let bestScore = -Infinity;

  for (let idx = 0; idx < candidates.length; idx++) {
    const cand = candidates[idx];
    const vl = analyzeVoiceLeading(fromVoicing, cand, tuning, 0);
    let score = 0;
    score += vl.anchorStrings.length * 3.5;
    score += vl.commonPitchClasses.length * 1.5;
    if (vl.bassDeltaSemitones !== null) {
      score -= Math.min(Math.abs(vl.bassDeltaSemitones), 7) * 0.6;
    }
    // Slight preference for earlier (more standard/open) voicings on ties
    score -= idx * 0.7;
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best;
}

/**
 * Return the 7 diatonic chords for `keyRoot` + `mode`, complete with harmonic function,
 * guitarist-friendly descriptions, playable guitar extensions, and voicings for `tuning`.
 */
export function getDiatonicPalette(
  keyRoot: string,
  mode: KeyMode,
  tuning: GuitarTuning = TUNING_PRESETS['e-standard'],
): DiatonicChordEntry[] {
  const scale = getScaleNotes(keyRoot, mode);

  if (mode === 'major') {
    const specs: Array<{
      degree: 1 | 2 | 3 | 4 | 5 | 6 | 7;
      roman: string;
      suffix: string;
      fn: HarmonicFunction;
      desc: string;
      exts: (r: string) => string[];
    }> = [
      {
        degree: 1,
        roman: 'I',
        suffix: '',
        fn: 'tonic',
        desc: 'Home base and tonal center; anchors phrases and resolves tension.',
        exts: (r) => [`${r}maj7`, `${r}add9`, `${r}6`, `${r}sus2`, `${r}sus4`],
      },
      {
        degree: 2,
        roman: 'ii',
        suffix: 'm',
        fn: 'predominant',
        desc: 'Smooth predominant bridge that sets up V or softens a turnaround.',
        exts: (r) => [`${r}m7`, `${r}m9`, `${r}m6`],
      },
      {
        degree: 3,
        roman: 'iii',
        suffix: 'm',
        fn: 'tonic',
        desc: 'Bittersweet tonic color sharing two notes with both I and V.',
        exts: (r) => [`${r}m7`],
      },
      {
        degree: 4,
        roman: 'IV',
        suffix: '',
        fn: 'predominant',
        desc: 'Warm lift away from home; opens up choruses and plagal cadences.',
        exts: (r) => [`${r}maj7`, `${r}add9`, `${r}6`, `${r}sus2`],
      },
      {
        degree: 5,
        roman: 'V',
        suffix: '',
        fn: 'dominant',
        desc: 'Primary tension chord with a strong magnetic pull back to I.',
        exts: (r) => [`${r}7`, `${r}sus4`, `${r}add9`, `${r}9`, `${r}6`],
      },
      {
        degree: 6,
        roman: 'vi',
        suffix: 'm',
        fn: 'tonic',
        desc: 'Relative minor; adds emotional depth and deceptive resolutions from V.',
        exts: (r) => [`${r}m7`, `${r}m9`, `${r}madd9`],
      },
      {
        degree: 7,
        roman: 'vii°',
        suffix: 'dim',
        fn: 'dominant',
        desc: 'Sharp leading-tone tension; often voiced as m7b5 or swapped for V/3.',
        exts: (r) => [`${r}m7b5`, `${r}dim7`],
      },
    ];

    return specs.map((spec) => {
      const root = scale[spec.degree - 1];
      const chord = `${root}${spec.suffix}`;
      const voicings = getVoicingsOrFallback(chord, tuning);
      return {
        degree: spec.degree,
        roman: spec.roman,
        chord,
        function: spec.fn,
        roleDescription: spec.desc,
        extensions: spec.exts(root),
        recommendedVoicing: voicings[0],
        voicings,
      };
    });
  }

  // Natural Minor
  const minorSpecs: Array<{
    degree: 1 | 2 | 3 | 4 | 5 | 6 | 7;
    roman: string;
    suffix: string;
    fn: HarmonicFunction;
    desc: string;
    exts: (r: string) => string[];
  }> = [
    {
      degree: 1,
      roman: 'i',
      suffix: 'm',
      fn: 'tonic',
      desc: 'Minor tonal center; moody, grounded home base.',
      exts: (r) => [`${r}m7`, `${r}m9`, `${r}madd9`, `${r}m6`],
    },
    {
      degree: 2,
      roman: 'ii°',
      suffix: 'dim',
      fn: 'predominant',
      desc: 'Dark half-diminished predominant that pulls tightly into V7.',
      exts: (r) => [`${r}m7b5`, `${r}dim7`],
    },
    {
      degree: 3,
      roman: 'III',
      suffix: '',
      fn: 'tonic',
      desc: 'Relative major; brightens minor progressions and opens up choruses.',
      exts: (r) => [`${r}maj7`, `${r}add9`, `${r}6`, `${r}sus2`],
    },
    {
      degree: 4,
      roman: 'iv',
      suffix: 'm',
      fn: 'predominant',
      desc: 'Deep, melancholic predominant that builds emotional weight.',
      exts: (r) => [`${r}m7`, `${r}m9`, `${r}m6`],
    },
    {
      degree: 5,
      roman: 'v',
      suffix: 'm',
      fn: 'dominant',
      desc: 'Natural minor dominant; softer modal turnaround than harmonic V7.',
      exts: (r) => [`${r}m7`],
    },
    {
      degree: 6,
      roman: 'VI',
      suffix: '',
      fn: 'predominant',
      desc: 'Epic, soaring major lift; staple of rock, folk, and film anthems.',
      exts: (r) => [`${r}maj7`, `${r}add9`, `${r}6`],
    },
    {
      degree: 7,
      roman: 'VII',
      suffix: '',
      fn: 'dominant',
      desc: 'Driving subtonic chord; creates classic VII-to-i rock resolutions.',
      exts: (r) => [`${r}7`, `${r}add9`, `${r}sus4`, `${r}6`],
    },
  ];

  return minorSpecs.map((spec) => {
    const root = scale[spec.degree - 1];
    const chord = `${root}${spec.suffix}`;
    const voicings = getVoicingsOrFallback(chord, tuning);
    return {
      degree: spec.degree,
      roman: spec.roman,
      chord,
      function: spec.fn,
      roleDescription: spec.desc,
      extensions: spec.exts(root),
      recommendedVoicing: voicings[0],
      voicings,
    };
  });
}

/**
 * Generate the most musically useful guitar inversions & pedal-point slash chords for the key.
 */
export function getInversionChords(
  keyRoot: string,
  mode: KeyMode,
  tuning: GuitarTuning = TUNING_PRESETS['e-standard'],
): InversionChordEntry[] {
  const canonicalRoot = normalizeRootForMode(keyRoot, mode);
  const rootPc = noteNameToPitchClass(canonicalRoot);
  const preferFlats = keyPrefersFlats(canonicalRoot, mode);
  const s = getScaleNotes(canonicalRoot, mode); // 0..6 = degrees 1..7

  if (mode === 'major') {
    const entries: Array<{
      chord: string;
      roman: string;
      inversionType: InversionType;
      bassNote: string;
      usageTip: string;
    }> = [
      {
        chord: `${s[0]}/${s[2]}`,
        roman: 'I/3',
        inversionType: '1st inversion',
        bassNote: s[2],
        usageTip: `Smooth ascending bass bridge between ${s[0]} and ${s[3]}, or walk-down from ${s[3]} to ${s[1]}m7.`,
      },
      {
        chord: `${s[4]}/${s[6]}`,
        roman: 'V/3',
        inversionType: '1st inversion',
        bassNote: s[6],
        usageTip: `Classic walk-down bridge between ${s[0]} and ${s[5]}m7 (${s[0]} → ${s[4]}/${s[6]} → ${s[5]}m7).`,
      },
      {
        chord: `${s[3]}/${s[5]}`,
        roman: 'IV/3',
        inversionType: '1st inversion',
        bassNote: s[5],
        usageTip: `Light, flowing first-inversion IV that connects ${s[5]}m or ${s[0]} smoothly into ${s[1]}m.`,
      },
      {
        chord: `${s[5]}m/${s[0]}`,
        roman: 'vi/3',
        inversionType: '1st inversion',
        bassNote: s[0],
        usageTip: `Keeps ${s[0]} anchored in the bass while shifting upper harmony to the relative minor ${s[5]}m.`,
      },
      {
        chord: `${s[0]}/${s[4]}`,
        roman: 'I/5',
        inversionType: '2nd inversion',
        bassNote: s[4],
        usageTip: `Cadential 6/4 suspension feel; shines right before ${s[4]} in acoustic ballads.`,
      },
      {
        chord: `${s[3]}/${s[0]}`,
        roman: 'IV/5',
        inversionType: '2nd inversion',
        bassNote: s[0],
        usageTip: `Big, grounded ${s[3]} chord over a sustained ${s[0]} tonic bass pedal.`,
      },
      {
        chord: `${s[4]}/${s[0]}`,
        roman: 'V/4',
        inversionType: 'pedal point',
        bassNote: s[0],
        usageTip: `Pedal-point dominant over the ${s[0]} bass for shimmering, unresolved tension.`,
      },
      {
        chord: `${s[5]}m/${s[2]}`,
        roman: 'vi/5',
        inversionType: '2nd inversion',
        bassNote: s[2],
        usageTip: `Stepwise bass connector linking ${s[0]}/${s[2]} toward ${s[3]} or ${s[4]}.`,
      },
    ];

    return entries.map((e) => ({
      ...e,
      voicings: getVoicingsOrFallback(e.chord, tuning),
    }));
  }

  // Minor key inversions & pedals
  const leadingTone = spellPitchClass(rootPc + 11, false);
  const minorEntries: Array<{
    chord: string;
    roman: string;
    inversionType: InversionType;
    bassNote: string;
    usageTip: string;
  }> = [
    {
      chord: `${s[0]}m/${s[2]}`,
      roman: 'i/3',
      inversionType: '1st inversion',
      bassNote: s[2],
      usageTip: `First-inversion tonic that smoothly walks up toward ${s[3]}m or ${s[5]}.`,
    },
    {
      chord: `${s[3]}m/${s[5]}`,
      roman: 'iv/3',
      inversionType: '1st inversion',
      bassNote: s[5],
      usageTip: `Lifted predominant bassline connecting ${s[2]} or ${s[5]} into ${s[4]}7.`,
    },
    {
      chord: `${s[4]}/${leadingTone}`,
      roman: 'V/3',
      inversionType: '1st inversion',
      bassNote: leadingTone,
      usageTip: `Harmonic-minor leading-tone bass (${leadingTone}) that pulls half-step up into ${s[0]}m.`,
    },
    {
      chord: `${s[2]}/${s[4]}`,
      roman: 'III/3',
      inversionType: '1st inversion',
      bassNote: s[4],
      usageTip: `Passing bass bridge between ${s[0]}m and ${s[3]}m or between ${s[5]} and ${s[0]}m.`,
    },
    {
      chord: `${s[0]}m/${s[4]}`,
      roman: 'i/5',
      inversionType: '2nd inversion',
      bassNote: s[4],
      usageTip: `Dramatic minor cadential 6/4 over the dominant bass before ${s[4]}7.`,
    },
    {
      chord: `${s[3]}m/${s[0]}`,
      roman: 'iv/5',
      inversionType: '2nd inversion',
      bassNote: s[0],
      usageTip: `Grounded ${s[3]}m over a sustained ${s[0]} tonic pedal.`,
    },
    {
      chord: `${s[6]}/${s[0]}`,
      roman: 'VII/2',
      inversionType: 'pedal point',
      bassNote: s[0],
      usageTip: `Celtic/folk pedal-point chord ringing ${s[6]} over the low ${s[0]} tonic bass.`,
    },
    {
      chord: `${s[5]}/${s[2]}`,
      roman: 'VI/5',
      inversionType: '2nd inversion',
      bassNote: s[2],
      usageTip: `Resonant second-inversion ${s[5]} sharing its bass with the relative major ${s[2]}.`,
    },
  ];

  void preferFlats;
  return minorEntries.map((e) => ({
    ...e,
    voicings: getVoicingsOrFallback(e.chord, tuning),
  }));
}

/**
 * Generate secondary dominants, borrowed / modal-interchange chords, and passing diminished chords.
 */
export function getColorChords(
  keyRoot: string,
  mode: KeyMode,
  tuning: GuitarTuning = TUNING_PRESETS['e-standard'],
): ColorChordEntry[] {
  const canonicalRoot = normalizeRootForMode(keyRoot, mode);
  const rootPc = noteNameToPitchClass(canonicalRoot);
  const preferFlats = keyPrefersFlats(canonicalRoot, mode);
  const s = getScaleNotes(canonicalRoot, mode);

  if (mode === 'major') {
    const vOfViRoot = spellPitchClass(noteNameToPitchClass(s[5]) + 7, preferFlats);
    const vOfVRoot = spellPitchClass(noteNameToPitchClass(s[4]) + 7, preferFlats);
    const vOfIiRoot = spellPitchClass(noteNameToPitchClass(s[1]) + 7, preferFlats);
    const vOfIvRoot = s[0];
    const vOfIiiRoot = spellPitchClass(noteNameToPitchClass(s[2]) + 7, preferFlats);

    const bVII = spellPitchClass(rootPc + 10, true);
    const bVI = spellPitchClass(rootPc + 8, true);
    const bIII = spellPitchClass(rootPc + 3, true);
    const sharpIV = spellPitchClass(rootPc + 6, false);
    const sharpI = spellPitchClass(rootPc + 1, false);
    const sharpV = spellPitchClass(rootPc + 8, false);

    const entries: Array<Omit<ColorChordEntry, 'voicings'>> = [
      // Secondary dominants
      {
        chord: `${vOfViRoot}7`,
        roman: 'V/vi',
        category: 'secondary-dominant',
        vibe: 'Emotional Pull',
        resolvesTo: `${s[5]}m (vi)`,
        usageTip: `Classic dramatic turn straight into the relative minor ${s[5]}m (or deceptively to ${s[3]}).`,
      },
      {
        chord: `${vOfVRoot}7`,
        roman: 'V/V',
        category: 'secondary-dominant',
        vibe: 'Bright Lift',
        resolvesTo: `${s[4]} (V)`,
        usageTip: `Energizes a chorus turnaround by pushing hard into ${s[4]}.`,
      },
      {
        chord: `${vOfIiRoot}7`,
        roman: 'V/ii',
        category: 'secondary-dominant',
        vibe: 'Jazz & Soul',
        resolvesTo: `${s[1]}m (ii)`,
        usageTip: `Warm gospel/neo-soul pivot that launches a ${s[1]}m7 → ${s[4]}7 → ${s[0]} cadence.`,
      },
      {
        chord: `${vOfIvRoot}7`,
        roman: 'V/IV',
        category: 'secondary-dominant',
        vibe: 'Gospel & Blues',
        resolvesTo: `${s[3]} (IV)`,
        usageTip: `Turns your home ${s[0]} into a dominant 7th that pulls eagerly into ${s[3]}.`,
      },
      {
        chord: `${vOfIiiRoot}7`,
        roman: 'V/iii',
        category: 'secondary-dominant',
        vibe: 'Dramatic Turn',
        resolvesTo: `${s[2]}m (iii)`,
        usageTip: `Adds theatrical tension leading directly into ${s[2]}m.`,
      },
      // Borrowed / Modal interchange
      {
        chord: `${s[3]}m`,
        roman: 'iv',
        category: 'borrowed',
        vibe: 'Bittersweet Nostalgia',
        resolvesTo: `${s[0]} (I)`,
        usageTip: `The iconic minor plagal cadence (${s[3]} → ${s[3]}m → ${s[0]}) borrowed from parallel minor.`,
      },
      {
        chord: `${s[3]}m6`,
        roman: 'iv6',
        category: 'borrowed',
        vibe: 'Cinematic Warmth',
        resolvesTo: `${s[0]} (I)`,
        usageTip: `Even richer version of ${s[3]}m with a glowing 6th that melts into ${s[0]}maj7.`,
      },
      {
        chord: bVII,
        roman: 'bVII',
        category: 'borrowed',
        vibe: 'Mixolydian Anthem',
        resolvesTo: `${s[0]} (I) or ${s[3]} (IV)`,
        usageTip: `Rock & folk powerhouse (${s[0]} → ${bVII} → ${s[3]} → ${s[0]}) with an open Mixolydian roar.`,
      },
      {
        chord: bVI,
        roman: 'bVI',
        category: 'borrowed',
        vibe: 'Epic Rock Lift',
        resolvesTo: `${bVII} (bVII) or ${s[0]} (I)`,
        usageTip: `Sets up the triumphant Mario/rock cadence: ${bVI} → ${bVII} → ${s[0]}.`,
      },
      {
        chord: bIII,
        roman: 'bIII',
        category: 'borrowed',
        vibe: 'Alt-Rock Grit',
        resolvesTo: `${s[3]} (IV) or ${s[0]} (I)`,
        usageTip: `Adds punchy blues-rock attitude between ${s[0]} and ${s[3]}.`,
      },
      {
        chord: s[1],
        roman: 'II',
        category: 'borrowed',
        vibe: 'Lydian Shimmer',
        resolvesTo: `${s[3]} (IV) or ${s[4]} (V)`,
        usageTip: `Major II lifts the ceiling with a bright Lydian sparkle before ${s[3]} or ${s[4]}.`,
      },
      // Passing diminished
      {
        chord: `${sharpIV}dim7`,
        roman: '#iv°7',
        category: 'passing-diminished',
        vibe: 'Chromatic Climb',
        resolvesTo: `${s[4]} (V) or ${s[0]}/${s[4]} (I/5)`,
        usageTip: `Chromatic bass bridge walking up from ${s[3]} through ${sharpIV}dim7 into ${s[4]} or ${s[0]}/${s[4]}.`,
      },
      {
        chord: `${sharpI}dim7`,
        roman: '#i°7',
        category: 'passing-diminished',
        vibe: 'Soulful Walk-Up',
        resolvesTo: `${s[1]}m (ii)`,
        usageTip: `Silky chromatic connector from ${s[0]} up into ${s[1]}m7.`,
      },
      {
        chord: `${sharpV}dim7`,
        roman: '#v°7',
        category: 'passing-diminished',
        vibe: 'Gospel Passing',
        resolvesTo: `${s[5]}m (vi)`,
        usageTip: `Classic gospel/Motown climb from ${s[4]} through ${sharpV}dim7 into ${s[5]}m7.`,
      },
    ];

    return entries.map((e) => ({
      ...e,
      voicings: getVoicingsOrFallback(e.chord, tuning),
    }));
  }

  // Minor key color chords
  const vOfIvRoot = s[0];
  const vOfIiiRoot = s[6];
  const vOfViRoot = s[2];
  const vOfVRoot = spellPitchClass(noteNameToPitchClass(s[4]) + 7, preferFlats);
  const bII = spellPitchClass(rootPc + 1, true);
  const sharpIV = spellPitchClass(rootPc + 6, false);
  const leadingTone = spellPitchClass(rootPc + 11, false);
  const sharpIII = spellPitchClass(rootPc + 4, false);

  const minorEntries: Array<Omit<ColorChordEntry, 'voicings'>> = [
    // Secondary dominants
    {
      chord: `${vOfIvRoot}7`,
      roman: 'V/iv',
      category: 'secondary-dominant',
      vibe: 'Bluesy Gravity',
      resolvesTo: `${s[3]}m (iv)`,
      usageTip: `Turns your tonic ${s[0]}m into a dominant 7th that pulls deeply into ${s[3]}m.`,
    },
    {
      chord: `${vOfIiiRoot}7`,
      roman: 'V/III',
      category: 'secondary-dominant',
      vibe: 'Chorus Brightener',
      resolvesTo: `${s[2]} (III)`,
      usageTip: `Pivots cleanly from minor verses into the relative major ${s[2]}.`,
    },
    {
      chord: `${vOfViRoot}7`,
      roman: 'V/VI',
      category: 'secondary-dominant',
      vibe: 'Warm Surge',
      resolvesTo: `${s[5]} (VI)`,
      usageTip: `Adds soulful drive pushing into the soaring ${s[5]} chord.`,
    },
    {
      chord: `${vOfVRoot}7`,
      roman: 'V/V',
      category: 'secondary-dominant',
      vibe: 'Tension Builder',
      resolvesTo: `${s[4]}7 (V7)`,
      usageTip: `Double-dominant launchpad into harmonic minor ${s[4]}7.`,
    },
    // Borrowed / Modal interchange
    {
      chord: `${s[4]}7`,
      roman: 'V7',
      category: 'borrowed',
      vibe: 'Harmonic Minor Pull',
      resolvesTo: `${s[0]}m (i)`,
      usageTip: `Essential harmonic-minor dominant giving a razor-sharp resolution back to ${s[0]}m.`,
    },
    {
      chord: s[3],
      roman: 'IV',
      category: 'borrowed',
      vibe: 'Dorian Lift',
      resolvesTo: `${s[0]}m (i) or ${s[2]} (III)`,
      usageTip: `Major IV brings bright Dorian groove (think Santana, Pink Floyd, folk grooves).`,
    },
    {
      chord: bII,
      roman: 'bII',
      category: 'borrowed',
      vibe: 'Phrygian / Neapolitan',
      resolvesTo: `${s[0]}m (i) or ${s[4]}7 (V7)`,
      usageTip: `Dark Spanish/Phrygian color that resolves down by half-step into ${s[0]}m or slides into ${s[4]}7.`,
    },
    {
      chord: s[0],
      roman: 'I',
      category: 'borrowed',
      vibe: 'Picardy Sunbreak',
      resolvesTo: `${s[3]}m (iv) or final cadence`,
      usageTip: `Major tonic surprise at the end of a minor phrase for an unexpected ray of light.`,
    },
    {
      chord: `${s[1]}m`,
      roman: 'ii',
      category: 'borrowed',
      vibe: 'Dorian Smoothness',
      resolvesTo: `${s[2]} (III) or ${s[0]}m (i)`,
      usageTip: `Softens the natural ii° into a smooth Dorian minor chord.`,
    },
    // Passing diminished
    {
      chord: `${leadingTone}dim7`,
      roman: 'vii°7',
      category: 'passing-diminished',
      vibe: 'Harmonic Leading Tone',
      resolvesTo: `${s[0]}m (i)`,
      usageTip: `Rootless V7b9 color that pulls tightly half-step up into ${s[0]}m.`,
    },
    {
      chord: `${sharpIV}dim7`,
      roman: '#iv°7',
      category: 'passing-diminished',
      vibe: 'Chromatic Climb',
      resolvesTo: `${s[4]}7 (V7) or ${s[0]}m/${s[4]} (i/5)`,
      usageTip: `Walks chromatically from ${s[3]}m up into ${s[4]}7.`,
    },
    {
      chord: `${sharpIII}dim7`,
      roman: '#iii°7',
      category: 'passing-diminished',
      vibe: 'Passing Tension',
      resolvesTo: `${s[3]}m (iv)`,
      usageTip: `Chromatic bridge climbing up into ${s[3]}m.`,
    },
  ];

  return minorEntries.map((e) => ({
    ...e,
    voicings: getVoicingsOrFallback(e.chord, tuning),
  }));
}

interface CandidateTransition {
  toChord: string;
  toRoman: string;
  vibe: TransitionVibe;
  reason: string;
  priority: number;
}

function classifyChordInKey(
  chord: string,
  keyRoot: string,
  mode: KeyMode,
): { degreeIndex: number | null; isSlash: boolean; isMinor: boolean; isDom7: boolean; roman: string } {
  const canonicalRoot = normalizeRootForMode(keyRoot, mode);
  const keyPc = noteNameToPitchClass(canonicalRoot);
  const intervals = mode === 'major' ? MAJOR_SCALE_INTERVALS : MINOR_SCALE_INTERVALS;
  const trimmed = chord.trim();
  const isSlash = trimmed.includes('/');

  try {
    const formula = parseChordFormula(trimmed);
    const relRoot = mod12(formula.rootPc - keyPc);
    const degIdx = intervals.indexOf(relRoot as never);
    const isMinor = formula.intervals.includes(3) && !formula.intervals.includes(4);
    const isDom7 = formula.intervals.includes(4) && formula.intervals.includes(10);

    // Check inversions first
    if (isSlash) {
      const relBass = mod12(formula.bassPc - keyPc);
      if (mode === 'major') {
        if (degIdx === 0 && relBass === 4) return { degreeIndex: 0, isSlash: true, isMinor, isDom7, roman: 'I/3' };
        if (degIdx === 4 && relBass === 11) return { degreeIndex: 4, isSlash: true, isMinor, isDom7, roman: 'V/3' };
        if (degIdx === 3 && relBass === 9) return { degreeIndex: 3, isSlash: true, isMinor, isDom7, roman: 'IV/3' };
        if (degIdx === 0 && relBass === 7) return { degreeIndex: 0, isSlash: true, isMinor, isDom7, roman: 'I/5' };
      } else {
        if (degIdx === 4 && relBass === 11) return { degreeIndex: 4, isSlash: true, isMinor, isDom7, roman: 'V/3' };
        if (degIdx === 0 && relBass === 3) return { degreeIndex: 0, isSlash: true, isMinor, isDom7, roman: 'i/3' };
      }
    }

    // Borrowed chords
    if (mode === 'major') {
      if (degIdx === 3 && isMinor) return { degreeIndex: 3, isSlash, isMinor, isDom7, roman: 'iv' };
      if (relRoot === 10) return { degreeIndex: null, isSlash, isMinor, isDom7, roman: 'bVII' };
      if (relRoot === 8) return { degreeIndex: null, isSlash, isMinor, isDom7, roman: 'bVI' };
      if (relRoot === 3) return { degreeIndex: null, isSlash, isMinor, isDom7, roman: 'bIII' };
      if (degIdx === 2 && isDom7) return { degreeIndex: 2, isSlash, isMinor, isDom7, roman: 'V/vi' };
      if (degIdx === 1 && (isDom7 || !isMinor)) return { degreeIndex: 1, isSlash, isMinor, isDom7, roman: 'V/V' };
      if (degIdx === 5 && isDom7) return { degreeIndex: 5, isSlash, isMinor, isDom7, roman: 'V/ii' };
      if (degIdx >= 0) {
        const romans = ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°'];
        return { degreeIndex: degIdx, isSlash, isMinor, isDom7, roman: romans[degIdx] };
      }
    } else {
      if (degIdx === 4 && !isMinor) return { degreeIndex: 4, isSlash, isMinor, isDom7, roman: 'V7' };
      if (degIdx === 3 && !isMinor) return { degreeIndex: 3, isSlash, isMinor, isDom7, roman: 'IV' };
      if (relRoot === 1) return { degreeIndex: null, isSlash, isMinor, isDom7, roman: 'bII' };
      if (degIdx >= 0) {
        const romans = ['i', 'ii°', 'III', 'iv', 'v', 'VI', 'VII'];
        return { degreeIndex: degIdx, isSlash, isMinor, isDom7, roman: romans[degIdx] };
      }
    }

    return { degreeIndex: null, isSlash, isMinor, isDom7, roman: 'chromatic' };
  } catch {
    return { degreeIndex: null, isSlash, isMinor: false, isDom7: false, roman: 'unknown' };
  }
}

/**
 * Given any chord in the key (diatonic, inversion, or borrowed), return 6–10 ranked
 * next-chord transition suggestions with vibe tags, bass motion, common tones, and best-fit voicings.
 */
export function getNextChordSuggestions(
  keyRoot: string,
  mode: KeyMode,
  fromChord: string,
  tuning: GuitarTuning = TUNING_PRESETS['e-standard'],
): TransitionSuggestion[] {
  const canonicalRoot = normalizeRootForMode(keyRoot, mode);
  const rootPc = noteNameToPitchClass(canonicalRoot);
  const preferFlats = keyPrefersFlats(canonicalRoot, mode);
  const s = getScaleNotes(canonicalRoot, mode);
  const role = classifyChordInKey(fromChord, canonicalRoot, mode);

  const bVII = spellPitchClass(rootPc + 10, true);
  const bVI = spellPitchClass(rootPc + 8, true);
  const sharpIV = spellPitchClass(rootPc + 6, false);
  const vOfViRoot = spellPitchClass(noteNameToPitchClass(s[5]) + 7, preferFlats);
  const vOfVRoot = spellPitchClass(noteNameToPitchClass(s[4]) + 7, preferFlats);
  const vOfIiRoot = spellPitchClass(noteNameToPitchClass(s[1]) + 7, preferFlats);
  const leadingTone = spellPitchClass(rootPc + 11, false);

  const candidates: CandidateTransition[] = [];
  const add = (
    toChord: string,
    toRoman: string,
    vibe: TransitionVibe,
    reason: string,
    priority: number,
  ) => {
    candidates.push({ toChord, toRoman, vibe, reason, priority });
  };

  if (mode === 'major') {
    const I = s[0];
    const ii = `${s[1]}m`;
    const ii7 = `${s[1]}m7`;
    const iii7 = `${s[2]}m7`;
    const IV = s[3];
    const IVadd9 = `${s[3]}add9`;
    const V = s[4];
    const V7 = `${s[4]}7`;
    const vi = `${s[5]}m`;
    const vi7 = `${s[5]}m7`;
    const I_3 = `${s[0]}/${s[2]}`;
    const V_3 = `${s[4]}/${s[6]}`;
    const iv = `${s[3]}m`;

    switch (role.roman) {
      case 'I':
        add(V_3, 'V/3', 'Smooth Bassline', `Walks the bass down a half-step toward ${vi7}.`, 100);
        add(IVadd9, 'IVadd9', 'Pop & Folk', 'Open, shimmering lift with ringing shared top strings.', 96);
        add(vi7, 'vi7', 'Emotional Lift', 'Immediate move to the relative minor for ballad warmth.', 92);
        add(I_3, 'I/3', 'Smooth Bassline', `Steps the bass up smoothly to launch into ${IV}.`, 90);
        add(`${vOfViRoot}7`, 'V/vi', 'Emotional Lift', `Secondary dominant pull that aims straight at ${vi}.`, 86);
        add(bVII, 'bVII', 'Rock & Modal', 'Mixolydian anthem drop with punchy rock energy.', 84);
        add(`${vOfIiRoot}7`, 'V/ii', 'Jazz & Soul', `Warm neo-soul pivot setting up ${ii7} → ${V7}.`, 80);
        add(V, 'V', 'Pop & Folk', 'Direct energetic move to the dominant.', 78);
        break;

      case 'I/3':
        add(IV, 'IV', 'Smooth Bassline', 'Completes the classic ascending I → I/3 → IV bassline.', 100);
        add(ii7, 'ii7', 'Smooth Bassline', 'Walks the bass down a whole step into a warm predominant.', 94);
        add(vi7, 'vi7', 'Pop & Folk', 'Drops cleanly into the relative minor.', 88);
        add(IVadd9, 'IVadd9', 'Pop & Folk', 'Adds sparkling 9th color on arrival at IV.', 86);
        add(`${sharpIV}dim7`, '#iv°7', 'Jazz & Soul', `Climbs chromatically toward ${V}.`, 82);
        add(V_3, 'V/3', 'Smooth Bassline', 'Reverses direction into a stately dominant inversion.', 78);
        add(I, 'I', 'Pop & Folk', 'Settles back down to root-position home.', 74);
        break;

      case 'V/3':
        add(vi7, 'vi7', 'Smooth Bassline', 'Resolves the iconic descending bassline into the relative minor.', 100);
        add(I, 'I', 'Smooth Bassline', 'Leading-tone bass resolves half-step up to home.', 95);
        add(IV, 'IV', 'Pop & Folk', 'Deceptive folk drop that keeps momentum flowing.', 88);
        add(V, 'V', 'Pop & Folk', 'Re-anchors the dominant in root position.', 84);
        add(I_3, 'I/3', 'Smooth Bassline', 'Smoothly walks into first-inversion tonic.', 80);
        add(ii7, 'ii7', 'Jazz & Soul', 'Softens the cadence into a gentle predominant.', 76);
        add(bVII, 'bVII', 'Rock & Modal', 'Unexpected modal detour with rock swagger.', 72);
        break;

      case 'IV':
      case 'IV/3':
        add(I_3, 'I/3', 'Smooth Bassline', `Walks the bass down smoothly toward ${ii7} or ${I}.`, 100);
        add(V, 'V', 'Pop & Folk', 'Classic predominant-to-dominant build.', 96);
        add(iv, 'iv', 'Emotional Lift', 'Bittersweet minor plagal shift before resolving to I.', 94);
        add(I, 'I', 'Pop & Folk', 'Warm plagal resolution straight back home.', 90);
        add(`${sharpIV}dim7`, '#iv°7', 'Jazz & Soul', `Chromatic bass climb straight into ${V} or ${I}/${s[4]}.`, 86);
        add(V_3, 'V/3', 'Smooth Bassline', 'Lifts into first-inversion dominant for voice-led motion.', 82);
        add(ii7, 'ii7', 'Jazz & Soul', 'Extends the predominant with smooth relative-minor color.', 78);
        add(vi7, 'vi7', 'Emotional Lift', 'Melancholic pullback sharing two chord tones.', 75);
        break;

      case 'V':
        add(I, 'I', 'Pop & Folk', 'Authentic resolution home; releases all dominant tension.', 100);
        add(vi7, 'vi7', 'Emotional Lift', 'Deceptive cadence that keeps the story going.', 94);
        add(IV, 'IV', 'Rock & Modal', 'Anthemic rock retreat from V back to IV.', 88);
        add(I_3, 'I/3', 'Smooth Bassline', 'Lighter first-inversion resolution that keeps phrases moving.', 84);
        add(`${I}maj7`, 'Imaj7', 'Jazz & Soul', 'Lush, glowing resolution with major-7th warmth.', 82);
        add(`${vOfViRoot}7`, 'V/vi', 'Emotional Lift', `Chromatic surge pivoting into ${vi}.`, 78);
        add(bVI, 'bVI', 'Rock & Modal', 'Dramatic deceptive shift to borrowed bVI.', 74);
        break;

      case 'vi':
        add(IV, 'IV', 'Pop & Folk', 'Shares two common tones; opens smoothly into the chorus.', 100);
        add(V, 'V', 'Pop & Folk', 'Steps down cleanly to build dominant tension.', 94);
        add(ii7, 'ii7', 'Jazz & Soul', 'Circle-of-fifths motion launching a smooth ii → V → I.', 90);
        add(I, 'I', 'Pop & Folk', 'Lifts directly back into the bright tonic.', 86);
        add(V_3, 'V/3', 'Smooth Bassline', 'Steps the bass up toward tonic.', 84);
        add(`${vOfVRoot}7`, 'V/V', 'Emotional Lift', `Secondary dominant lift straight into ${V}.`, 80);
        add(IVadd9, 'IVadd9', 'Pop & Folk', 'Keeps ringing upper strings intact across the change.', 78);
        break;

      case 'ii':
        add(V7, 'V7', 'Jazz & Soul', 'Classic ii → V circle-of-fifths engine.', 100);
        add(V, 'V', 'Pop & Folk', 'Clean predominant resolution to the dominant.', 95);
        add(I_3, 'I/3', 'Smooth Bassline', 'Walks the bass up a step toward IV.', 90);
        add(IV, 'IV', 'Pop & Folk', 'Opens up from minor predominant to bright IV.', 86);
        add(V_3, 'V/3', 'Smooth Bassline', 'Tight voice-led move into first-inversion V.', 82);
        add(`${I}/${s[4]}`, 'I/5', 'Smooth Bassline', 'Cadential 6/4 suspension over the dominant bass.', 78);
        add(vi7, 'vi7', 'Emotional Lift', 'Reflective step back to the relative minor.', 74);
        break;

      case 'iii':
        add(vi7, 'vi7', 'Pop & Folk', 'Natural circle-of-fifths drop into relative minor.', 100);
        add(IV, 'IV', 'Emotional Lift', 'Uplifting half-step bass climb into bright IV.', 96);
        add(ii7, 'ii7', 'Smooth Bassline', 'Stepwise descent along the diatonic scale.', 88);
        add(`${vOfIiRoot}7`, 'V/ii', 'Jazz & Soul', `Turns iii into a dominant pull toward ${ii7}.`, 84);
        add(I, 'I', 'Pop & Folk', 'Gentle return home sharing two common tones.', 80);
        add(V, 'V', 'Pop & Folk', 'Slides smoothly into dominant tension.', 76);
        break;

      case 'iv':
        add(I, 'I', 'Emotional Lift', 'Resolves the bittersweet minor plagal cadence home.', 100);
        add(`${I}maj7`, 'Imaj7', 'Jazz & Soul', 'Silky resolution with glowing major-7th color.', 94);
        add(V, 'V', 'Emotional Lift', 'Builds dramatic tension before returning home.', 86);
        add(bVII, 'bVII', 'Rock & Modal', 'Keeps the borrowed minor flavor rolling into a rock lift.', 82);
        add(I_3, 'I/3', 'Smooth Bassline', 'Keeps the bass moving smoothly into the next phrase.', 78);
        add(vi7, 'vi7', 'Emotional Lift', 'Extends the melancholic mood.', 74);
        break;

      case 'bVII':
        add(IV, 'IV', 'Rock & Modal', 'Classic Mixolydian walk: bVII → IV → I.', 100);
        add(I, 'I', 'Rock & Modal', 'Big rock cadence resolving whole-step up to home.', 96);
        add(V, 'V', 'Pop & Folk', 'Re-introduces bright diatonic dominant tension.', 86);
        add(vi7, 'vi7', 'Emotional Lift', 'Half-step bass pull into relative minor.', 82);
        add(bVI, 'bVI', 'Rock & Modal', 'Steps down into an epic modal progression.', 78);
        add(ii7, 'ii7', 'Jazz & Soul', 'Smoothly re-enters diatonic harmony.', 74);
        break;

      case 'bVI':
        add(bVII, 'bVII', 'Rock & Modal', 'Classic heroic climb: bVI → bVII → I.', 100);
        add(V, 'V', 'Emotional Lift', 'Half-step bass drop into a dramatic dominant.', 94);
        add(I, 'I', 'Emotional Lift', 'Cinematic chromatic mediant resolution.', 88);
        add(iv, 'iv', 'Emotional Lift', 'Deepens the borrowed minor color.', 84);
        add(IV, 'IV', 'Pop & Folk', 'Brightens back into diatonic territory.', 78);
        add(V7, 'V7', 'Jazz & Soul', 'Sharp tension leading straight back home.', 74);
        break;

      case 'V/vi':
        add(vi7, 'vi7', 'Emotional Lift', 'Resolves the secondary dominant straight into its target vi.', 100);
        add(IV, 'IV', 'Pop & Folk', 'Classic Beatles/pop deceptive resolution to IV.', 94);
        add(vi, 'vi', 'Emotional Lift', 'Clean triad resolution into relative minor.', 90);
        add(I_3, 'I/3', 'Smooth Bassline', 'Keeps the same bass note for a smooth harmonic pivot.', 84);
        add(ii7, 'ii7', 'Jazz & Soul', 'Sidesteps into a warm jazz turnaround.', 78);
        add(I, 'I', 'Pop & Folk', 'Unexpected snap back to tonic.', 74);
        break;

      case 'V/V':
        add(V, 'V', 'Pop & Folk', 'Resolves secondary dominant energy right into V.', 100);
        add(V7, 'V7', 'Jazz & Soul', 'Smooth dominant chain (V/V → V7 → I).', 95);
        add(IV, 'IV', 'Pop & Folk', 'Breezy folk/pop resolution down to IV.', 90);
        add(`${I}/${s[4]}`, 'I/5', 'Smooth Bassline', 'Suspends over the dominant bass before V.', 84);
        add(V_3, 'V/3', 'Smooth Bassline', 'Voice-led move to first-inversion V.', 80);
        add(I, 'I', 'Pop & Folk', 'Bright direct snap back to home.', 74);
        break;

      default:
        add(I, 'I', 'Pop & Folk', 'Resolves cleanly back to the home tonic.', 100);
        add(IV, 'IV', 'Pop & Folk', 'Opens into the warm diatonic IV chord.', 94);
        add(V, 'V', 'Pop & Folk', 'Builds strong dominant pull.', 90);
        add(vi7, 'vi7', 'Emotional Lift', 'Drops into the expressive relative minor.', 86);
        add(ii7, 'ii7', 'Jazz & Soul', 'Smooth predominant bridge.', 82);
        add(V_3, 'V/3', 'Smooth Bassline', 'Voice-led bass connector.', 78);
        add(I_3, 'I/3', 'Smooth Bassline', 'First-inversion tonic bridge.', 74);
        break;
    }

    // Ensure we always have plenty of fallback candidates if fromChord matched one of them
    add(I, 'I', 'Pop & Folk', 'Resolves to the tonic.', 60);
    add(IV, 'IV', 'Pop & Folk', 'Lifts to the subdominant.', 58);
    add(V, 'V', 'Pop & Folk', 'Builds dominant tension.', 56);
    add(vi7, 'vi7', 'Emotional Lift', 'Shifts to the relative minor.', 54);
    add(ii7, 'ii7', 'Jazz & Soul', 'Smooth predominant connector.', 52);
    add(iii7, 'iii7', 'Emotional Lift', 'Bittersweet mediant color.', 50);
    add(I_3, 'I/3', 'Smooth Bassline', 'Smooth first-inversion tonic.', 48);
    add(V_3, 'V/3', 'Smooth Bassline', 'Stepwise dominant bass bridge.', 46);
  } else {
    // Minor key transitions
    const i = `${s[0]}m`;
    const i7 = `${s[0]}m7`;
    const III = s[2];
    const iv = `${s[3]}m`;
    const iv7 = `${s[3]}m7`;
    const v7 = `${s[4]}m7`;
    const V7 = `${s[4]}7`;
    const VI = s[5];
    const VII = s[6];
    const IVdorian = s[3];
    const V_3 = `${s[4]}/${leadingTone}`;
    const i_3 = `${s[0]}m/${s[2]}`;
    const bII = spellPitchClass(rootPc + 1, true);

    switch (role.roman) {
      case 'i':
        add(VI, 'VI', 'Emotional Lift', 'Soaring drop to the major VI; classic minor anthem opener.', 100);
        add(VII, 'VII', 'Rock & Modal', 'Walks down a whole step to kick off an Andalusian or rock groove.', 96);
        add(iv7, 'iv7', 'Emotional Lift', 'Deepens the minor mood with rich predominant gravity.', 92);
        add(IVdorian, 'IV', 'Rock & Modal', 'Bright Dorian major IV lift with groovy contrast.', 88);
        add(V_3, 'V/3', 'Smooth Bassline', `Chromatic half-step bass walk down to ${leadingTone}.`, 86);
        add(III, 'III', 'Pop & Folk', 'Opens into the bright relative major.', 82);
        add(V7, 'V7', 'Jazz & Soul', 'Sharp harmonic-minor dominant pull.', 78);
        add(bII, 'bII', 'Rock & Modal', 'Dark Phrygian half-step lift.', 74);
        break;

      case 'VI':
        add(VII, 'VII', 'Rock & Modal', 'Classic rock/folk climb: VI → VII → i.', 100);
        add(III, 'III', 'Pop & Folk', 'Brightens into the relative major chorus.', 94);
        add(V7, 'V7', 'Emotional Lift', 'Half-step bass drop for dramatic Andalusian tension.', 92);
        add(iv7, 'iv7', 'Emotional Lift', 'Steps smoothly into minor predominant.', 86);
        add(i, 'i', 'Pop & Folk', 'Resolves directly back to minor tonic.', 82);
        add(`${s[1]}m7b5`, 'iiø7', 'Jazz & Soul', 'Sets up a moody minor iiø7 → V7 → i.', 78);
        break;

      case 'VII':
        add(i, 'i', 'Rock & Modal', 'Driving subtonic resolution straight home.', 100);
        add(VI, 'VI', 'Smooth Bassline', 'Continues the iconic Andalusian descent (i → VII → VI → V7).', 96);
        add(III, 'III', 'Pop & Folk', 'Acts as V/III to launch brightly into relative major.', 92);
        add(iv7, 'iv7', 'Emotional Lift', 'Pivots into minor predominant depth.', 84);
        add(i_3, 'i/3', 'Smooth Bassline', 'Walks the bass smoothly into first-inversion tonic.', 80);
        add(V7, 'V7', 'Emotional Lift', 'Sharpens tension before returning home.', 76);
        break;

      case 'iv':
        add(V7, 'V7', 'Emotional Lift', 'Classic minor predominant-to-dominant cadence.', 100);
        add(i, 'i', 'Pop & Folk', 'Melancholic minor plagal resolution home.', 94);
        add(VII, 'VII', 'Rock & Modal', 'Circle-of-fifths motion into a driving rock lift.', 90);
        add(VI, 'VI', 'Smooth Bassline', 'Shares two notes for an effortless emotional bloom.', 86);
        add(v7, 'v7', 'Jazz & Soul', 'Soft natural-minor dominant move.', 80);
        add(`${sharpIV}dim7`, '#iv°7', 'Jazz & Soul', `Chromatic bass climb straight into ${V7}.`, 76);
        break;

      case 'V7':
      case 'v':
      case 'V/3':
        add(i, 'i', 'Pop & Folk', 'Resolves harmonic tension cleanly back to home.', 100);
        add(i7, 'i7', 'Jazz & Soul', 'Lush minor-7th resolution.', 94);
        add(VI, 'VI', 'Emotional Lift', 'Deceptive minor cadence for cinematic drama.', 90);
        add(iv7, 'iv7', 'Emotional Lift', 'Softens back into predominant.', 82);
        add(III, 'III', 'Pop & Folk', 'Bright modal shift to relative major.', 78);
        add(i_3, 'i/3', 'Smooth Bassline', 'Keeps the bassline flowing forward.', 74);
        break;

      case 'III':
        add(VII, 'VII', 'Pop & Folk', 'Classic pop/rock minor turnaround (i → VI → III → VII).', 100);
        add(VI, 'VI', 'Emotional Lift', 'Warm circle-of-fifths drop to VI.', 94);
        add(iv7, 'iv7', 'Emotional Lift', 'Pulls back into moody minor territory.', 88);
        add(i, 'i', 'Pop & Folk', 'Returns home to the relative minor.', 84);
        add(V7, 'V7', 'Jazz & Soul', 'Sharp pivot back into harmonic minor.', 78);
        break;

      default:
        add(i, 'i', 'Pop & Folk', 'Resolves back to the minor tonic.', 100);
        add(VI, 'VI', 'Emotional Lift', 'Lifts into the soaring major VI.', 94);
        add(VII, 'VII', 'Rock & Modal', 'Drives forward with the subtonic VII.', 90);
        add(iv7, 'iv7', 'Emotional Lift', 'Grounds the harmony in minor iv.', 86);
        add(V7, 'V7', 'Jazz & Soul', 'Adds harmonic-minor dominant pull.', 82);
        add(III, 'III', 'Pop & Folk', 'Brightens into relative major.', 78);
        break;
    }

    add(i, 'i', 'Pop & Folk', 'Returns to minor tonic.', 60);
    add(VI, 'VI', 'Emotional Lift', 'Soaring major VI.', 58);
    add(VII, 'VII', 'Rock & Modal', 'Driving VII.', 56);
    add(iv7, 'iv7', 'Emotional Lift', 'Predominant iv7.', 54);
    add(V7, 'V7', 'Jazz & Soul', 'Harmonic minor V7.', 52);
    add(III, 'III', 'Pop & Folk', 'Relative major III.', 50);
    add(IVdorian, 'IV', 'Rock & Modal', 'Dorian major IV.', 48);
    add(i_3, 'i/3', 'Smooth Bassline', 'First-inversion tonic.', 46);
  }

  const fromPcs = new Set(getChordPitchClasses(fromChord));
  const fromBassPc = getBassPitchClass(fromChord);
  const fromVoicings = getVoicingsForChord(fromChord, tuning);
  const fromVoicing = fromVoicings[0];

  const seen = new Set<string>([fromChord.trim()]);
  const deduped: CandidateTransition[] = [];
  for (const c of candidates.sort((a, b) => b.priority - a.priority)) {
    if (!seen.has(c.toChord)) {
      seen.add(c.toChord);
      deduped.push(c);
    }
    if (deduped.length >= 8) break;
  }

  return deduped.map((c) => {
    const toPcs = getChordPitchClasses(c.toChord);
    const commonTones = toPcs
      .filter((pc) => fromPcs.has(pc))
      .map((pc) => spellPitchClass(pc, preferFlats));
    const toBassPc = getBassPitchClass(c.toChord);
    const bassMotion = formatBassMotionFromPcs(fromBassPc, toBassPc);
    const voicings = getVoicingsOrFallback(c.toChord, tuning);
    const voicing = pickBestVoiceLedVoicing(fromVoicing, voicings, tuning);

    return {
      toChord: c.toChord,
      toRoman: c.toRoman,
      vibe: c.vibe,
      reason: c.reason,
      bassMotion,
      commonTones,
      voicing,
    };
  });
}

/**
 * Return 8 curated, guitar-idiomatic progressions transposed cleanly into `keyRoot` + `mode`.
 */
export function getCuratedProgressions(
  keyRoot: string,
  mode: KeyMode,
  _tuning: GuitarTuning = TUNING_PRESETS['e-standard'],
): CuratedProgression[] {
  const canonicalRoot = normalizeRootForMode(keyRoot, mode);
  const rootPc = noteNameToPitchClass(canonicalRoot);
  const preferFlats = keyPrefersFlats(canonicalRoot, mode);
  const s = getScaleNotes(canonicalRoot, mode);

  const withBassLine = (
    item: Omit<CuratedProgression, 'bassLine'>,
  ): CuratedProgression => ({
    ...item,
    bassLine: item.chords
      .map((step) => getBassNoteName(step.chord, preferFlats))
      .join(' → '),
  });

  if (mode === 'major') {
    const I = s[0];
    const ii7 = `${s[1]}m7`;
    const ii9 = `${s[1]}m9`;
    const IV = s[3];
    const IVadd9 = `${s[3]}add9`;
    const iv = `${s[3]}m`;
    const V = s[4];
    const V7 = `${s[4]}7`;
    const Vsus4 = `${s[4]}sus4`;
    const vi7 = `${s[5]}m7`;
    const I_3 = `${s[0]}/${s[2]}`;
    const V_3 = `${s[4]}/${s[6]}`;
    const vOfVi = `${spellPitchClass(noteNameToPitchClass(s[5]) + 7, preferFlats)}7`;
    const vOfIi = `${spellPitchClass(noteNameToPitchClass(s[1]) + 7, preferFlats)}7`;
    const bVII = spellPitchClass(rootPc + 10, true);

    return [
      withBassLine({
        id: 'acoustic-walk-down',
        name: 'Acoustic Walk-Down',
        vibe: 'Smooth Bassline',
        description:
          'Classic descending bassline using first inversions so every chord melts into the next.',
        chords: [
          { chord: I, roman: 'I', beats: 2 },
          { chord: V_3, roman: 'V/3', beats: 2 },
          { chord: vi7, roman: 'vi7', beats: 2 },
          { chord: V, roman: 'V', beats: 2 },
          { chord: IV, roman: 'IV', beats: 2 },
          { chord: I_3, roman: 'I/3', beats: 2 },
          { chord: ii7, roman: 'ii7', beats: 2 },
          { chord: V, roman: 'V', beats: 2 },
        ],
      }),
      withBassLine({
        id: 'ringing-top-strings',
        name: 'Ringing Top-Strings Shimmer',
        vibe: 'Pop & Folk',
        description:
          'Locks anchor fingers on the top strings while the bass shifts underneath for lush acoustic shimmer.',
        chords: [
          { chord: I, roman: 'I', beats: 4 },
          { chord: IVadd9, roman: 'IVadd9', beats: 4 },
          { chord: vi7, roman: 'vi7', beats: 4 },
          { chord: Vsus4, roman: 'Vsus4', beats: 4 },
        ],
      }),
      withBassLine({
        id: 'bittersweet-minor-plagal',
        name: 'Bittersweet Minor Plagal',
        vibe: 'Emotional Lift',
        description:
          'Borrows the parallel minor iv chord for that unmistakable nostalgic resolution back home.',
        chords: [
          { chord: I, roman: 'I', beats: 4 },
          { chord: IV, roman: 'IV', beats: 4 },
          { chord: iv, roman: 'iv', beats: 4 },
          { chord: I, roman: 'I', beats: 4 },
        ],
      }),
      withBassLine({
        id: 'secondary-dominant-pull',
        name: 'Secondary Dominant Pull',
        vibe: 'Emotional Lift',
        description:
          'Uses V/vi to inject magnetic chromatic tension straight into the relative minor.',
        chords: [
          { chord: I, roman: 'I', beats: 4 },
          { chord: vOfVi, roman: 'V/vi', beats: 4 },
          { chord: vi7, roman: 'vi7', beats: 4 },
          { chord: IV, roman: 'IV', beats: 4 },
        ],
      }),
      withBassLine({
        id: 'mixolydian-anthem',
        name: 'Mixolydian Anthem',
        vibe: 'Rock & Modal',
        description:
          'Borrows the bVII chord for an open, driving rock & folk turnaround.',
        chords: [
          { chord: I, roman: 'I', beats: 4 },
          { chord: bVII, roman: 'bVII', beats: 4 },
          { chord: IV, roman: 'IV', beats: 4 },
          { chord: I, roman: 'I', beats: 4 },
        ],
      }),
      withBassLine({
        id: 'ascending-bass-lift',
        name: 'Ascending Bass Lift',
        vibe: 'Smooth Bassline',
        description:
          'Climbs step-by-step through I/3 and V/3 to build effortless forward momentum.',
        chords: [
          { chord: I, roman: 'I', beats: 4 },
          { chord: I_3, roman: 'I/3', beats: 4 },
          { chord: IV, roman: 'IV', beats: 4 },
          { chord: V_3, roman: 'V/3', beats: 4 },
        ],
      }),
      withBassLine({
        id: 'emotional-folk-turnaround',
        name: 'Emotional Folk Turnaround',
        vibe: 'Pop & Folk',
        description:
          'Starts on the relative minor for an intimate verse feel and pivots back via V/3.',
        chords: [
          { chord: vi7, roman: 'vi7', beats: 4 },
          { chord: IV, roman: 'IV', beats: 4 },
          { chord: I, roman: 'I', beats: 4 },
          { chord: V_3, roman: 'V/3', beats: 4 },
        ],
      }),
      withBassLine({
        id: 'warm-neo-soul-cadence',
        name: 'Warm Neo-Soul Cadence',
        vibe: 'Jazz & Soul',
        description:
          'Lush 7th and 9th extensions linked by V/ii for a smooth, soulful turnaround.',
        chords: [
          { chord: `${I}maj7`, roman: 'Imaj7', beats: 4 },
          { chord: vOfIi, roman: 'V/ii', beats: 4 },
          { chord: ii9, roman: 'ii9', beats: 4 },
          { chord: V7, roman: 'V7', beats: 4 },
        ],
      }),
    ];
  }

  // Minor key curated progressions
  const i = `${s[0]}m`;
  const i7 = `${s[0]}m7`;
  const i9 = `${s[0]}m9`;
  const III = s[2];
  const iv = `${s[3]}m`;
  const iv7 = `${s[3]}m7`;
  const iv9 = `${s[3]}m9`;
  const IVdorian = s[3];
  const V7 = `${s[4]}7`;
  const VI = s[5];
  const VII = s[6];
  const leadingTone = spellPitchClass(rootPc + 11, false);
  const V_3 = `${s[4]}/${leadingTone}`;
  const i_3 = `${s[0]}m/${s[2]}`;
  const VII_pedal = `${s[6]}/${s[0]}`;
  const bII = spellPitchClass(rootPc + 1, true);

  return [
    withBassLine({
      id: 'andalusian-walk-down',
      name: 'Andalusian Walk-Down',
      vibe: 'Smooth Bassline',
      description:
        'Timeless descending minor bassline resolving through harmonic-minor V7.',
      chords: [
        { chord: i, roman: 'i', beats: 4 },
        { chord: VII, roman: 'VII', beats: 4 },
        { chord: VI, roman: 'VI', beats: 4 },
        { chord: V7, roman: 'V7', beats: 4 },
      ],
    }),
    withBassLine({
      id: 'dorian-shimmer',
      name: 'Dorian Shimmer',
      vibe: 'Rock & Modal',
      description:
        'Swaps minor iv for a bright Dorian major IV to give minor grooves an uplifting pulse.',
      chords: [
        { chord: i7, roman: 'i7', beats: 4 },
        { chord: IVdorian, roman: 'IV', beats: 4 },
        { chord: i7, roman: 'i7', beats: 4 },
        { chord: VII, roman: 'VII', beats: 4 },
      ],
    }),
    withBassLine({
      id: 'cinematic-minor-anthem',
      name: 'Cinematic Minor Anthem',
      vibe: 'Emotional Lift',
      description:
        'Soaring i → VI → III → VII arc that opens up from intimate verses into huge choruses.',
      chords: [
        { chord: i, roman: 'i', beats: 4 },
        { chord: VI, roman: 'VI', beats: 4 },
        { chord: III, roman: 'III', beats: 4 },
        { chord: VII, roman: 'VII', beats: 4 },
      ],
    }),
    withBassLine({
      id: 'chromatic-bass-lament',
      name: 'Chromatic Bass Lament',
      vibe: 'Smooth Bassline',
      description:
        'Uses V/3 and i/3 inversions to weave a singing bassline underneath minor harmony.',
      chords: [
        { chord: i, roman: 'i', beats: 4 },
        { chord: V_3, roman: 'V/3', beats: 4 },
        { chord: i_3, roman: 'i/3', beats: 4 },
        { chord: iv, roman: 'iv', beats: 4 },
      ],
    }),
    withBassLine({
      id: 'harmonic-pull-ballad',
      name: 'Harmonic Pull Ballad',
      vibe: 'Emotional Lift',
      description:
        'Classic minor cadence pairing deep iv7 with the razor-sharp tension of V7.',
      chords: [
        { chord: i, roman: 'i', beats: 4 },
        { chord: iv7, roman: 'iv7', beats: 4 },
        { chord: V7, roman: 'V7', beats: 4 },
        { chord: i, roman: 'i', beats: 4 },
      ],
    }),
    withBassLine({
      id: 'pedal-point-folk',
      name: 'Pedal-Point Folk',
      vibe: 'Pop & Folk',
      description:
        'Drones the tonic bass underneath VII/2 for an evocative acoustic folk texture.',
      chords: [
        { chord: i, roman: 'i', beats: 4 },
        { chord: VII_pedal, roman: 'VII/2', beats: 4 },
        { chord: VI, roman: 'VI', beats: 4 },
        { chord: V7, roman: 'V7', beats: 4 },
      ],
    }),
    withBassLine({
      id: 'phrygian-tension',
      name: 'Phrygian Tension',
      vibe: 'Rock & Modal',
      description:
        'Borrows the dark bII Neapolitan chord for dramatic Spanish and progressive flair.',
      chords: [
        { chord: i, roman: 'i', beats: 4 },
        { chord: bII, roman: 'bII', beats: 4 },
        { chord: i, roman: 'i', beats: 4 },
        { chord: V7, roman: 'V7', beats: 4 },
      ],
    }),
    withBassLine({
      id: 'neo-soul-minor-turnaround',
      name: 'Neo-Soul Minor Turnaround',
      vibe: 'Jazz & Soul',
      description:
        'Velvety minor-9th voicings flowing through VII7 into the relative major.',
      chords: [
        { chord: i9, roman: 'i9', beats: 4 },
        { chord: iv9, roman: 'iv9', beats: 4 },
        { chord: `${VII}7`, roman: 'VII7', beats: 4 },
        { chord: `${III}maj7`, roman: 'IIImaj7', beats: 4 },
      ],
    }),
  ];
}

/**
 * Analyze voice leading between two guitar voicings on a given tuning and capo.
 */
export function analyzeVoiceLeading(
  fromVoicing: Voicing,
  toVoicing: Voicing,
  tuning: GuitarTuning = TUNING_PRESETS['e-standard'],
  capo = 0,
): VoiceLeadingAnalysis {
  const fromPcs = new Set<number>();
  const toPcs = new Set<number>();
  const anchorStrings: number[] = [];

  let fromLowestMidi: number | null = null;
  let toLowestMidi: number | null = null;

  for (let i = 0; i < 6; i++) {
    const stringNum = 6 - i;
    const f1 = fromVoicing.frets[i] ?? -1;
    const f2 = toVoicing.frets[i] ?? -1;

    if (f1 >= 0) {
      const m1 = getConcertMidi(tuning.strings, capo, stringNum, f1);
      fromPcs.add(mod12(m1));
      if (fromLowestMidi === null || m1 < fromLowestMidi) {
        fromLowestMidi = m1;
      }
    }

    if (f2 >= 0) {
      const m2 = getConcertMidi(tuning.strings, capo, stringNum, f2);
      toPcs.add(mod12(m2));
      if (toLowestMidi === null || m2 < toLowestMidi) {
        toLowestMidi = m2;
      }
    }

    if (f1 >= 0 && f1 === f2) {
      anchorStrings.push(stringNum);
    }
  }

  // Sort anchor strings from low (6) to high (1) for readability
  anchorStrings.sort((a, b) => b - a);

  const preferFlats =
    tuning.id.includes('eb') ||
    tuning.id.includes('db') ||
    fromVoicing.chord.includes('b') ||
    toVoicing.chord.includes('b');

  const commonPitchClasses = Array.from(fromPcs)
    .filter((pc) => toPcs.has(pc))
    .sort((a, b) => a - b)
    .map((pc) => spellPitchClass(pc, preferFlats));

  const bassDeltaSemitones =
    fromLowestMidi !== null && toLowestMidi !== null
      ? toLowestMidi - fromLowestMidi
      : null;

  const bassMotionLabel = formatBassMotionFromMidiDelta(bassDeltaSemitones);

  let smoothness: 'silky' | 'smooth' | 'bold';
  if (
    anchorStrings.length >= 2 ||
    (commonPitchClasses.length >= 2 &&
      bassDeltaSemitones !== null &&
      Math.abs(bassDeltaSemitones) <= 2)
  ) {
    smoothness = 'silky';
  } else if (
    anchorStrings.length >= 1 ||
    commonPitchClasses.length >= 1 ||
    (bassDeltaSemitones !== null && Math.abs(bassDeltaSemitones) <= 2)
  ) {
    smoothness = 'smooth';
  } else {
    smoothness = 'bold';
  }

  return {
    commonPitchClasses,
    anchorStrings,
    bassDeltaSemitones,
    bassMotionLabel,
    smoothness,
  };
}

function voicingToNotes(voicing: Voicing): Note[] {
  const notes: Note[] = [];
  for (let i = 0; i < 6; i++) {
    const fret = voicing.frets[i];
    if (fret !== undefined && fret >= 0) {
      const stringNum = 6 - i;
      const finger = voicing.fingers?.[i];
      notes.push({
        string: stringNum,
        fret,
        ...(finger && finger > 0 ? { finger } : {}),
      });
    }
  }
  return notes;
}

/**
 * Convert a progression scratchpad into a clean, playable 4/4 `SongAST`
 * with strummed beats using the selected voicings' frets, ready to save via `POST /api/songs`
 * and compile with `compileSongToAlphaTex`.
 */
export function buildProgressionSongAST(
  title: string,
  keyRoot: string,
  mode: KeyMode,
  tempo: number,
  tuning: GuitarTuning,
  capo: number,
  items: ProgressionBuilderItem[],
): SongAST {
  const canonicalRoot = normalizeRootForMode(keyRoot, mode);
  const keySignature = mode === 'minor' ? `${canonicalRoot}m` : canonicalRoot;
  const safeTempo = Number.isFinite(tempo) && tempo >= 40 && tempo <= 240 ? Math.round(tempo) : 96;
  const safeCapo = Number.isFinite(capo) && capo >= 0 && capo <= 12 ? Math.round(capo) : 0;
  const safeTitle = title.trim() || `${keySignature} Progression`;
  const slug = safeTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  const voicingOverrides: Record<string, Voicing> = {};
  const measures: Measure[] = [];

  // Flatten items into quarter-note beats, grouping every 4 beats into a 4/4 measure
  const quarterSlots: Array<{ chord: string; voicing: Voicing; isNewChord: boolean }> = [];

  for (const item of items) {
    const chord = item.chord.trim();
    if (!chord) continue;
    const beatsCount = Math.max(1, Math.round(item.beats ?? 4));
    const voicing = item.voicing ?? getVoicingsOrFallback(chord, tuning)[0];

    if (!voicingOverrides[chord]) {
      voicingOverrides[chord] = { ...voicing, tuningId: tuning.id };
    }

    for (let b = 0; b < beatsCount; b++) {
      quarterSlots.push({
        chord,
        voicing,
        isNewChord: b === 0,
      });
    }
  }

  // Pad to a multiple of 4 beats if needed
  if (quarterSlots.length === 0) {
    const defaultChord = mode === 'minor' ? `${canonicalRoot}m` : canonicalRoot;
    const defaultVoicing = getVoicingsOrFallback(defaultChord, tuning)[0];
    voicingOverrides[defaultChord] = { ...defaultVoicing, tuningId: tuning.id };
    for (let b = 0; b < 4; b++) {
      quarterSlots.push({
        chord: defaultChord,
        voicing: defaultVoicing,
        isNewChord: b === 0,
      });
    }
  } else {
    const remainder = quarterSlots.length % 4;
    if (remainder !== 0) {
      const last = quarterSlots[quarterSlots.length - 1];
      for (let pad = 0; pad < 4 - remainder; pad++) {
        quarterSlots.push({
          chord: last.chord,
          voicing: last.voicing,
          isNewChord: false,
        });
      }
    }
  }

  const measureCount = quarterSlots.length / 4;
  for (let mIdx = 0; mIdx < measureCount; mIdx++) {
    const slice = quarterSlots.slice(mIdx * 4, mIdx * 4 + 4);
    const beats: Beat[] = slice.map((slot, bIdx) => {
      const notes = voicingToNotes(slot.voicing);
      // Record per-beat override if the user chose a different voicing for a repeated chord
      const defaultForChord = voicingOverrides[slot.chord];
      if (
        defaultForChord &&
        defaultForChord.frets.join(',') !== slot.voicing.frets.join(',')
      ) {
        voicingOverrides[`${mIdx}:${bIdx}`] = { ...slot.voicing, tuningId: tuning.id };
      }
      return {
        duration: 4,
        chord: bIdx === 0 || slot.isNewChord ? slot.chord : undefined,
        strum: bIdx % 2 === 0 ? 'D' : 'U',
        notes,
      };
    });

    measures.push({
      index: mIdx,
      chord: slice[0].chord,
      strumPattern: 'D U D U',
      beats,
    });
  }

  const now = new Date().toISOString();
  return {
    id: `prog-${slug || 'sketch'}-${Date.now().toString(36)}`,
    title: safeTitle,
    artist: 'Harmony Explorer',
    tempo: safeTempo,
    timeSignature: { numerator: 4, denominator: 4 },
    keySignature,
    tuning,
    capo: safeCapo,
    syncPoints: [],
    voicingOverrides,
    sections: [
      {
        id: 'progression',
        name: 'Progression',
        measures,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Convenience aggregator returning the complete Key-Aware Harmony Explorer snapshot
 * for a given key, mode, and guitar tuning.
 */
export function getKeyHarmonyExplorer(
  keyRoot: string,
  mode: KeyMode,
  tuning: GuitarTuning = TUNING_PRESETS['e-standard'],
): KeyHarmonyExplorer {
  const canonicalRoot = normalizeRootForMode(keyRoot, mode);
  const keyLabel = mode === 'minor' ? `${canonicalRoot} Minor` : `${canonicalRoot} Major`;
  return {
    keyRoot: canonicalRoot,
    mode,
    keyLabel,
    scaleNotes: getScaleNotes(canonicalRoot, mode),
    diatonic: getDiatonicPalette(canonicalRoot, mode, tuning),
    inversions: getInversionChords(canonicalRoot, mode, tuning),
    colorChords: getColorChords(canonicalRoot, mode, tuning),
    curatedProgressions: getCuratedProgressions(canonicalRoot, mode, tuning),
  };
}
