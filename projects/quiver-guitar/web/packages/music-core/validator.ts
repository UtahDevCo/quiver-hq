import type { Beat, Measure, Note, SongAST, TimeSignature } from './types.ts';

export type ValidationIssueCode =
  | 'RHYTHM_MISMATCH'
  | 'DUPLICATE_STRING'
  | 'NEGATIVE_FRET'
  | 'WIDE_STRETCH';

export interface ValidationIssue {
  measureIndex: number;
  beatIndex?: number;
  severity: 'error' | 'warning';
  code: ValidationIssueCode;
  message: string;
}

const RHYTHM_EPSILON = 0.001;

/** Standard guitar tuning MIDI pitches indexed by 1-based guitar string number (1 = high E4, 6 = low E2). */
const STANDARD_STRING_MIDI: Record<number, number> = {
  1: 64,
  2: 59,
  3: 55,
  4: 50,
  5: 45,
  6: 40,
};

function estimateNoteMidi(note: Note): number {
  const base = STANDARD_STRING_MIDI[note.string] ?? 50;
  return base + Math.max(0, note.fret);
}

/**
 * Computes the rhythmic duration of a single beat in whole-note units.
 * Dotted notes are 1.5x their base duration, and triplets two thirds of it.
 */
export function getBeatWholeNoteDuration(beat: Beat): number {
  if (!beat.duration || beat.duration <= 0) {
    return 0;
  }
  const base = 1 / beat.duration;
  return base * (beat.dotted ? 1.5 : 1) * (beat.triplet ? 2 / 3 : 1);
}

/**
 * Validates a single measure for rhythmic accuracy and guitar playability:
 * - Rhythm sum (including dotted = 1.5x) matches timeSig.numerator / timeSig.denominator within 0.001
 * - No simultaneous notes on the same string (DUPLICATE_STRING)
 * - No negative fret numbers (NEGATIVE_FRET)
 * - Fretted hand span <= maxHandSpan (default 4, ignoring open strings fret === 0)
 */
export function validateMeasure(
  measure: Measure,
  timeSig: TimeSignature,
  maxHandSpan = 4,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  const expectedLength = timeSig.denominator > 0 ? timeSig.numerator / timeSig.denominator : 1;
  const actualLength = measure.beats.reduce(
    (sum, beat) => sum + getBeatWholeNoteDuration(beat),
    0,
  );

  if (Math.abs(actualLength - expectedLength) > RHYTHM_EPSILON) {
    issues.push({
      measureIndex: measure.index,
      severity: 'error',
      code: 'RHYTHM_MISMATCH',
      message: `Bar ${measure.index + 1} duration ${actualLength.toFixed(4)} does not match ${timeSig.numerator}/${timeSig.denominator} (${expectedLength.toFixed(4)}).`,
    });
  }

  measure.beats.forEach((beat, beatIndex) => {
    const seenStrings = new Set<number>();
    const reportedDuplicates = new Set<number>();
    const frettedFrets: number[] = [];

    for (const note of beat.notes) {
      if (note.fret < 0) {
        issues.push({
          measureIndex: measure.index,
          beatIndex,
          severity: 'error',
          code: 'NEGATIVE_FRET',
          message: `Bar ${measure.index + 1}, beat ${beatIndex + 1}: negative fret ${note.fret} on string ${note.string}.`,
        });
      }

      if (seenStrings.has(note.string)) {
        if (!reportedDuplicates.has(note.string)) {
          reportedDuplicates.add(note.string);
          issues.push({
            measureIndex: measure.index,
            beatIndex,
            severity: 'error',
            code: 'DUPLICATE_STRING',
            message: `Bar ${measure.index + 1}, beat ${beatIndex + 1}: multiple simultaneous notes on string ${note.string}.`,
          });
        }
      } else {
        seenStrings.add(note.string);
      }

      if (note.fret > 0) {
        frettedFrets.push(note.fret);
      }
    }

    if (frettedFrets.length >= 2) {
      const minFret = Math.min(...frettedFrets);
      const maxFret = Math.max(...frettedFrets);
      const span = maxFret - minFret;
      if (span > maxHandSpan) {
        issues.push({
          measureIndex: measure.index,
          beatIndex,
          severity: 'warning',
          code: 'WIDE_STRETCH',
          message: `Bar ${measure.index + 1}, beat ${beatIndex + 1}: ${span}-fret stretch (frets ${minFret}-${maxFret}) exceeds max hand span of ${maxHandSpan}.`,
        });
      }
    }
  });

  return issues;
}

/**
 * Validates all measures in a song whose measure.index falls within [barStart, barEnd] inclusive.
 */
export function validateSongRange(
  song: SongAST,
  barStart: number,
  barEnd: number,
  maxHandSpan = 4,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const section of song.sections) {
    for (const measure of section.measures) {
      if (measure.index >= barStart && measure.index <= barEnd) {
        issues.push(...validateMeasure(measure, song.timeSignature, maxHandSpan));
      }
    }
  }
  return issues;
}

/**
 * Purely simplifies wide fretted hand stretches in a measure so every beat stays within `maxSpan`,
 * while preserving the highest melody note intact.
 */
export function simplifyMeasureStretches(measure: Measure, maxSpan = 4): Measure {
  const safeMaxSpan = Math.max(1, Math.floor(maxSpan));

  const simplifiedBeats: Beat[] = measure.beats.map((beat) => {
    const clonedNotes: Note[] = beat.notes.map((n) => ({ ...n }));
    const frettedIndices: number[] = [];

    for (let i = 0; i < clonedNotes.length; i++) {
      if (clonedNotes[i].fret > 0) {
        frettedIndices.push(i);
      }
    }

    if (frettedIndices.length < 2) {
      return { ...beat, notes: clonedNotes };
    }

    const frettedFrets = frettedIndices.map((i) => clonedNotes[i].fret);
    const minFret = Math.min(...frettedFrets);
    const maxFret = Math.max(...frettedFrets);
    if (maxFret - minFret <= safeMaxSpan) {
      return { ...beat, notes: clonedNotes };
    }

    // Identify the highest melody note (highest estimated pitch, tie-breaking to highest physical string)
    let topMelodyIdx = 0;
    for (let i = 1; i < clonedNotes.length; i++) {
      const currMidi = estimateNoteMidi(clonedNotes[i]);
      const bestMidi = estimateNoteMidi(clonedNotes[topMelodyIdx]);
      if (
        currMidi > bestMidi ||
        (currMidi === bestMidi && clonedNotes[i].string < clonedNotes[topMelodyIdx].string)
      ) {
        topMelodyIdx = i;
      }
    }

    // Determine anchor fretted note (prefer the top melody note if fretted, else highest-pitched fretted note)
    let anchorIdx = topMelodyIdx;
    if (clonedNotes[anchorIdx].fret <= 0) {
      anchorIdx = frettedIndices[0];
      for (const idx of frettedIndices) {
        const currMidi = estimateNoteMidi(clonedNotes[idx]);
        const bestMidi = estimateNoteMidi(clonedNotes[anchorIdx]);
        if (
          currMidi > bestMidi ||
          (currMidi === bestMidi && clonedNotes[idx].string < clonedNotes[anchorIdx].string)
        ) {
          anchorIdx = idx;
        }
      }
    }

    const anchorFret = clonedNotes[anchorIdx].fret;

    // Choose a comfortable fret window of width `safeMaxSpan` containing `anchorFret`
    let windowLow: number;
    let windowHigh: number;
    if (minFret < anchorFret && maxFret <= anchorFret) {
      windowLow = Math.max(1, anchorFret - safeMaxSpan);
      windowHigh = windowLow + safeMaxSpan;
    } else if (maxFret > anchorFret && minFret >= anchorFret) {
      windowLow = anchorFret;
      windowHigh = anchorFret + safeMaxSpan;
    } else {
      windowLow = Math.max(1, anchorFret - Math.floor(safeMaxSpan / 2));
      windowHigh = windowLow + safeMaxSpan;
      if (anchorFret > windowHigh) {
        windowHigh = anchorFret;
        windowLow = Math.max(1, windowHigh - safeMaxSpan);
      }
    }

    const occupiedStrings = new Set<number>(clonedNotes.map((n) => n.string));

    for (let i = 0; i < clonedNotes.length; i++) {
      if (i === topMelodyIdx || i === anchorIdx) continue;
      const note = clonedNotes[i];
      if (note.fret <= 0) continue; // open or muted notes don't contribute to stretch

      if (note.fret >= windowLow && note.fret <= windowHigh) {
        continue;
      }

      // First try to re-voice the exact same pitch on an unoccupied string within [windowLow, windowHigh] or open (0)
      const targetMidi = estimateNoteMidi(note);
      let revoiced = false;
      for (let candidateString = 1; candidateString <= 6; candidateString++) {
        if (occupiedStrings.has(candidateString)) continue;
        const candidateFret = targetMidi - (STANDARD_STRING_MIDI[candidateString] ?? 50);
        if (
          candidateFret === 0 ||
          (candidateFret >= windowLow && candidateFret <= windowHigh)
        ) {
          occupiedStrings.delete(note.string);
          occupiedStrings.add(candidateString);
          clonedNotes[i] = { ...note, string: candidateString, fret: candidateFret };
          revoiced = true;
          break;
        }
      }

      if (!revoiced) {
        // Clamp fret into the comfortable hand span window while keeping string intact
        const clampedFret = Math.min(windowHigh, Math.max(windowLow, note.fret));
        clonedNotes[i] = { ...note, fret: clampedFret };
      }
    }

    return {
      ...beat,
      notes: clonedNotes,
    };
  });

  return {
    ...measure,
    lyrics: measure.lyrics ? measure.lyrics.map((l) => ({ ...l })) : undefined,
    beats: simplifiedBeats,
  };
}
