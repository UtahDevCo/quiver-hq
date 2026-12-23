import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SongAST } from '@music-core';
import { beatAt, songChords } from '@/lib/song-shape.ts';
import { isTyping } from '@/lib/keyboard.ts';
import { useStored } from '@/lib/storage.ts';
import { readLastBar, saveLastPlayed } from '@/state/last-played.ts';
import { useSession } from '@/state/session.tsx';
import type { SongDocument } from '@/state/song-document.ts';
import { useCapo } from '@/state/use-capo.ts';
import type { Task } from './dock.tsx';
import type { BeatRef } from './score-engine.ts';
import type { PanelName } from './tool-row.tsx';
import { useBackingTrack } from './use-backing-track.ts';
import { usePlayer, type LoopRange, type StudioView } from './use-player.ts';
import { useWaitMode } from './use-wait-mode.ts';
import { useWriter } from './use-writer.ts';

interface StudioInput {
  doc: SongDocument;
  song: SongAST;
  shared: boolean;
  phone: boolean;
}

const NEEDS_ACCOUNT: PanelName[] = ['review', 'backing', 'notes', 'share'];
const PHONE_BARS_PER_LINE = 2;
const TABLET_BARS_PER_LINE = 3;
const WIDE_BARS_PER_LINE = 4;

function barsPerLine(phone: boolean): number {
  if (phone) return PHONE_BARS_PER_LINE;
  return window.innerWidth < 1024 ? TABLET_BARS_PER_LINE : WIDE_BARS_PER_LINE;
}

export type Studio = ReturnType<typeof useStudio>;

export function useStudio({ doc, song, shared, phone }: StudioInput) {
  const session = useSession();
  const { signedIn, email, requireAccount, tuning, setTuning } = session;
  const canSave = signedIn && !shared;
  const [view, setView] = useStored<StudioView>('view', 'score');
  const [storedTask, setTask] = useStored<Task | null>('task', 'practice');
  const [panel, setPanel] = useState<PanelName | null>(null);
  const [focus, setFocus] = useState(false);
  const [fretboard, setFretboard] = useStored('fretboard', false);
  const [concertNames, setConcertNames] = useStored('concert-names', false);
  const [showRhythm, setShowRhythm] = useStored('show-rhythm', false);
  const [hideNumbers, setHideNumbers] = useState(false);
  const [capo, setCapo] = useCapo(song);
  const opener = useRef<HTMLElement | null>(null);
  const task = storedTask === 'write' && !canSave ? 'practice' : storedTask;
  const writing = task === 'write' && !focus;

  const seekRef = useRef<(at: BeatRef) => void>(() => undefined);
  const selectAndSeek = useCallback((at: BeatRef) => seekRef.current(at), []);
  const writer = useWriter({ doc, active: writing, tuning, capo, onSelect: selectAndSeek });
  const shownSong = writer.suggestion && writer.showAfter ? writer.suggestion.after : song;
  const [start] = useState<BeatRef>(() => {
    const bar = shared ? 0 : readLastBar(song.id);
    return { bar, beat: 0 };
  });
  const player = usePlayer({
    song: shownSong,
    tuning,
    capo,
    view: phone && view === 'score' ? 'tab' : view,
    showRhythm: showRhythm && view !== 'score',
    concertNames,
    hideNumbers,
    barsPerRow: barsPerLine(phone),
    start,
  });
  seekRef.current = player.seek;
  const wait = useWaitMode({ song, tuning, capo, player, record: canSave });
  const track = useBackingTrack({ song, tuning, capo, player, update: doc.update });

  const { at, loop } = player;
  useEffect(() => {
    if (!shared) saveLastPlayed(email, song.id, at.bar);
  }, [shared, email, song.id, at.bar]);

  const now = useMemo(() => beatAt(song, at), [song, at]);
  const chordNames = useMemo(() => songChords(song), [song]);
  const range: LoopRange = loop ?? { from: writer.selection?.bar ?? at.bar, to: writer.selection?.bar ?? at.bar };

  const closePanel = useCallback(() => {
    setPanel(null);
    opener.current?.focus();
    opener.current = null;
  }, []);
  const openPanel = (name: PanelName, from?: HTMLElement) => {
    if (panel === name) return closePanel();
    if (NEEDS_ACCOUNT.includes(name) && !requireAccount()) return;
    opener.current = from ?? null;
    setPanel(name);
  };
  const changeTask = (next: Task) => {
    if (next === 'write' && !requireAccount()) return;
    setPanel(null);
    writer.discard();
    writer.dismissProblem();
    writer.clearSelection();
    setTask(next === task ? null : next);
  };
  const press = () => {
    if (wait.on) wait.skip();
    else if (player.playing) player.pause();
    else player.play();
  };
  const enterFocus = () => {
    setPanel(null);
    setFocus(true);
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e) => {
    if (e.key === 'Escape') {
      if (panel) closePanel();
      else if (writer.suggestion) writer.discard();
      else if (writer.problem) writer.dismissProblem();
      else if (focus) setFocus(false);
      return;
    }
    const onControl = (e.target as HTMLElement | null)?.closest?.('button, a, input, select, textarea');
    if (e.key === ' ' && !onControl && !isTyping(e.target)) {
      e.preventDefault();
      press();
    }
  };
  useEffect(() => {
    const listener = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const pickNote = (hit: BeatRef & { string?: number }) => {
    player.seek(hit);
    if (!writing || writer.suggestion) return;
    const beat = beatAt(song, hit);
    const string = hit.string ?? beat?.data.notes.find((n) => n.fret >= 0)?.string ?? 1;
    writer.select({ bar: hit.bar, beat: hit.beat, string });
  };
  const pickChord = (hit: BeatRef) => {
    player.seek(hit);
    if (panel !== 'shape') openPanel('shape');
  };

  return {
    doc, song, shared, phone, canSave, signedIn, tuning, setTuning, capo, setCapo, voicings: session.voicings,
    view, setView, task, changeTask, panel, openPanel, closePanel, focus, enterFocus, leaveFocus: () => setFocus(false),
    fretboard, setFretboard, concertNames, setConcertNames, showRhythm, setShowRhythm, hideNumbers, setHideNumbers,
    player, wait, track, writer, writing, now, chordNames, range, press, pickNote, pickChord,
  };
}
