import type { Beat, GuitarTuning, SongAST, Voicing } from './types.ts';
import { getConcertMidi, mod12, TUNING_PRESETS } from './tuning.ts';
import { getVoicingsForChord, parseChordFormula } from './voicings.ts';

export interface MeasureMastery {
  songId: string;
  measureIndex: number;
  easeFactor: number;
  intervalDays: number;
  repetitions: number;
  accuracyEma: number;
  maxCleanBpm: number;
  lastPracticedAt: string;
  nextReviewAt: string;
}

export interface BarTakeResult {
  measureIndex: number;
  accuracy: number;
  timingDriftMs: number;
  pitchAccuracy: number;
}

export interface PracticeSession {
  id: string;
  songId: string;
  mode: 'wait' | 'listen' | 'micro-gym' | 'ladder';
  barStart: number;
  barEnd: number;
  tempoPct: number;
  accuracy: number;
  timingDriftMs: number;
  switchesPerMin?: number;
  createdAt: string;
}

export interface PracticeQueueItem {
  songId: string;
  songTitle: string;
  artist: string;
  barStart: number;
  barEnd: number;
  reason: string;
  suggestedMinutes: number;
  suggestedTempoPct: number;
  priority: number;
  accuracyEma: number;
  dueNow: boolean;
}

export interface PracticeQueueResponse {
  totalMinutes: number;
  items: PracticeQueueItem[];
}

export interface ChordTransitionDrill {
  id: string;
  fromChord: string;
  toChord: string;
  occurrences: number;
  difficultyScore: number;
  exampleMeasureIndex: number;
  reason: string;
}

export interface ChromaMatchResult {
  cosineSimilarity: number;
  matched: boolean;
  matchedPitchClasses: number[];
  missingPitchClasses: number[];
}

export interface AccuracyLadderDecision {
  shouldAdvance: boolean;
  nextSpeedPct: number;
  nextCleanStreak: number;
  statusMessage: string;
}

export interface AccuracyLadderParams {
  currentSpeedPct: number;
  stepPct: number;
  targetPct: number;
  cleanStreak: number;
  requiredCleanTakes: number;
  takeAccuracy: number;
  minAccuracy?: number;
}

function l2Normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm <= 0) {
    return vec.map(() => 0);
  }
  return vec.map((v) => v / norm);
}

function getUniformTuningDeltaFromEStandard(tuningStrings: number[]): number {
  const eStd = TUNING_PRESETS['e-standard'].strings;
  if (tuningStrings.length !== 6) return 0;
  const delta = tuningStrings[0] - eStd[0];
  const isUniform = tuningStrings.every((s, i) => s - eStd[i] === delta);
  return isUniform ? delta : 0;
}

/**
 * Build a 12-bin L2-normalized target chromagram (pitch classes C=0 .. B=11)
 * for a single beat using its sounded notes, falling back to its chord formula
 * if the beat carries a chord symbol without explicit notes.
 */
export function buildExpectedChromaForBeat(
  beat: Beat,
  tuningStrings: number[],
  capo = 0,
): number[] {
  const chroma = new Array<number>(12).fill(0);

  const soundedNotes = (beat.notes ?? []).filter(
    (n) => !n.dead && n.fret >= 0 && n.string >= 1 && n.string <= tuningStrings.length,
  );

  if (soundedNotes.length > 0) {
    for (const note of soundedNotes) {
      const midi = getConcertMidi(tuningStrings, capo, note.string, note.fret);
      const pc = mod12(midi);
      chroma[pc] += 1;
    }
    return l2Normalize(chroma);
  }

  const chordSymbol = beat.chord?.trim();
  if (chordSymbol && chordSymbol !== 'N.C.' && chordSymbol !== 'NC') {
    try {
      const formula = parseChordFormula(chordSymbol);
      const tuningDelta = getUniformTuningDeltaFromEStandard(tuningStrings);
      const pitchShift = tuningDelta + capo;

      const pcs = new Set<number>();
      for (const iv of formula.intervals) {
        pcs.add(mod12(formula.rootPc + iv + pitchShift));
      }
      pcs.add(mod12(formula.bassPc + pitchShift));

      for (const pc of pcs) {
        chroma[pc] += 1;
      }
      return l2Normalize(chroma);
    } catch {
      return chroma;
    }
  }

  return chroma;
}

/**
 * Compare a live 12-bin audio chromagram against an expected beat chromagram
 * using cosine similarity and report matched vs. missing pitch classes.
 */
export function scoreLiveChromaAgainstBeat(
  liveChroma: number[],
  expectedChroma: number[],
  threshold = 0.62,
): ChromaMatchResult {
  const live = new Array<number>(12).fill(0);
  const expected = new Array<number>(12).fill(0);

  for (let i = 0; i < 12; i++) {
    live[i] = Math.max(0, liveChroma[i] ?? 0);
    expected[i] = Math.max(0, expectedChroma[i] ?? 0);
  }

  let dot = 0;
  let normLiveSq = 0;
  let normExpSq = 0;

  for (let i = 0; i < 12; i++) {
    dot += live[i] * expected[i];
    normLiveSq += live[i] * live[i];
    normExpSq += expected[i] * expected[i];
  }

  const normLive = Math.sqrt(normLiveSq);
  const normExp = Math.sqrt(normExpSq);
  const cosineSimilarity =
    normLive > 0 && normExp > 0
      ? Math.max(0, Math.min(1, dot / (normLive * normExp)))
      : 0;

  const liveNorm = normLive > 0 ? live.map((v) => v / normLive) : live;
  const matchedPitchClasses: number[] = [];
  const missingPitchClasses: number[] = [];

  for (let pc = 0; pc < 12; pc++) {
    if (expected[pc] > 0.05) {
      if (liveNorm[pc] >= 0.15) {
        matchedPitchClasses.push(pc);
      } else {
        missingPitchClasses.push(pc);
      }
    }
  }

  return {
    cosineSimilarity: Math.round(cosineSimilarity * 10000) / 10000,
    matched: cosineSimilarity >= threshold,
    matchedPitchClasses,
    missingPitchClasses,
  };
}

function isBarreVoicing(voicing: Voicing | undefined): boolean {
  if (!voicing) return false;
  if (voicing.barre !== undefined) return true;
  const nonZero = voicing.frets.filter((f) => f > 0);
  const openCount = voicing.frets.filter((f) => f === 0).length;
  if (openCount === 0 && nonZero.length >= 4) {
    const minFret = Math.min(...nonZero);
    const atMin = nonZero.filter((f) => f === minFret).length;
    return atMin >= 2;
  }
  return false;
}

function getVoicingPosition(voicing: Voicing | undefined): number {
  if (!voicing) return 0;
  const nonZero = voicing.frets.filter((f) => f > 0);
  if (nonZero.length === 0) return 0;
  return nonZero.reduce((sum, f) => sum + f, 0) / nonZero.length;
}

function getChordPitchClassSet(chord: string): Set<number> {
  try {
    const formula = parseChordFormula(chord);
    const pcs = new Set<number>(formula.intervals.map((iv) => mod12(formula.rootPc + iv)));
    pcs.add(formula.bassPc);
    return pcs;
  } catch {
    return new Set<number>();
  }
}

function countSharedFingerAnchors(a: Voicing | undefined, b: Voicing | undefined): number {
  if (!a || !b) return 0;
  let shared = 0;
  for (let i = 0; i < Math.min(a.frets.length, b.frets.length); i++) {
    if (a.frets[i] > 0 && a.frets[i] === b.frets[i]) {
      shared++;
    }
  }
  return shared;
}

function resolvePrimaryVoicing(
  song: SongAST,
  chord: string,
  tuning: GuitarTuning,
): Voicing | undefined {
  if (song.voicingOverrides?.[chord]) {
    return song.voicingOverrides[chord];
  }
  const voicings = getVoicingsForChord(chord, tuning);
  return voicings[0];
}

/**
 * Walk all sections/measures/beats in a song to extract consecutive distinct chord transitions,
 * count occurrences, score ergonomic/harmonic difficulty, and return drills sorted hardest-first.
 */
export function extractChordTransitions(
  song: SongAST,
  tuning?: GuitarTuning,
): ChordTransitionDrill[] {
  const activeTuning = tuning ?? song.tuning ?? TUNING_PRESETS['e-standard'];

  const events: Array<{ chord: string; measureIndex: number }> = [];
  for (const section of song.sections) {
    for (const measure of section.measures) {
      let foundBeatChord = false;
      for (const beat of measure.beats) {
        const ch = beat.chord?.trim();
        if (ch && ch !== 'N.C.' && ch !== 'NC') {
          foundBeatChord = true;
          events.push({ chord: ch, measureIndex: measure.index });
        }
      }
      if (!foundBeatChord) {
        const ch = measure.chord?.trim();
        if (ch && ch !== 'N.C.' && ch !== 'NC') {
          events.push({ chord: ch, measureIndex: measure.index });
        }
      }
    }
  }

  const pairMap = new Map<
    string,
    { fromChord: string; toChord: string; occurrences: number; exampleMeasureIndex: number }
  >();

  for (let i = 1; i < events.length; i++) {
    const prev = events[i - 1];
    const curr = events[i];
    if (prev.chord === curr.chord) continue;

    const key = `${prev.chord}->${curr.chord}`;
    const existing = pairMap.get(key);
    if (existing) {
      existing.occurrences += 1;
    } else {
      pairMap.set(key, {
        fromChord: prev.chord,
        toChord: curr.chord,
        occurrences: 1,
        exampleMeasureIndex: prev.measureIndex,
      });
    }
  }

  const voicingCache = new Map<string, Voicing | undefined>();
  const getVoicing = (chord: string): Voicing | undefined => {
    if (!voicingCache.has(chord)) {
      voicingCache.set(chord, resolvePrimaryVoicing(song, chord, activeTuning));
    }
    return voicingCache.get(chord);
  };

  const drills: ChordTransitionDrill[] = [];

  for (const entry of pairMap.values()) {
    const fromVoicing = getVoicing(entry.fromChord);
    const toVoicing = getVoicing(entry.toChord);

    const fromBarre = isBarreVoicing(fromVoicing);
    const toBarre = isBarreVoicing(toVoicing);
    const fromPos = getVoicingPosition(fromVoicing);
    const toPos = getVoicingPosition(toVoicing);
    const posJump = Math.abs(toPos - fromPos);

    const fromPcs = getChordPitchClassSet(entry.fromChord);
    const toPcs = getChordPitchClassSet(entry.toChord);
    let sharedPcs = 0;
    for (const pc of fromPcs) {
      if (toPcs.has(pc)) sharedPcs++;
    }
    const unionPcs = new Set([...fromPcs, ...toPcs]).size;
    const harmonicDistance = unionPcs > 0 ? 1 - sharedPcs / unionPcs : 1;

    const sharedAnchors = countSharedFingerAnchors(fromVoicing, toVoicing);
    const hasSlash = entry.fromChord.includes('/') || entry.toChord.includes('/');

    // Difficulty score out of 100
    let score = 12; // baseline
    if (fromBarre && toBarre) {
      score += 36;
    } else if (toBarre) {
      score += 26;
    } else if (fromBarre) {
      score += 18;
    }

    score += Math.min(24, posJump * 6);
    score += harmonicDistance * 16;
    score += Math.max(0, 8 - sharedAnchors * 4);
    if (hasSlash) {
      score += 6;
    }

    const difficultyScore = Math.max(1, Math.min(100, Math.round(score * 10) / 10));

    const reasons: string[] = [];
    if (fromBarre && toBarre) {
      reasons.push('barre-to-barre shift');
    } else if (toBarre) {
      reasons.push(`entry into barre shape (${entry.toChord})`);
    } else if (fromBarre) {
      reasons.push(`release from barre shape (${entry.fromChord})`);
    }
    if (posJump >= 1.5) {
      reasons.push(`${posJump.toFixed(1)}-fret neck shift`);
    }
    if (sharedPcs <= 1) {
      reasons.push('few shared chord tones');
    }
    if (hasSlash) {
      reasons.push('slash-bass voice leading');
    }
    if (reasons.length === 0) {
      reasons.push('open-position chord switch');
    }

    drills.push({
      id: `${entry.fromChord}->${entry.toChord}`,
      fromChord: entry.fromChord,
      toChord: entry.toChord,
      occurrences: entry.occurrences,
      difficultyScore,
      exampleMeasureIndex: entry.exampleMeasureIndex,
      reason: `${reasons.join(', ')} (${entry.occurrences}x in song)`,
    });
  }

  return drills.sort((a, b) => {
    if (b.difficultyScore !== a.difficultyScore) return b.difficultyScore - a.difficultyScore;
    if (b.occurrences !== a.occurrences) return b.occurrences - a.occurrences;
    return a.id.localeCompare(b.id);
  });
}

function accuracyToQuality(accuracy: number): number {
  if (accuracy >= 0.95) return 5;
  if (accuracy >= 0.9) return 4;
  if (accuracy >= 0.8) return 3;
  if (accuracy >= 0.65) return 2;
  if (accuracy >= 0.45) return 1;
  return 0;
}

/**
 * Compute the next SM-2 spaced-repetition state for a single song measure
 * after a practice take with `accuracy` (0..1) at `effectiveBpm`.
 */
export function computeNextSM2State(
  prev: MeasureMastery | null,
  songId: string,
  measureIndex: number,
  accuracy: number,
  effectiveBpm: number,
  nowIso?: string,
): MeasureMastery {
  const clampedAcc = Math.max(0, Math.min(1, accuracy));
  const quality = accuracyToQuality(clampedAcc);
  const now = nowIso ? new Date(nowIso) : new Date();
  const lastPracticedAt = now.toISOString();

  const prevEase = prev?.easeFactor ?? 2.5;
  const prevInterval = prev?.intervalDays ?? 0;
  const prevReps = prev?.repetitions ?? 0;
  const prevMaxCleanBpm = prev?.maxCleanBpm ?? 0;

  const rawEase = prevEase + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02));
  const easeFactor = Math.max(1.3, Math.round(rawEase * 100) / 100);

  let repetitions: number;
  let intervalDays: number;

  if (quality < 3) {
    repetitions = 0;
    intervalDays = 1;
  } else {
    repetitions = prevReps + 1;
    if (repetitions === 1) {
      intervalDays = 1;
    } else if (repetitions === 2) {
      intervalDays = 6;
    } else {
      intervalDays = Math.max(1, Math.round(prevInterval * easeFactor));
    }
  }

  const accuracyEma =
    prev === null
      ? Math.round(clampedAcc * 10000) / 10000
      : Math.round((0.35 * clampedAcc + 0.65 * prev.accuracyEma) * 10000) / 10000;

  const maxCleanBpm =
    clampedAcc >= 0.9
      ? Math.max(prevMaxCleanBpm, Math.round(effectiveBpm))
      : prevMaxCleanBpm;

  const nextReviewAt = new Date(now.getTime() + intervalDays * 86_400_000).toISOString();

  return {
    songId,
    measureIndex,
    easeFactor,
    intervalDays,
    repetitions,
    accuracyEma,
    maxCleanBpm,
    lastPracticedAt,
    nextReviewAt,
  };
}

/**
 * Evaluate whether the Tempo Ladder should advance after a completed loop take.
 * Only bumps tempo after `requiredCleanTakes` consecutive takes meet `minAccuracy` (default 0.90),
 * and resets the streak on any take below `minAccuracy`.
 */
export function evaluateAccuracyGatedLadder(
  params: AccuracyLadderParams,
): AccuracyLadderDecision {
  const {
    currentSpeedPct,
    stepPct,
    targetPct,
    cleanStreak,
    takeAccuracy,
  } = params;
  const minAccuracy = params.minAccuracy ?? 0.9;
  const requiredCleanTakes = Math.max(1, params.requiredCleanTakes);

  if (takeAccuracy >= minAccuracy) {
    const nextStreak = cleanStreak + 1;

    if (nextStreak >= requiredCleanTakes) {
      if (currentSpeedPct >= targetPct) {
        return {
          shouldAdvance: false,
          nextSpeedPct: targetPct,
          nextCleanStreak: nextStreak,
          statusMessage: `Target tempo (${targetPct}%) mastered with ${nextStreak} clean takes.`,
        };
      }

      const nextSpeedPct = Math.min(targetPct, currentSpeedPct + stepPct);
      return {
        shouldAdvance: true,
        nextSpeedPct,
        nextCleanStreak: 0,
        statusMessage: `${nextStreak}/${requiredCleanTakes} clean takes achieved. Advancing tempo to ${nextSpeedPct}%.`,
      };
    }

    const remaining = requiredCleanTakes - nextStreak;
    return {
      shouldAdvance: false,
      nextSpeedPct: currentSpeedPct,
      nextCleanStreak: nextStreak,
      statusMessage: `Clean take ${nextStreak}/${requiredCleanTakes} at ${currentSpeedPct}%. ${remaining} more clean take${remaining === 1 ? '' : 's'} to advance.`,
    };
  }

  return {
    shouldAdvance: false,
    nextSpeedPct: currentSpeedPct,
    nextCleanStreak: 0,
    statusMessage: `Accuracy ${Math.round(takeAccuracy * 100)}% below ${Math.round(minAccuracy * 100)}% gate. Clean streak reset at ${currentSpeedPct}%.`,
  };
}
