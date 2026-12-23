import { useCallback, useEffect, useRef, useState } from 'react';
import type { GuitarTuning, Voicing } from '@music-core';
import { previewVoicingStrum } from '@/audio/strumSynth.ts';
import { readStored, writeStored } from '@/lib/storage.ts';

export interface ProgressionStep {
  id: string;
  chord: string;
  voicing: Voicing;
}

const BEATS_PER_CHORD = 4;
const STORE_KEY = 'progression';

/** The progression is kept in the browser, so opening Account to save it doesn't lose it. */
export function useProgression(tuning: GuitarTuning, capo: number) {
  const [steps, setSteps] = useState<ProgressionStep[]>(() => readStored(STORE_KEY, []));
  const [bpm, setBpm] = useState(96);
  const [current, setCurrent] = useState<number | null>(null);
  const playing = current !== null;
  const latest = useRef({ steps, tuning, capo });
  latest.current = { steps, tuning, capo };

  useEffect(() => writeStored(STORE_KEY, steps), [steps]);
  const stop = useCallback(() => setCurrent(null), []);

  useEffect(() => {
    if (!playing) return;
    let beat = 0;
    const tick = () => {
      const { steps: now, tuning: t, capo: c } = latest.current;
      const index = Math.floor(beat / BEATS_PER_CHORD);
      if (index >= now.length) {
        setCurrent(null);
        return;
      }
      setCurrent(index);
      previewVoicingStrum(now[index].voicing, t.strings, c);
      beat += 1;
    };
    tick();
    const timer = setInterval(tick, 60000 / bpm);
    return () => clearInterval(timer);
  }, [playing, bpm]);

  return {
    steps,
    setSteps,
    add: (chord: string, voicing: Voicing) => setSteps((s) => [...s, { id: crypto.randomUUID(), chord, voicing }]),
    remove: (id: string) => {
      stop();
      setSteps((s) => s.filter((x) => x.id !== id));
    },
    clear: () => {
      stop();
      setSteps([]);
    },
    bpm,
    setBpm,
    current,
    playing,
    toggle: () => setCurrent(playing ? null : 0),
  };
}

export type Progression = ReturnType<typeof useProgression>;
