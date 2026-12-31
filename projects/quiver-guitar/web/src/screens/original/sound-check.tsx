import { useEffect, useRef } from 'react';
import type { SongAST } from '@music-core';
import { isTyping } from '@/lib/keyboard.ts';
import { navigate, songPath } from '@/lib/router.ts';
import { useStored } from '@/lib/storage.ts';
import type { TranscriptionJob } from '@/state/transcriptions.tsx';
import type { Player } from '@/studio/use-player.ts';
import { useDoubts } from '../fix/use-doubts.ts';
import { RunBar } from './run-bar.tsx';

const SPEEDS = [0.5, 0.6, 0.75, 0.9, 1];

interface SoundCheckProps {
  song: SongAST;
  job: TranscriptionJob | undefined;
  player: Player;
}

export function SoundCheck({ song, job, player }: SoundCheckProps) {
  if (job?.state === 'running' || job?.state === 'waiting') return <RunBar job={job} />;
  return <ListenBar song={song} player={player} />;
}

/** Play a finished transcription next to the printed page, then go and fix what's wrong. */
function ListenBar({ song, player }: { song: SongAST; player: Player }) {
  const { doubts } = useDoubts(song);
  const { ready, playing, at, setSpeed: setPlayerSpeed } = player;
  const [speed, setSpeed] = useStored('fix-speed', 1);
  useEffect(() => setPlayerSpeed(speed), [speed, setPlayerSpeed]);

  const toggle = () => {
    if (!ready) return;
    if (playing) player.pause();
    else player.play();
  };
  const onSpace = useRef(toggle);
  onSpace.current = toggle;
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      if (e.key !== ' ' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if ((e.target as HTMLElement).closest('button, a, input')) return;
      e.preventDefault();
      onSpace.current();
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  return (
    <section aria-label="Check the transcription" className="flex min-h-[84px] shrink-0 flex-wrap items-center gap-x-6 gap-y-2 bg-navy px-6 py-2 text-white max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:gap-x-2.5 max-sm:px-3">
      <button type="button" disabled={!ready} onClick={toggle} className="btn-main min-w-32 max-sm:min-w-24 max-sm:px-3!">
        {!ready ? 'Loading' : playing ? 'Pause' : 'Play'}
      </button>
      <label className="flex items-center gap-2.5 text-[18px] font-semibold">
        <span className="max-sm:sr-only">Speed</span>
        <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="field font-bold">
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {Math.round(s * 100)}%
            </option>
          ))}
        </select>
      </label>
      <span className="min-w-[4em] text-[18px] font-bold tabular-nums max-sm:hidden">Bar {at.bar + 1}</span>
      <p className="min-w-[260px] flex-1 text-[18px] leading-snug max-lg:hidden">
        Click any bar to start there. If something sounds wrong, Fix mistakes reads only those bars again.
        {doubts.size > 0 && ` The AI wasn’t sure of ${doubts.size === 1 ? 'one bar' : `${doubts.size} bars`}.`}
      </p>
      <button type="button" onClick={() => navigate(songPath(song.id, 'fix'))} className="btn-main ml-auto bg-blue! text-navy! max-sm:px-3!">
        Fix mistakes
      </button>
    </section>
  );
}
