import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyMeasuresPatch,
  canUndoHistory,
  createEditHistory,
  extractMeasuresSlice,
  pushEditHistory,
  redoEditHistory,
  removeNoteFromBeat,
  setBeatDuration,
  setNoteOnBeat,
  toggleBeatTechnique,
  undoEditHistory,
  validateSongRange,
  type GuitarTuning,
  type Measure,
  type NoteTechnique,
  type SongAST,
} from '@music-core';
import { getSong, runScoringAgent, updatePatchStatus } from '@/api/client.ts';
import { isTyping } from '@/lib/keyboard.ts';
import { barsLabel, capitalize } from '@/lib/music-text.ts';
import { flattenBeats } from '@/lib/song-shape.ts';
import type { SongDocument } from '@/state/song-document.ts';
import type { NoteSelection } from './score-view.tsx';
import type { LoopRange } from './use-player.ts';

export interface Suggestion {
  patchId: string;
  range: LoopRange;
  summary: string;
  after: SongAST;
}

interface WriterInput {
  doc: SongDocument;
  active: boolean;
  tuning: GuitarTuning;
  capo: number;
  onSelect: (selection: NoteSelection) => void;
}

const DOUBLE_DIGIT_MS = 700;
const MAX_FRET = 24;
const TECHNIQUE_KEYS: Record<string, NoteTechnique> = { h: 'h', p: 'p', s: 's', b: 'b' };
export type Duration = 1 | 2 | 4 | 8 | 16;

export type Writer = ReturnType<typeof useWriter>;

/** The server may list a chord's notes in another order, which changes nothing you'd hear. */
function playsTheSame(a: SongAST, b: SongAST, from: number, to: number): boolean {
  const bars = (song: SongAST) =>
    JSON.stringify(
      extractMeasuresSlice(song, from, to).map((m) =>
        m.beats.map((beat) => [
          beat.duration,
          Boolean(beat.dotted),
          Boolean(beat.triplet),
          [...beat.notes].sort((x, y) => x.string - y.string).map((n) => [n.string, n.fret, n.technique ?? '']),
        ]),
      ),
    );
  return bars(a) === bars(b);
}

export function useWriter({ doc, active, tuning, capo, onSelect }: WriterInput) {
  const { song, update, flush, replace } = doc;
  const [selection, setSelection] = useState<NoteSelection | null>(null);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [showAfter, setShowAfter] = useState(true);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<{ title: string; body: string } | null>(null);
  const [history, setHistory] = useState(() => createEditHistory<SongAST | null>(song));
  const historyRef = useRef(history);
  const typed = useRef<{ digit: string; at: number } | null>(null);

  const remember = (next: typeof history) => {
    historyRef.current = next;
    setHistory(next);
  };
  // Changes made elsewhere, such as a new chord shape, are steps Undo can take back too.
  useEffect(() => {
    if (!song || historyRef.current.present === song) return;
    const started = historyRef.current.present?.id === song.id;
    remember(started ? pushEditHistory(historyRef.current, song) : createEditHistory<SongAST | null>(song));
  }, [song]);

  const select = useCallback(
    (next: NoteSelection) => {
      typed.current = null;
      setSelection(next);
      onSelect(next);
    },
    [onSelect],
  );
  const beat = song && selection ? flattenBeats(song).find((b) => b.bar === selection.bar && b.beat === selection.beat) : undefined;
  const note = beat?.data.notes.find((n) => n.string === selection?.string);

  const edit = (change: (song: SongAST) => SongAST) => {
    if (!song) return;
    const next = change(song);
    if (next !== song) update(next);
  };
  const setFret = (fret: number | null) => {
    if (!selection) return;
    const { bar, beat: b, string } = selection;
    edit((s) => (fret === null ? removeNoteFromBeat(s, bar, b, string) : setNoteOnBeat(s, bar, b, string, Math.min(MAX_FRET, fret))));
  };
  const setLength = (duration: Duration, dotted: boolean, triplet: boolean) => {
    if (selection) edit((s) => setBeatDuration(s, selection.bar, selection.beat, duration, dotted, triplet));
  };
  const toggleTechnique = (technique: NoteTechnique) => {
    if (selection && note) edit((s) => toggleBeatTechnique(s, selection.bar, selection.beat, selection.string, technique));
  };
  const travel = (step: typeof undoEditHistory) => {
    const next = step(historyRef.current);
    if (next === historyRef.current || !next.present) return;
    remember(next);
    update(next.present);
  };
  const undo = () => travel(undoEditHistory);
  const redo = () => travel(redoEditHistory);

  const step = (delta: 1 | -1) => {
    if (!song || !selection) return;
    const beats = flattenBeats(song);
    const i = beats.findIndex((b) => b.bar === selection.bar && b.beat === selection.beat);
    const next = beats[i + delta];
    if (!next) return;
    const strings = next.data.notes.filter((n) => n.fret >= 0).map((n) => n.string);
    const string = strings.length === 0 || strings.includes(selection.string) ? selection.string : strings[0];
    select({ bar: next.bar, beat: next.beat, string });
  };

  const handleKey = (e: KeyboardEvent) => {
    if (isTyping(e.target)) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      return e.shiftKey ? redo() : undo();
    }
    if (e.metaKey || e.ctrlKey || e.altKey || !selection || suggestion) return;
    const key = e.key.toLowerCase();
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') step(e.key === 'ArrowLeft' ? -1 : 1);
    else if (e.key === 'ArrowUp') select({ ...selection, string: Math.max(1, selection.string - 1) });
    else if (e.key === 'ArrowDown') select({ ...selection, string: Math.min(6, selection.string + 1) });
    else if (e.key === 'Backspace' || e.key === 'Delete') setFret(null);
    else if (/^\d$/.test(e.key)) {
      const last = typed.current;
      const joined = last && performance.now() - last.at < DOUBLE_DIGIT_MS ? Number(last.digit + e.key) : NaN;
      setFret(joined <= MAX_FRET ? joined : Number(e.key));
      typed.current = { digit: e.key, at: performance.now() };
    } else if (TECHNIQUE_KEYS[key]) toggleTechnique(TECHNIQUE_KEYS[key]);
    else return;
    e.preventDefault();
  };
  const keyRef = useRef(handleKey);
  keyRef.current = handleKey;
  useEffect(() => {
    if (!active) return;
    const listener = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [active]);

  const ask = async (prompt: string, range: LoopRange) => {
    if (!song) return;
    setAsking(true);
    setProblem(null);
    try {
      await flush();
      const { patch, explanation } = await runScoringAgent(song.id, {
        prompt,
        barStart: range.from,
        barEnd: range.to,
        tuningName: tuning.name,
        capo,
      });
      if (!patch) {
        setProblem({ title: 'No change to suggest', body: explanation });
        return;
      }
      const after = applyMeasuresPatch(song, JSON.parse(patch.afterJson) as Measure[]);
      const issues = validateSongRange(after, patch.barStart, patch.barEnd).filter((i) => i.severity === 'error');
      const already = validateSongRange(song, patch.barStart, patch.barEnd).filter((i) => i.severity === 'error');
      if (issues.length > already.length) {
        void updatePatchStatus(song.id, patch.id, 'declined').catch(() => undefined);
        setProblem({
          title: `${capitalize(barsLabel(patch.barStart, patch.barEnd))} can’t be played as written`,
          body: `${issues[0].message} Nothing was changed.`,
        });
        return;
      }
      if (playsTheSame(song, after, patch.barStart, patch.barEnd)) {
        void updatePatchStatus(song.id, patch.id, 'declined').catch(() => undefined);
        setProblem({
          title: `Nothing to change in ${barsLabel(patch.barStart, patch.barEnd)}`,
          body: 'You can ask for smaller stretches, Travis picking or a rhythm fix.',
        });
        return;
      }
      setShowAfter(true);
      setSuggestion({
        patchId: patch.id,
        range: { from: patch.barStart, to: patch.barEnd },
        summary: (patch.summary || explanation).replace(/(\d)\s*[–—]\s*(\d)/g, '$1 to $2').replace(/\s*[–—]\s*/g, ', '),
        after,
      });
    } catch (e) {
      setProblem({ title: 'We couldn’t get a suggestion', body: (e as Error).message });
    } finally {
      setAsking(false);
    }
  };

  const discard = useCallback(() => {
    if (suggestion && song) void updatePatchStatus(song.id, suggestion.patchId, 'declined').catch(() => undefined);
    setSuggestion(null);
  }, [suggestion, song]);

  const keep = async () => {
    if (!suggestion || !song) return;
    try {
      await updatePatchStatus(song.id, suggestion.patchId, 'applied');
      const saved = await getSong(song.id);
      remember(pushEditHistory(historyRef.current, saved));
      replace(saved);
      setSuggestion(null);
    } catch (e) {
      setProblem({ title: 'That change didn’t save', body: (e as Error).message });
    }
  };

  return {
    selection,
    select,
    clearSelection: () => setSelection(null),
    beat: beat?.data,
    note,
    step,
    setFret,
    setLength,
    toggleTechnique,
    undo,
    canUndo: canUndoHistory(history),
    ask,
    asking,
    problem,
    dismissProblem: () => setProblem(null),
    suggestion,
    showAfter,
    setShowAfter,
    discard,
    keep,
  };
}
