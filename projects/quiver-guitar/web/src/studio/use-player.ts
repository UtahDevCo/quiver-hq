import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { compileSongToAlphaTex, type GuitarTuning, type SongAST } from '@music-core';
import { barCount } from '@/lib/song-shape.ts';
import type { BeatRef, ScoreEngine, ScoreProfile } from './score-engine.ts';

export interface LoopRange {
  from: number;
  to: number;
}

export type StudioView = 'score' | 'tab' | 'chart';

interface PlayerInput {
  song: SongAST;
  tuning: GuitarTuning;
  capo: number;
  view: StudioView;
  /** Renders full strummed shapes with their rhythm in place of the picked notes. */
  showRhythm: boolean;
  concertNames: boolean;
  hideNumbers: boolean;
  barsPerRow: number;
  start: BeatRef;
}

const SPEED_UP_FROM = 0.7;
const SPEED_UP_STEP = 0.05;

export type Player = ReturnType<typeof usePlayer>;

export function usePlayer(input: PlayerInput) {
  const { song, tuning, capo, view, showRhythm, concertNames, hideNumbers, barsPerRow, start } = input;
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const engineRef = useRef<ScoreEngine | null>(null);
  const [engine, setEngine] = useState<ScoreEngine | null>(null);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState<BeatRef>(start);
  const [layout, setLayout] = useState(0);
  const [speed, setSpeedRatio] = useState(1);
  const [loop, setLoopRange] = useState<LoopRange | null>(null);
  const [metronome, setMetronome] = useState(false);
  const [guitar, setGuitar] = useState(true);
  const [speedUp, setSpeedUp] = useState(false);
  const [tempoScale, setTempoScale] = useState(1);
  const startRef = useRef(start);

  const passListeners = useRef(new Set<() => void>());
  const onPass = useCallback((listener: () => void) => {
    passListeners.current.add(listener);
    return () => {
      passListeners.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!host) return;
    let live = true;
    let created: ScoreEngine | null = null;
    // Text is measured once, so the font has to be there first.
    const fonts = Promise.allSettled([
      document.fonts.load('400 15px "Archivo Variable"'),
      document.fonts.load('700 21px "Archivo Variable"'),
    ]);
    // The engine is most of the app's size, and the song list and singalongs open without it.
    const start = async () => {
      const [{ ScoreEngine: Engine }] = await Promise.all([import('./score-engine.ts'), fonts]);
      if (!live) return;
      created = new Engine(host, {
        onReady: () => setReady(true),
        onPlaying: setPlaying,
        onBeat: setAt,
        onPass: () => passListeners.current.forEach((l) => l()),
        onLayout: () => setLayout((n) => n + 1),
      });
      engineRef.current = created;
      created.seek(startRef.current);
      setEngine(created);
    };
    start().catch((err: unknown) => console.error('The score player didn’t load.', err));
    return () => {
      live = false;
      created?.destroy();
      engineRef.current = null;
      setEngine(null);
      setReady(false);
      setPlaying(false);
    };
  }, [host]);

  const tex = useMemo(
    () =>
      compileSongToAlphaTex(song, {
        stage: showRhythm ? 3 : view === 'score' ? 1 : 2,
        displayCapo: capo,
        physicalTuning: tuning,
        showConcertChords: concertNames,
        writtenPitch: true,
      }),
    [song, showRhythm, view, capo, tuning, concertNames],
  );
  const profile: ScoreProfile = view === 'score' && !showRhythm ? 'score' : 'tab';

  useEffect(() => {
    engine?.render({ tex, profile, barsPerRow, hideNumbers });
  }, [engine, tex, profile, barsPerRow, hideNumbers]);
  useEffect(() => engine?.setSpeed(speed * tempoScale), [engine, speed, tempoScale]);
  useEffect(() => engine?.setMetronome(metronome), [engine, metronome]);
  useEffect(() => engine?.setGuitar(guitar), [engine, guitar]);
  useEffect(() => engine?.setLoop(loop, speedUp), [engine, loop, speedUp]);

  useEffect(() => {
    if (!speedUp) return;
    return onPass(() => setSpeedRatio((s) => Math.min(1, Math.round((s + SPEED_UP_STEP) * 100) / 100)));
  }, [speedUp, onPass]);

  const total = barCount(song);
  const seek = useCallback(
    (next: BeatRef) => {
      const bar = Math.max(0, Math.min(total - 1, next.bar));
      if (engineRef.current) engineRef.current.seek({ bar, beat: next.beat });
      else setAt({ bar, beat: next.beat });
    },
    [total],
  );
  const setLoop = useCallback(
    (range: LoopRange | null) => {
      if (!range) return setLoopRange(null);
      const from = Math.max(0, Math.min(range.from, total - 1));
      const to = Math.max(from, Math.min(range.to, total - 1));
      setLoopRange({ from, to });
      setAt((now) => {
        if (now.bar >= from && now.bar <= to) return now;
        engineRef.current?.seek({ bar: from, beat: 0 });
        return { bar: from, beat: 0 };
      });
    },
    [total],
  );
  const play = useCallback(() => engineRef.current?.play(), []);
  const pause = useCallback(() => engineRef.current?.pause(), []);
  const toggleSpeedUp = useCallback(() => {
    setSpeedUp((on) => {
      setSpeedRatio(on ? 1 : SPEED_UP_FROM);
      return !on;
    });
  }, []);

  return {
    hostRef: setHost,
    engine,
    layout,
    ready,
    playing,
    at,
    total,
    speed,
    bpm: Math.round(song.tempo * speed),
    setBpm: (bpm: number) => setSpeedRatio(bpm / song.tempo),
    setSpeed: setSpeedRatio,
    /** Follows a recording that speeds up and slows down. 1 is the written tempo. */
    setTempoScale,
    loop,
    setLoop,
    metronome,
    setMetronome,
    setGuitar,
    speedUp,
    toggleSpeedUp,
    seek,
    play,
    pause,
    onPass,
  };
}
