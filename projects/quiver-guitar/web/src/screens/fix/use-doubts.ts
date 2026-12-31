import { useEffect, useMemo, useState } from 'react';
import { validateSongRange, type Measure, type OmrMismatch, type SongAST } from '@music-core';
import { listPdfStrips } from '@/api/client.ts';
import { barCount, measuresOf } from '@/lib/song-shape.ts';
import { useStored } from '@/lib/storage.ts';

const PROBLEMS: Record<string, string> = {
  RHYTHM_MISMATCH: 'The note lengths don’t add up to a full bar.',
  DUPLICATE_STRING: 'Two notes landed on the same string at once.',
  NEGATIVE_FRET: 'We couldn’t read one of the frets.',
};

const DOUBTS: Record<NonNullable<Measure['check']>, string> = {
  guessed: 'The tab is hard to read here, so we worked this bar out from what we could see.',
  missing: 'We couldn’t read this part of the page, so the bar is empty.',
  notes: 'The notes we read here don’t match the numbers printed on the tab.',
  count: 'The printed bar numbers don’t match how many bars we read on this line.',
};

/** Why each doubtful bar might be wrong, by bar. */
export function doubtsIn(song: SongAST, mismatches: OmrMismatch[]): Map<number, string> {
  const doubts = new Map<number, string>();
  const measures = measuresOf(song);
  const add = (bar: number, why: string) => doubts.has(bar) || doubts.set(bar, why);
  measures.forEach((m, bar) => m.check && add(bar, DOUBTS[m.check]));
  for (const issue of validateSongRange(song, 0, barCount(song) - 1)) {
    if (issue.severity === 'error') add(issue.measureIndex, PROBLEMS[issue.code] ?? issue.message);
  }
  for (const m of mismatches) {
    const note = measures[m.measureIndex]?.beats[m.beatIndex]?.notes.find((n) => n.string === m.string);
    if (note?.fret === m.fret) add(m.measureIndex, `We read fret ${m.fret}, but the staff above it shows a different note.`);
  }
  return doubts;
}

/** Bars the transcription wasn't sure of, minus the ones the player has said are fine. */
export function useDoubts(song: SongAST) {
  const run = song.transcriptionUsage?.transcribedAt ?? '';
  const [mismatches, setMismatches] = useState<OmrMismatch[]>([]);
  const [fine, setFine] = useStored<number[]>(`fine:${song.id}:${run}`, []);
  useEffect(() => {
    listPdfStrips(song.id)
      .then((strips) => setMismatches((strips ?? []).flatMap((s) => s.mismatches ?? [])))
      .catch(() => undefined);
  }, [song.id, run]);
  const doubts = useMemo(() => {
    const all = doubtsIn(song, mismatches);
    fine.forEach((bar) => all.delete(bar));
    return all;
  }, [song, mismatches, fine]);
  return { doubts, sayFine: (bars: number[]) => setFine([...new Set([...fine, ...bars])]) };
}
