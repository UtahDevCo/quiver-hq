import type { Beat, Measure, Note, Section, SongAST } from './types.ts';
import { midiToNoteName } from './tuning.ts';

export interface OmrNoteCandidate {
  measureIndex: number;
  beatIndex: number;
  string: number;
  fret: number;
  staffMidi?: number;
  staffConfidence?: number;
  tabConfidence?: number;
}

export interface OmrMismatch {
  measureIndex: number;
  beatIndex: number;
  string: number;
  fret: number;
  expectedTabMidi: number;
  detectedStaffMidi: number;
  deltaSemitones: number;
  suggestedFret: number | null;
  message: string;
}

export interface OmrBarAudit {
  measureIndex: number;
  confidence: number;
  status: 'verified' | 'amber' | 'error';
  mismatches: OmrMismatch[];
}

export interface SongbookTOCEntry {
  title: string;
  artist: string;
  startPage: number;
  endPage: number;
  tuningId: string;
  capo: number;
  keySignature?: string;
  tempo?: number;
}

export interface Songbook {
  id: string;
  filename: string;
  title: string;
  pageCount: number;
  toc: SongbookTOCEntry[];
  createdAt: string;
}

export interface PdfStrip {
  id: string;
  songId: string;
  measureStart: number;
  measureEnd: number;
  pageNum: number;
  imageUrl: string;
  confidence: number;
  status: 'verified' | 'amber' | 'error';
  mismatches: OmrMismatch[];
  createdAt: string;
}

const MIN_FRET = 0;
const MAX_FRET = 22;
const GUITAR_WRITTEN_OCTAVE_OFFSET = 12;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function roundConfidence(value: number): number {
  return Math.round(clamp01(value) * 10000) / 10000;
}

function computeCandidateConfidence(candidate: OmrNoteCandidate): number {
  const hasStaff = typeof candidate.staffConfidence === 'number';
  const hasTab = typeof candidate.tabConfidence === 'number';

  if (hasStaff && hasTab) {
    return clamp01((clamp01(candidate.staffConfidence!) + clamp01(candidate.tabConfidence!)) / 2);
  }
  if (hasStaff) {
    return clamp01(candidate.staffConfidence!);
  }
  if (hasTab) {
    return clamp01(candidate.tabConfidence!);
  }
  return 1;
}

/**
 * Cross-validates OMR-detected guitar tab frets against corresponding staff MIDI pitches.
 *
 * Guitar notation writes both staff and tab relative to the capo, with the treble clef
 * sounding one octave lower than written (+12 semitones). Each note's expected tab MIDI
 * (`tuningStrings[6 - string] + fret`) is compared against `staffMidi`, accepting either
 * an exact sounding match (delta = 0) or a standard written-octave match (+12).
 *
 * Per-bar status:
 * - `'verified'`: confidence >= 0.85 and zero pitch mismatches
 * - `'amber'`: one or more mismatches (with confidence >= 0.5) or 0.5 <= confidence < 0.85
 * - `'error'`: confidence < 0.5
 */
export function crossValidateStaffAndTab(
  candidates: OmrNoteCandidate[],
  tuningStrings: number[],
  _capo = 0,
): OmrBarAudit[] {
  if (candidates.length === 0) {
    return [];
  }

  const byMeasure = new Map<number, OmrNoteCandidate[]>();
  for (const candidate of candidates) {
    const bucket = byMeasure.get(candidate.measureIndex);
    if (bucket) {
      bucket.push(candidate);
    } else {
      byMeasure.set(candidate.measureIndex, [candidate]);
    }
  }

  const sortedMeasureIndices = Array.from(byMeasure.keys()).sort((a, b) => a - b);
  const audits: OmrBarAudit[] = [];

  for (const measureIndex of sortedMeasureIndices) {
    const barCandidates = byMeasure.get(measureIndex)!;
    const mismatches: OmrMismatch[] = [];
    let confidenceSum = 0;

    for (const candidate of barCandidates) {
      confidenceSum += computeCandidateConfidence(candidate);

      if (candidate.staffMidi === undefined || candidate.fret < 0) {
        continue;
      }

      const stringIndex = 6 - candidate.string;
      if (stringIndex < 0 || stringIndex >= tuningStrings.length) {
        continue;
      }

      const openMidi = tuningStrings[stringIndex];
      const expectedTabMidi = openMidi + candidate.fret;
      const detectedStaffMidi = candidate.staffMidi;

      const directDelta = detectedStaffMidi - expectedTabMidi;
      const octaveDelta = detectedStaffMidi - GUITAR_WRITTEN_OCTAVE_OFFSET - expectedTabMidi;

      if (directDelta === 0 || octaveDelta === 0) {
        continue;
      }

      const deltaSemitones =
        Math.abs(octaveDelta) < Math.abs(directDelta) ? octaveDelta : directDelta;
      const rawSuggestedFret = candidate.fret + deltaSemitones;
      const suggestedFret =
        rawSuggestedFret >= MIN_FRET && rawSuggestedFret <= MAX_FRET ? rawSuggestedFret : null;

      const signedDelta = deltaSemitones > 0 ? `+${deltaSemitones}` : `${deltaSemitones}`;
      const suggestionSuffix =
        suggestedFret !== null ? ` — suggest fret ${suggestedFret}` : ' — out of fretboard range';
      const message =
        `Bar ${measureIndex + 1}, beat ${candidate.beatIndex + 1}, string ${candidate.string}: ` +
        `tab fret ${candidate.fret} (${midiToNoteName(expectedTabMidi)}) differs from staff ` +
        `${midiToNoteName(detectedStaffMidi)} by ${signedDelta} st${suggestionSuffix}`;

      mismatches.push({
        measureIndex: candidate.measureIndex,
        beatIndex: candidate.beatIndex,
        string: candidate.string,
        fret: candidate.fret,
        expectedTabMidi,
        detectedStaffMidi,
        deltaSemitones,
        suggestedFret,
        message,
      });
    }

    const confidence = roundConfidence(confidenceSum / barCandidates.length);
    let status: 'verified' | 'amber' | 'error';
    if (confidence < 0.5) {
      status = 'error';
    } else if (mismatches.length > 0 || confidence < 0.85) {
      status = 'amber';
    } else {
      status = 'verified';
    }

    audits.push({
      measureIndex,
      confidence,
      status,
      mismatches,
    });
  }

  return audits;
}

/**
 * Pure immutable transform that applies a 1-click OMR mismatch auto-fix by updating
 * the matching `(measureIndex, beatIndex, string)` note's fret to `mismatch.suggestedFret`.
 *
 * Returns the original `song` reference if `suggestedFret` is null/invalid or if no
 * matching note exists.
 */
export function applyOmrMismatchFix(song: SongAST, mismatch: OmrMismatch): SongAST {
  if (
    mismatch.suggestedFret === null ||
    mismatch.suggestedFret < MIN_FRET ||
    mismatch.suggestedFret > MAX_FRET
  ) {
    return song;
  }

  let changed = false;

  const sections: Section[] = song.sections.map((section) => {
    let sectionChanged = false;

    const measures: Measure[] = section.measures.map((measure) => {
      if (measure.index !== mismatch.measureIndex) {
        return measure;
      }
      if (mismatch.beatIndex < 0 || mismatch.beatIndex >= measure.beats.length) {
        return measure;
      }

      const targetBeat = measure.beats[mismatch.beatIndex];
      const noteIdx = targetBeat.notes.findIndex((n) => n.string === mismatch.string);
      if (noteIdx < 0) {
        return measure;
      }

      const targetNote = targetBeat.notes[noteIdx];
      if (targetNote.fret === mismatch.suggestedFret) {
        return measure;
      }

      const nextNotes: Note[] = targetBeat.notes.map((note, idx) =>
        idx === noteIdx ? { ...note, fret: mismatch.suggestedFret! } : note,
      );
      const nextBeat: Beat = {
        ...targetBeat,
        notes: nextNotes,
      };
      const nextBeats: Beat[] = measure.beats.map((beat, idx) =>
        idx === mismatch.beatIndex ? nextBeat : beat,
      );

      sectionChanged = true;
      changed = true;
      return {
        ...measure,
        beats: nextBeats,
      };
    });

    return sectionChanged ? { ...section, measures } : section;
  });

  if (!changed) {
    return song;
  }

  return {
    ...song,
    sections,
  };
}
