import { useEffect, useMemo, useState } from 'react';
import { applyOmrMismatchFix, validateSongRange, type Measure, type OmrMismatch, type SongAST } from '@music-core';
import { listPdfStrips } from '@/api/client.ts';
import { barCount, measuresOf } from '@/lib/song-shape.ts';
import { useStored } from '@/lib/storage.ts';
import type { SongDocument } from '@/state/song-document.ts';

export interface Check {
  id: string;
  bar: number;
  beat: number;
  reason: string;
  /** What the button that settles it says. */
  accept: string;
  /** Set when one fret on one string is in question. */
  note?: { string: number; fret: number; suggested: number | null; mismatch: OmrMismatch };
}

const REASONS: Record<string, string> = {
  RHYTHM_MISMATCH: 'The note lengths don’t add up to a full bar.',
  DUPLICATE_STRING: 'Two notes landed on the same string at once.',
  NEGATIVE_FRET: 'We couldn’t read one of the frets.',
};

const RIGHT = 'It’s right';

const DOUBTS: Record<NonNullable<Measure['check']>, { reason: string; accept: string }> = {
  guessed: { reason: 'The tab is hard to read here, so we worked this bar out from what we could see.', accept: RIGHT },
  missing: { reason: 'We couldn’t read this part of the page, so the bar is empty.', accept: 'Leave it empty' },
  count: { reason: 'The printed bar numbers don’t match how many bars we read on this line.', accept: RIGHT },
};

export function doubtChecks(song: SongAST): Check[] {
  return measuresOf(song).flatMap((m, bar) => (m.check ? [{ id: `${m.check}:${bar}`, bar, beat: 0, ...DOUBTS[m.check] }] : []));
}

function noteChecks(song: SongAST, mismatches: OmrMismatch[]): Check[] {
  const measures = measuresOf(song);
  return mismatches.flatMap((m) => {
    const note = measures[m.measureIndex]?.beats[m.beatIndex]?.notes.find((n) => n.string === m.string);
    if (!note || note.fret !== m.fret) return [];
    return [
      {
        id: `note:${m.measureIndex}:${m.beatIndex}:${m.string}:${m.fret}`,
        bar: m.measureIndex,
        beat: m.beatIndex,
        reason: `We read fret ${m.fret}, but the staff above it shows a different note.`,
        accept: RIGHT,
        note: { string: m.string, fret: m.fret, suggested: m.suggestedFret, mismatch: m },
      },
    ];
  });
}

function barChecks(song: SongAST): Check[] {
  const measures = measuresOf(song);
  return validateSongRange(song, 0, barCount(song) - 1)
    .filter((i) => i.severity === 'error' && measures[i.measureIndex]?.check !== 'missing')
    .map((i) => ({
      id: `${i.code}:${i.measureIndex}:${i.beatIndex ?? 0}`,
      bar: i.measureIndex,
      beat: i.beatIndex ?? 0,
      reason: REASONS[i.code] ?? i.message,
      accept: RIGHT,
    }));
}

/** Everything in a transcription worth comparing with the printed page. */
export function useChecks(song: SongAST, doc: SongDocument) {
  const [mismatches, setMismatches] = useState<OmrMismatch[]>([]);
  const run = song.transcriptionUsage?.transcribedAt ?? '';
  const [passed, setPassed] = useStored<string[]>(`checked:${song.id}:${run}`, []);
  const [skipped, setSkipped] = useState<string[]>([]);
  useEffect(() => {
    listPdfStrips(song.id)
      .then((strips) => setMismatches((strips ?? []).flatMap((s) => s.mismatches ?? [])))
      .catch(() => undefined);
  }, [song.id, run]);

  const all = useMemo(() => [...noteChecks(song, mismatches), ...doubtChecks(song), ...barChecks(song)].sort((a, b) => a.bar - b.bar || a.beat - b.beat), [song, mismatches]);
  const open = all.filter((c) => !passed.includes(c.id));
  // Skipped ones come round again after the rest.
  const current = open.find((c) => !skipped.includes(c.id)) ?? open[0] ?? null;
  return {
    transcribed: run !== '',
    anyPassed: passed.length > 0,
    count: open.length,
    current,
    pass: () => current && setPassed([...passed, current.id]),
    skip: () => {
      if (!current) return;
      const left = open.filter((c) => !skipped.includes(c.id) && c !== current);
      setSkipped(left.length === 0 ? [] : [...skipped, current.id]);
    },
    saveFret: (fret: number) => {
      if (!current?.note) return;
      doc.update(applyOmrMismatchFix(song, { ...current.note.mismatch, suggestedFret: fret }));
    },
  };
}

export type Checks = ReturnType<typeof useChecks>;
