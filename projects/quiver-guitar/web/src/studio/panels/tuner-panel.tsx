import { useEffect, useState } from 'react';
import type { GuitarTuning } from '@music-core';
import { listenForPitch, midiToHz } from '@/audio/pitch.ts';
import { pluckNoteFreq } from '@/audio/strumSynth.ts';
import { stringNames } from '@/lib/music-text.ts';
import { MicBlocked } from './mic-blocked.tsx';

const IN_TUNE_CENTS = 5;

function advice(cents: number): string {
  const off = Math.round(Math.abs(cents));
  if (off <= IN_TUNE_CENTS) return 'In tune.';
  const size = off > 30 ? '' : ' a little';
  return cents < 0 ? `${off} cents flat. Tighten${size}.` : `${off} cents sharp. Loosen${size}.`;
}

export function TunerPanel({ tuning }: { tuning: GuitarTuning }) {
  const names = stringNames(tuning);
  const [index, setIndex] = useState(5);
  const [listening, setListening] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [hz, setHz] = useState<number | null>(null);

  useEffect(() => {
    if (!listening) return;
    let live = true;
    let stop: (() => void) | undefined;
    listenForPitch((heard) => live && setHz(heard))
      .then((end) => (live ? (stop = end) : end()))
      .catch(() => {
        if (!live) return;
        setBlocked(true);
        setListening(false);
      });
    return () => {
      live = false;
      stop?.();
      setHz(null);
    };
  }, [listening]);

  const target = midiToHz(tuning.strings[index]);
  const cents = hz ? 1200 * Math.log2(hz / target) : null;
  const inTune = cents !== null && Math.abs(cents) <= IN_TUNE_CENTS;
  const start = () => {
    setBlocked(false);
    setListening(true);
  };

  return (
    <>
      <div className="bg-navy px-[18px] pt-3.5 pb-[18px] text-center text-white">
        <div className="text-[76px] leading-none font-black [font-stretch:115%]">{names[index]}</div>
        <div className="mt-2 tabular-nums">{(hz ?? target).toFixed(1)} Hz</div>
        <div aria-hidden className="relative my-3 h-10">
          <span className="absolute inset-x-0 top-[18px] h-1 bg-staff" />
          <span className="absolute top-2 left-1/2 h-6 w-9 -translate-x-1/2 bg-blue" />
          {cents !== null && (
            <span
              className="absolute top-0 h-10 w-1.5 -translate-x-1/2 bg-white"
              style={{ left: `${50 + Math.max(-50, Math.min(50, cents))}%` }}
            />
          )}
        </div>
        <div className="flex justify-between">
          <span>Flat</span>
          <span>Sharp</span>
        </div>
        <p role="status" className={`mt-2.5 text-[20px] leading-tight font-extrabold ${inTune ? 'text-blue' : ''}`}>
          {cents === null ? (listening ? 'Play the string.' : 'Turn on the microphone, or tap a string to hear it.') : advice(cents)}
        </p>
      </div>
      <div role="group" aria-label="String" className="mt-1 grid grid-cols-6 gap-1">
        {names.map((name, i) => (
          <button
            key={i}
            type="button"
            aria-pressed={i === index}
            aria-label={`String ${6 - i}, ${name}`}
            onClick={() => {
              setIndex(i);
              setHz(null);
              pluckNoteFreq(midiToHz(tuning.strings[i]));
            }}
            className={`h-13 font-extrabold ${i === index ? 'bg-navy text-white' : 'bg-white'}`}
          >
            {name}
          </button>
        ))}
      </div>
      {blocked ? (
        <div className="mt-4">
          <MicBlocked onRetry={start} />
        </div>
      ) : (
        <button type="button" onClick={() => (listening ? setListening(false) : start())} className="btn-second mt-4 w-full">
          {listening ? 'Turn off microphone' : 'Turn on microphone'}
        </button>
      )}
    </>
  );
}
