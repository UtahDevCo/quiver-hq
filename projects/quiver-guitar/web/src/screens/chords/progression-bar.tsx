import { useState } from 'react';
import { X } from 'lucide-react';
import { buildProgressionSongAST, type GuitarTuning, type KeyMode } from '@music-core';
import { createSong } from '@/api/client.ts';
import { navigate, songPath } from '@/lib/router.ts';
import { pretty } from '@/lib/music-text.ts';
import { useSession } from '@/state/session.tsx';
import type { Progression } from './use-progression.ts';

interface ProgressionBarProps {
  progression: Progression;
  root: string;
  mode: KeyMode;
  tuning: GuitarTuning;
  capo: number;
}

export function ProgressionBar({ progression, root, mode, tuning, capo }: ProgressionBarProps) {
  const { requireAccount, reloadSongs, signedIn } = useSession();
  const { steps, bpm, playing } = progression;
  const [name, setName] = useState('My progression');
  const [state, setState] = useState<'idle' | 'saving' | string>('idle');
  const none = steps.length === 0;
  const save = async () => {
    if (!requireAccount()) return;
    setState('saving');
    try {
      const song = buildProgressionSongAST(name, root, mode, bpm, tuning, capo, steps.map((s) => ({ chord: s.chord, voicing: s.voicing, beats: 4 })));
      const saved = await createSong({ ...song, artist: 'Your progression' });
      progression.clear();
      void reloadSongs();
      navigate(songPath(saved.id));
    } catch (e) {
      setState((e as Error).message);
    }
  };
  return (
    <footer aria-label="Your progression" className="shrink-0 bg-navy text-white">
      <div className="flex min-h-18 items-stretch gap-0.5 overflow-x-auto">
        {none ? (
          <span className="flex items-center px-6 text-[18px] max-sm:px-[18px]">Add chords above, or pick a progression, to build one here.</span>
        ) : (
          steps.map((s, i) => (
            <span
              key={s.id}
              className={`flex min-w-[140px] flex-1 items-center justify-between pl-4 max-sm:min-w-[104px] sm:max-w-[240px] ${progression.current === i ? 'bg-red' : 'bg-navy-raised'}`}
            >
              <b className="text-[26px] font-black">{pretty(s.chord)}</b>
              <button type="button" aria-label={`Remove ${s.chord}`} onClick={() => progression.remove(s.id)} className="flex size-12 items-center justify-center">
                <X aria-hidden className="size-5" strokeWidth={2.75} />
              </button>
            </span>
          ))
        )}
      </div>
      {state !== 'idle' && state !== 'saving' && (
        <p role="alert" className="bg-pink px-6 py-3 font-semibold text-navy">
          {state}
        </p>
      )}
      <div className="flex min-h-16 flex-wrap items-stretch">
        <button
          type="button"
          disabled={none}
          onClick={progression.toggle}
          className="min-h-16 w-[148px] bg-red text-[22px] font-black [font-stretch:112%] max-sm:w-28"
        >
          {playing ? 'Pause' : 'Play'}
        </button>
        <label className="flex items-center gap-2.5 px-5 font-semibold max-sm:px-3">
          <input
            type="range"
            aria-label="Speed"
            min={40}
            max={180}
            value={bpm}
            onChange={(e) => progression.setBpm(Number(e.target.value))}
            className="on-navy h-11 w-[130px] max-sm:w-20"
          />
          <span className="tabular-nums">{bpm} BPM</span>
        </label>
        <button type="button" disabled={none} onClick={progression.clear} className="min-h-12 px-3 font-bold">
          Clear
        </button>
        <div className="ml-auto flex items-stretch max-lg:w-full max-lg:border-t-2 max-lg:border-navy-raised max-lg:pl-4">
          <input
            aria-label="Song name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="field w-[260px] self-center max-lg:min-w-0 max-lg:flex-1"
          />
          <button
            type="button"
            disabled={none || state === 'saving' || !name.trim()}
            onClick={() => void save()}
            className="ml-3 min-h-16 bg-blue px-[26px] font-extrabold text-navy max-sm:px-4"
          >
            {signedIn ? 'Save as song' : 'Sign in to save'}
          </button>
        </div>
      </div>
    </footer>
  );
}
