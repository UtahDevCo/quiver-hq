import { useCallback, useEffect, useRef, useState } from 'react';
import { buildExpectedChromaForBeat, scoreLiveChromaAgainstBeat } from '@music-core';
import { LiveGuitarListener } from '@/audio/liveListener.ts';

const MATCH_THRESHOLD = 0.58;
const MIN_LOUDNESS = 0.012;
const COOLDOWN_MS = 320;
export const DRILL_SECONDS = 60;

export type DrillState = 'idle' | 'asking' | 'blocked' | 'ready' | 'running' | 'done';

interface DrillInput {
  chords: [string, string];
  shapes: [number[] | undefined, number[] | undefined];
  strings: number[];
  capo: number;
  onDone: (switches: number, seconds: number) => void;
}

/** Listens to the guitar and counts each time the wanted chord rings out after the other one. */
export function useSwitchDrill({ chords, shapes, strings, capo, onDone }: DrillInput) {
  const [state, setState] = useState<DrillState>('idle');
  const [left, setLeft] = useState(DRILL_SECONDS);
  const [switches, setSwitches] = useState(0);
  const [side, setSide] = useState<0 | 1>(0);
  const listener = useRef<LiveGuitarListener | null>(null);
  const live = useRef({ state, side, switches, left, heardFirst: false, lastMatch: 0 });
  Object.assign(live.current, { state, side, switches, left });

  const expected = [0, 1].map((i) =>
    buildExpectedChromaForBeat(
      {
        duration: 4,
        chord: chords[i],
        notes: (shapes[i] ?? []).map((fret, s) => ({ string: 6 - s, fret })).filter((n) => n.fret >= 0),
      },
      strings,
      capo,
    ),
  );
  const expectedRef = useRef(expected);
  expectedRef.current = expected;

  const silence = useCallback(() => {
    listener.current?.dispose();
    listener.current = null;
  }, []);
  useEffect(() => silence, [silence]);

  const start = async () => {
    silence();
    live.current.heardFirst = false;
    setSwitches(0);
    setSide(0);
    setLeft(DRILL_SECONDS);
    setState('asking');
    const mic = new LiveGuitarListener();
    listener.current = mic;
    try {
      await mic.start((frame) => {
        const now = live.current;
        if (now.state === 'ready' && frame.onset) setState('running');
        if (now.state !== 'ready' && now.state !== 'running') return;
        if (frame.rms < MIN_LOUDNESS || performance.now() - now.lastMatch < COOLDOWN_MS) return;
        const match = scoreLiveChromaAgainstBeat(frame.chroma, expectedRef.current[now.side], MATCH_THRESHOLD);
        // Neighbouring chords share notes, so the wanted one has to fit better than the one still ringing.
        const other = scoreLiveChromaAgainstBeat(frame.chroma, expectedRef.current[now.side === 0 ? 1 : 0]);
        if (!match.matched || match.cosineSimilarity <= other.cosineSimilarity) return;
        now.lastMatch = performance.now();
        now.side = now.side === 0 ? 1 : 0;
        setState('running');
        setSide(now.side);
        if (now.heardFirst) setSwitches((n) => n + 1);
        now.heardFirst = true;
      });
      if (listener.current === mic) setState('ready');
    } catch {
      if (listener.current === mic) setState('blocked');
    }
  };

  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const finish = useCallback(() => {
    silence();
    setState('done');
    doneRef.current(live.current.switches, DRILL_SECONDS - live.current.left);
  }, [silence]);

  useEffect(() => {
    if (state !== 'running') return;
    const endsAt = performance.now() + DRILL_SECONDS * 1000;
    const timer = setInterval(() => {
      const seconds = Math.max(0, Math.ceil((endsAt - performance.now()) / 1000));
      live.current.left = seconds;
      setLeft(seconds);
      if (seconds === 0) finish();
    }, 200);
    return () => clearInterval(timer);
  }, [state, finish]);

  const reset = useCallback(() => {
    silence();
    setState('idle');
    setLeft(DRILL_SECONDS);
    setSwitches(0);
    setSide(0);
  }, [silence]);

  return { state, left, switches, side, start, finish, reset };
}
