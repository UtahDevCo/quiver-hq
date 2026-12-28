import type { Beat, Measure, Note, NoteTechnique, Section, SongAST } from './types.ts';

export type { NoteTechnique };

function cloneNote(note: Note): Note {
  return { ...note };
}

function cloneBeat(beat: Beat): Beat {
  return {
    ...beat,
    notes: beat.notes.map(cloneNote),
  };
}

function cloneMeasure(measure: Measure): Measure {
  return {
    ...measure,
    lyrics: measure.lyrics ? measure.lyrics.map((l) => ({ ...l })) : undefined,
    beats: measure.beats.map(cloneBeat),
  };
}

function updateBeatInSong(
  song: SongAST,
  measureIndex: number,
  beatIndex: number,
  updater: (beat: Beat) => Beat,
): SongAST {
  let changed = false;

  const sections: Section[] = song.sections.map((section) => {
    let sectionChanged = false;
    const measures: Measure[] = section.measures.map((measure) => {
      if (measure.index !== measureIndex) {
        return measure;
      }
      if (beatIndex < 0 || beatIndex >= measure.beats.length) {
        return measure;
      }
      const nextBeat = updater(cloneBeat(measure.beats[beatIndex]));
      sectionChanged = true;
      changed = true;
      const nextBeats = measure.beats.map((b, idx) => (idx === beatIndex ? nextBeat : b));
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

/**
 * Sets (adds or updates) a note on the given string and fret for a specific measure and beat.
 */
export function setNoteOnBeat(
  song: SongAST,
  measureIndex: number,
  beatIndex: number,
  stringNum: number,
  fret: number,
  finger?: number,
): SongAST {
  if (stringNum < 1 || stringNum > 6) {
    return song;
  }

  return updateBeatInSong(song, measureIndex, beatIndex, (beat) => {
    const existingIdx = beat.notes.findIndex((n) => n.string === stringNum);
    if (existingIdx >= 0) {
      const existing = beat.notes[existingIdx];
      const updated: Note = {
        ...existing,
        fret,
      };
      if (finger !== undefined) {
        updated.finger = finger;
      }
      beat.notes[existingIdx] = updated;
    } else {
      const created: Note = {
        string: stringNum,
        fret,
      };
      if (finger !== undefined) {
        created.finger = finger;
      }
      beat.notes.push(created);
      // Keep deterministic ordering from low string (6) to high string (1)
      beat.notes.sort((a, b) => b.string - a.string);
    }
    return beat;
  });
}

/**
 * Removes any note on the specified guitar string from the given measure and beat.
 */
export function removeNoteFromBeat(
  song: SongAST,
  measureIndex: number,
  beatIndex: number,
  stringNum: number,
): SongAST {
  return updateBeatInSong(song, measureIndex, beatIndex, (beat) => ({
    ...beat,
    notes: beat.notes.filter((n) => n.string !== stringNum),
  }));
}

/**
 * Sets the rhythmic duration (and optionally the dotted and triplet flags) for a beat.
 */
export function setBeatDuration(
  song: SongAST,
  measureIndex: number,
  beatIndex: number,
  duration: 1 | 2 | 4 | 8 | 16,
  dotted?: boolean,
  triplet?: boolean,
): SongAST {
  return updateBeatInSong(song, measureIndex, beatIndex, (beat) => {
    const next: Beat = {
      ...beat,
      duration,
    };
    if (dotted !== undefined) {
      if (dotted) {
        next.dotted = true;
      } else {
        delete next.dotted;
      }
    }
    if (triplet !== undefined) {
      if (triplet) {
        next.triplet = true;
      } else {
        delete next.triplet;
      }
    }
    return next;
  });
}

/**
 * Toggles a playing technique ('h' | 'p' | 's' | 'b') on the note at `stringNum` in the given beat.
 * If the note already has that technique, clears it; otherwise sets it.
 */
export function toggleBeatTechnique(
  song: SongAST,
  measureIndex: number,
  beatIndex: number,
  stringNum: number,
  technique: NoteTechnique,
): SongAST {
  return updateBeatInSong(song, measureIndex, beatIndex, (beat) => {
    const idx = beat.notes.findIndex((n) => n.string === stringNum);
    if (idx < 0) {
      return beat;
    }

    const note = { ...beat.notes[idx] };
    const isSame = note.technique === technique;

    // Clear legacy boolean technique flags so alphaTex emission stays single-source-of-truth
    delete note.hammerOn;
    delete note.pullOff;
    delete note.slide;

    if (isSame) {
      delete note.technique;
    } else {
      note.technique = technique;
    }

    beat.notes[idx] = note;
    return beat;
  });
}

/**
 * Sets or clears the lyric token attached to a beat.
 */
export function setBeatLyric(
  song: SongAST,
  measureIndex: number,
  beatIndex: number,
  lyric: string,
): SongAST {
  return updateBeatInSong(song, measureIndex, beatIndex, (beat) => {
    const next = { ...beat };
    if (lyric.trim() === '') {
      delete next.lyric;
    } else {
      next.lyric = lyric;
    }
    return next;
  });
}

/**
 * Sets or clears the chord symbol attached to a beat.
 */
export function setBeatChord(
  song: SongAST,
  measureIndex: number,
  beatIndex: number,
  chord: string,
): SongAST {
  return updateBeatInSong(song, measureIndex, beatIndex, (beat) => {
    const next = { ...beat };
    if (chord.trim() === '') {
      delete next.chord;
    } else {
      next.chord = chord;
    }
    return next;
  });
}

/**
 * Extracts a deep-cloned slice of measures whose `index` falls in `[barStart, barEnd]` inclusive.
 */
export function extractMeasuresSlice(
  song: SongAST,
  barStart: number,
  barEnd: number,
): Measure[] {
  const result: Measure[] = [];
  for (const section of song.sections) {
    for (const measure of section.measures) {
      if (measure.index >= barStart && measure.index <= barEnd) {
        result.push(cloneMeasure(measure));
      }
    }
  }
  result.sort((a, b) => a.index - b.index);
  return result;
}

/**
 * Applies an array of updated measures back into a SongAST by matching `measure.index`.
 * Returns a new SongAST without mutating the input.
 */
export function applyMeasuresPatch(
  song: SongAST,
  updatedMeasures: Measure[],
): SongAST {
  if (updatedMeasures.length === 0) {
    return song;
  }

  const patchByIndex = new Map<number, Measure>();
  for (const m of updatedMeasures) {
    patchByIndex.set(m.index, cloneMeasure(m));
  }

  let changed = false;
  const sections: Section[] = song.sections.map((section) => {
    let sectionChanged = false;
    const measures: Measure[] = section.measures.map((measure) => {
      const replacement = patchByIndex.get(measure.index);
      if (replacement) {
        sectionChanged = true;
        changed = true;
        return cloneMeasure(replacement);
      }
      return measure;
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

/**
 * Builds a standalone, playable mini SongAST from a subset of measures.
 * Used by Before vs. After alphaTab Diff Cards to render and audition just the patched bar range.
 */
export function buildMiniSongFromMeasures(
  song: SongAST,
  measures: Measure[],
  label?: string,
): SongAST {
  const clonedMeasures = measures.map(cloneMeasure);
  const sectionName = label?.trim() || 'Preview';
  const title = label?.trim() ? `${song.title} (${label.trim()})` : song.title;

  return {
    ...song,
    id: `${song.id}-preview`,
    title,
    syncPoints: [],
    voicingOverrides: { ...(song.voicingOverrides ?? {}) },
    sections: [
      {
        id: 'patch-preview',
        name: sectionName,
        measures: clonedMeasures,
      },
    ],
  };
}

/**
 * Pure immutable Undo/Redo history stack for the Direct Canvas Editor.
 */
export interface EditHistory<T> {
  past: T[];
  present: T;
  future: T[];
  maxDepth: number;
}

export function createEditHistory<T>(initial: T, maxDepth = 50): EditHistory<T> {
  return {
    past: [],
    present: initial,
    future: [],
    maxDepth: Math.max(1, maxDepth),
  };
}

export function pushEditHistory<T>(history: EditHistory<T>, next: T): EditHistory<T> {
  if (Object.is(history.present, next)) {
    return history;
  }
  const past = [...history.past, history.present];
  if (past.length > history.maxDepth) {
    past.splice(0, past.length - history.maxDepth);
  }
  return {
    past,
    present: next,
    future: [],
    maxDepth: history.maxDepth,
  };
}

export function undoEditHistory<T>(history: EditHistory<T>): EditHistory<T> {
  if (history.past.length === 0) {
    return history;
  }
  const previous = history.past[history.past.length - 1];
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
    maxDepth: history.maxDepth,
  };
}

export function redoEditHistory<T>(history: EditHistory<T>): EditHistory<T> {
  if (history.future.length === 0) {
    return history;
  }
  const next = history.future[0];
  return {
    past: [...history.past, history.present],
    present: next,
    future: history.future.slice(1),
    maxDepth: history.maxDepth,
  };
}

export function canUndoHistory<T>(history: EditHistory<T>): boolean {
  return history.past.length > 0;
}

export function canRedoHistory<T>(history: EditHistory<T>): boolean {
  return history.future.length > 0;
}
