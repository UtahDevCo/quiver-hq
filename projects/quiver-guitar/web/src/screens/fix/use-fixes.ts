import { useEffect, useMemo, useRef, useState } from 'react';
import type { Measure, SongAST } from '@music-core';
import { rereadBar } from '@/api/client.ts';
import { withReading } from '@/lib/fix-bars.ts';
import { placeBars, type Anchor } from '@/lib/printed-bars.ts';
import { readStored, writeStored } from '@/lib/storage.ts';
import type { SongDocument } from '@/state/song-document.ts';
import type { Printed } from './use-printed.ts';

export interface Fix {
  state: 'marked' | 'reading' | 'read' | 'failed';
  /** What the player heard, for the AI. */
  note: string;
  reading?: Measure;
  problem?: string;
}

interface Draft {
  /** The transcription these marks are about. */
  run: string;
  fixes: Record<number, Fix>;
  moved: Anchor[];
}

const AT_ONCE = 3;

/** The bars marked as wrong and what the AI made of them. Kept on this device, since each reading costs money. */
export function useFixes(song: SongAST, doc: SongDocument, printed: Printed) {
  const key = `fixes:${song.id}`;
  const run = song.transcriptionUsage?.transcribedAt ?? '';
  const [draft, setDraft] = useState<Draft>(() => {
    const stored = readStored<Draft | null>(key, null);
    if (!stored || stored.run !== run) return { run, fixes: {}, moved: [] };
    const fixes = Object.entries(stored.fixes).map(([bar, f]) => [bar, f.state === 'reading' ? { ...f, state: 'marked' } : f]);
    return { ...stored, fixes: Object.fromEntries(fixes) as Draft['fixes'] };
  });
  useEffect(() => writeStored(key, draft), [key, draft]);
  const [changed, setChanged] = useState<number[]>([]);
  const [last, setLast] = useState<{ bar: number; before: SongAST; fix: Fix } | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const { fixes, moved } = draft;
  const places = useMemo(() => placeBars(song, printed.music?.bars ?? [], moved), [song, printed.music, moved]);

  const set = (bar: number, fix: Partial<Fix> | null) =>
    setDraft((d) => {
      const next = { ...d.fixes };
      if (fix) next[bar] = { ...(next[bar] ?? { state: 'marked', note: '' }), ...fix };
      else delete next[bar];
      return { ...d, fixes: next };
    });
  const bars = Object.keys(fixes).map(Number).sort((a, b) => a - b);

  const read = async (which: number[], harder = false) => {
    const queue = which.filter((bar) => places[bar]?.printed != null);
    if (queue.length === 0) return;
    abort.current ??= new AbortController();
    const { signal } = abort.current;
    queue.forEach((bar) => set(bar, { state: 'reading', problem: undefined }));
    const worker = async () => {
      for (let bar = queue.shift(); bar !== undefined; bar = queue.shift()) {
        if (signal.aborted) return;
        try {
          const { measure } = await rereadBar(song.id, places[bar].printed!, { note: fixes[bar]?.note, harder }, signal);
          set(bar, { state: 'read', reading: measure });
        } catch (e) {
          if (signal.aborted) return;
          set(bar, { state: 'failed', problem: (e as Error).message });
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
  };

  return {
    fixes,
    bars,
    places,
    changed,
    last: last?.bar ?? null,
    reading: bars.filter((bar) => fixes[bar].state === 'reading').length,
    mark: (list: number[]) => list.forEach((bar) => fixes[bar] || set(bar, {})),
    unmark: (bar: number) => set(bar, null),
    setNote: (bar: number, note: string) => set(bar, { note }),
    /** Points at another printed bar. Later bars follow, and a reading of the wrong one is dropped. */
    move: (bar: number, printedBar: number) =>
      setDraft((d) => ({
        ...d,
        moved: [...d.moved.filter((a) => a.bar !== bar), { bar, printed: printedBar }],
        fixes: { ...d.fixes, [bar]: { state: 'marked', note: d.fixes[bar]?.note ?? '' } },
      })),
    read,
    stop: () => {
      abort.current?.abort();
      abort.current = null;
      bars.forEach((bar) => fixes[bar].state === 'reading' && set(bar, { state: fixes[bar].reading ? 'read' : 'marked' }));
    },
    keep: (bar: number) => {
      const fix = fixes[bar];
      if (!fix?.reading) return;
      setLast({ bar, before: song, fix });
      doc.update(withReading(song, bar, fix.reading));
      setChanged((c) => [...new Set([...c, bar])]);
      set(bar, null);
    },
    undo: () => {
      if (!last) return;
      doc.update(last.before);
      setChanged((c) => c.filter((bar) => bar !== last.bar));
      set(last.bar, last.fix);
      setLast(null);
    },
  };
}

export type Fixes = ReturnType<typeof useFixes>;
