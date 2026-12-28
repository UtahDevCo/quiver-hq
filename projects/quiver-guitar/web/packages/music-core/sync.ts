import type { Measure, SongAST, SyncPoint } from './types.ts';
import { getConcertMidi, mod12 } from './tuning.ts';
import { getBeatWholeNoteDuration } from './validator.ts';
import { parseChordFormula } from './voicings.ts';

export interface MusicalPosition {
  barIndex: number;
  beatOffset: number;
  measureIndex: number;
  beatIndex: number;
}

export interface ClickEvent {
  timeMs: number;
  barIndex: number;
  beatIndex: number;
  isDownbeat: boolean;
}

function getAllMeasures(song: SongAST): Measure[] {
  const measures: Measure[] = [];
  for (const section of song.sections) {
    for (const measure of section.measures) {
      measures.push(measure);
    }
  }
  return measures;
}

function getBeatsPerBar(song: SongAST): number {
  const num = song.timeSignature?.numerator || 4;
  const den = song.timeSignature?.denominator || 4;
  // Express beatOffset in quarter-note beats relative to denominator
  return num * (4 / den);
}

function toTotalBeats(barIndex: number, beatOffset: number, beatsPerBar: number): number {
  return barIndex * beatsPerBar + beatOffset;
}

function sortedSyncPoints(song: SongAST, beatsPerBar: number): Array<{ beats: number; timeMs: number }> {
  return [...(song.syncPoints ?? [])]
    .map((sp) => ({
      beats: toTotalBeats(sp.barIndex, sp.beatOffset, beatsPerBar),
      timeMs: sp.timeMs,
    }))
    .sort((a, b) => a.beats - b.beats);
}

/**
 * Piece-wise linear interpolation of musical position `(barIndex, beatOffset)` to wall-clock `timeMs`
 * across `song.syncPoints`, falling back to `song.tempo` when no syncPoints exist.
 */
export function interpolateBeatTimeMs(
  song: SongAST,
  barIndex: number,
  beatOffset: number,
): number {
  const beatsPerBar = getBeatsPerBar(song);
  const targetBeats = toTotalBeats(barIndex, beatOffset, beatsPerBar);
  const msPerBeatDefault = 60000 / (song.tempo || 100);
  const points = sortedSyncPoints(song, beatsPerBar);

  if (points.length === 0) {
    return targetBeats * msPerBeatDefault;
  }

  if (points.length === 1) {
    return points[0].timeMs + (targetBeats - points[0].beats) * msPerBeatDefault;
  }

  // Before first sync point: extrapolate using first segment slope
  if (targetBeats <= points[0].beats) {
    const db = points[1].beats - points[0].beats;
    const slope = db > 0 ? (points[1].timeMs - points[0].timeMs) / db : msPerBeatDefault;
    return points[0].timeMs + (targetBeats - points[0].beats) * slope;
  }

  // Between two sync points
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (targetBeats >= a.beats && targetBeats <= b.beats) {
      const db = b.beats - a.beats;
      if (db <= 0) return a.timeMs;
      const t = (targetBeats - a.beats) / db;
      return a.timeMs + t * (b.timeMs - a.timeMs);
    }
  }

  // After last sync point: extrapolate using last segment slope
  const prev = points[points.length - 2];
  const last = points[points.length - 1];
  const db = last.beats - prev.beats;
  const slope = db > 0 ? (last.timeMs - prev.timeMs) / db : msPerBeatDefault;
  return last.timeMs + (targetBeats - last.beats) * slope;
}

/**
 * Inverse piece-wise linear interpolation: find the musical position `(barIndex, beatOffset, measureIndex, beatIndex)`
 * at `timeMs`.
 */
export function findMusicalPositionAtMs(song: SongAST, timeMs: number): MusicalPosition {
  const beatsPerBar = getBeatsPerBar(song);
  const msPerBeatDefault = 60000 / (song.tempo || 100);
  const points = sortedSyncPoints(song, beatsPerBar);

  let totalBeats: number;

  if (points.length === 0) {
    totalBeats = timeMs / msPerBeatDefault;
  } else if (points.length === 1) {
    totalBeats = points[0].beats + (timeMs - points[0].timeMs) / msPerBeatDefault;
  } else if (timeMs <= points[0].timeMs) {
    const dt = points[1].timeMs - points[0].timeMs;
    const db = points[1].beats - points[0].beats;
    const beatsPerMs = dt > 0 ? db / dt : 1 / msPerBeatDefault;
    totalBeats = points[0].beats + (timeMs - points[0].timeMs) * beatsPerMs;
  } else if (timeMs >= points[points.length - 1].timeMs) {
    const prev = points[points.length - 2];
    const last = points[points.length - 1];
    const dt = last.timeMs - prev.timeMs;
    const db = last.beats - prev.beats;
    const beatsPerMs = dt > 0 ? db / dt : 1 / msPerBeatDefault;
    totalBeats = last.beats + (timeMs - last.timeMs) * beatsPerMs;
  } else {
    totalBeats = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      if (timeMs >= a.timeMs && timeMs <= b.timeMs) {
        const dt = b.timeMs - a.timeMs;
        const frac = dt > 0 ? (timeMs - a.timeMs) / dt : 0;
        totalBeats = a.beats + frac * (b.beats - a.beats);
        break;
      }
    }
  }

  if (totalBeats < 0) totalBeats = 0;

  const barIndex = Math.floor(totalBeats / beatsPerBar);
  const beatOffset = totalBeats - barIndex * beatsPerBar;

  const measures = getAllMeasures(song);
  const measureIndex =
    measures.length > 0 ? Math.min(Math.max(barIndex, 0), measures.length - 1) : 0;

  let beatIndex = 0;
  const measure = measures[measureIndex];
  if (measure && measure.beats.length > 0) {
    let cursor = 0;
    for (let i = 0; i < measure.beats.length; i++) {
      const b = measure.beats[i];
      const durBeats = 4 * getBeatWholeNoteDuration(b);
      if (beatOffset >= cursor && beatOffset < cursor + durBeats) {
        beatIndex = i;
        break;
      }
      cursor += durBeats;
      beatIndex = i;
    }
  }

  return { barIndex, beatOffset, measureIndex, beatIndex };
}

/**
 * Generate exact rubato-synced metronome click timestamps that breathe with human performances.
 */
export function generateRubatoClickTrack(
  song: SongAST,
  startBar = 0,
  endBar?: number,
): ClickEvent[] {
  const measures = getAllMeasures(song);
  const lastBar = endBar ?? Math.max(0, measures.length - 1);
  const beatsPerBar = Math.max(1, Math.round(song.timeSignature?.numerator || 4));
  const beatStep = 4 / (song.timeSignature?.denominator || 4);

  const clicks: ClickEvent[] = [];
  for (let bar = Math.max(0, startBar); bar <= lastBar; bar++) {
    for (let beat = 0; beat < beatsPerBar; beat++) {
      const timeMs = interpolateBeatTimeMs(song, bar, beat * beatStep);
      clicks.push({
        timeMs,
        barIndex: bar,
        beatIndex: beat,
        isDownbeat: beat === 0,
      });
    }
  }
  return clicks;
}

function l2Normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm === 0) return vec.map(() => 0);
  return vec.map((x) => x / norm);
}

/**
 * Build a 12-bin L2-normalized concert chroma vector per measure from the song's notes and chords.
 */
export function buildSongChromaTemplate(song: SongAST): number[][] {
  const measures = getAllMeasures(song);
  const template: number[][] = [];

  for (const measure of measures) {
    const chroma = new Array<number>(12).fill(0);
    let noteCount = 0;

    for (const beat of measure.beats) {
      const weight = 4 * getBeatWholeNoteDuration(beat);
      for (const note of beat.notes) {
        if (note.fret >= 0 && note.string >= 1 && note.string <= 6) {
          const midi = getConcertMidi(song.tuning.strings, song.capo, note.string, note.fret);
          chroma[mod12(midi)] += weight;
          noteCount++;
        }
      }

      if (beat.chord) {
        try {
          const formula = parseChordFormula(beat.chord);
          for (const iv of formula.intervals) {
            chroma[mod12(formula.rootPc + iv + song.capo)] += 0.35 * weight;
          }
        } catch {
          // ignore unparseable chord label
        }
      }
    }

    if (noteCount === 0 && measure.chord) {
      try {
        const formula = parseChordFormula(measure.chord);
        for (const iv of formula.intervals) {
          chroma[mod12(formula.rootPc + iv + song.capo)] += 1.0;
        }
      } catch {
        // ignore
      }
    }

    template.push(l2Normalize(chroma));
  }

  return template;
}

function cosineDistance(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < 12; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 1;
  return 1 - dot / denom;
}

/**
 * Dynamic Time Warping alignment on 12-bin chroma vectors.
 * Returns monotonically increasing SyncPoint[] aligning `audioChromaFrames` to each measure of `song`.
 */
export function alignChromaDTW(
  audioChromaFrames: number[][],
  frameDurationMs: number,
  song: SongAST,
): SyncPoint[] {
  const template = buildSongChromaTemplate(song);
  const M = template.length;
  const N = audioChromaFrames.length;
  if (M === 0 || N === 0) return [];

  // Cost matrix C[m][n] and predecessor pointers
  const INF = Number.POSITIVE_INFINITY;
  const cost: number[][] = Array.from({ length: M }, () => new Array<number>(N).fill(INF));
  // 0 = (m, n-1) stay in measure, 1 = (m-1, n-1) diagonal advance, 2 = (m-1, n) vertical advance
  const back: Uint8Array[] = Array.from({ length: M }, () => new Uint8Array(N));

  cost[0][0] = cosineDistance(template[0], audioChromaFrames[0]);

  for (let n = 1; n < N; n++) {
    cost[0][n] = cost[0][n - 1] + cosineDistance(template[0], audioChromaFrames[n]);
    back[0][n] = 0;
  }

  for (let m = 1; m < M; m++) {
    cost[m][0] = cost[m - 1][0] + cosineDistance(template[m], audioChromaFrames[0]);
    back[m][0] = 2;
  }

  for (let m = 1; m < M; m++) {
    for (let n = 1; n < N; n++) {
      const dist = cosineDistance(template[m], audioChromaFrames[n]);
      const stay = cost[m][n - 1];
      const diag = cost[m - 1][n - 1];
      const vert = cost[m - 1][n];

      if (diag <= stay && diag <= vert) {
        cost[m][n] = dist + diag;
        back[m][n] = 1;
      } else if (stay <= vert) {
        cost[m][n] = dist + stay;
        back[m][n] = 0;
      } else {
        cost[m][n] = dist + vert;
        back[m][n] = 2;
      }
    }
  }

  // Backtrack from (M - 1, N - 1) to (0, 0) to record earliest frame assigned to each measure
  const firstFrameForMeasure = new Array<number>(M).fill(N - 1);
  let m = M - 1;
  let n = N - 1;
  while (true) {
    if (n < firstFrameForMeasure[m]) {
      firstFrameForMeasure[m] = n;
    }
    if (m === 0 && n === 0) break;
    const step = back[m][n];
    if (step === 1) {
      m--;
      n--;
    } else if (step === 0) {
      n--;
    } else {
      m--;
    }
  }

  // Convert to monotonically increasing SyncPoint[]
  const syncPoints: SyncPoint[] = [];
  let prevTimeMs = -1;
  for (let bar = 0; bar < M; bar++) {
    let timeMs = Math.round(firstFrameForMeasure[bar] * frameDurationMs);
    if (bar === 0) {
      timeMs = Math.max(0, timeMs);
    } else if (timeMs <= prevTimeMs) {
      timeMs = prevTimeMs + Math.max(1, Math.round(frameDurationMs));
    }
    prevTimeMs = timeMs;
    syncPoints.push({
      barIndex: bar,
      beatOffset: 0,
      timeMs,
    });
  }

  return syncPoints;
}
