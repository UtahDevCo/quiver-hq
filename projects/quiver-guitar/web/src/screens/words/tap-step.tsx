import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { SongAST } from '@music-core';
import { isTyping } from '@/lib/keyboard.ts';
import { plural } from '@/lib/music-text.ts';
import { placeWords, wordsAt } from '@/lib/place-words.ts';
import { useStored } from '@/lib/storage.ts';
import type { WordDraftState } from '@/state/use-word-draft.ts';
import { usePlayer } from '@/studio/use-player.ts';
import { Message } from '@/ui/message.tsx';
import { BarGrid } from './bar-grid.tsx';
import { NextWords } from './next-words.tsx';
import { useTapping } from './use-tapping.ts';

const SPEEDS = [0.4, 0.5, 0.6, 0.75, 0.9, 1];
const TOOL = 'min-h-12 px-4 font-bold disabled:opacity-50 max-sm:px-2.5';

interface TapStepProps {
  song: SongAST;
  draft: WordDraftState;
  saving: boolean;
  onSave: () => void;
  onEditWords: () => void;
}

export function TapStep({ song, draft, saving, onSave, onEditWords }: TapStepProps) {
  // The score is drawn once, off screen, for its sound. New words would interrupt it.
  const [music] = useState(() => placeWords(song, [], []));
  const start = useMemo(() => ({ bar: draft.taps.at(-1)?.bar ?? 0, beat: 0 }), []);
  const player = usePlayer({
    song: music, tuning: song.tuning, capo: song.capo, view: 'tab', showRhythm: false, concertNames: false, hideNumbers: false, barsPerRow: 4, start,
  });
  const [speed, setSpeed] = useStored('tap-speed', 0.75);
  const { setSpeed: setPlayerSpeed, playing, ready } = player;
  useEffect(() => setPlayerSpeed(speed), [speed, setPlayerSpeed]);
  const tapping = useTapping(draft, player);
  const { verse, next, finished } = tapping;
  const { syllables, taps } = draft;
  const words = useMemo(() => wordsAt(syllables, taps, verse), [syllables, taps, verse]);
  const last = taps.at(-1);

  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e) => {
    if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === ' ') {
      // A button that has focus would otherwise be pressed as well.
      e.preventDefault();
      if (e.type === 'keydown' && !e.repeat && ready) tapping.tap(e.timeStamp);
    } else if (e.type === 'keydown' && e.key === 'Backspace') {
      e.preventDefault();
      if (!e.repeat) tapping.undo();
    } else if (e.type === 'keydown' && e.key === 'Escape') player.pause();
  };
  useEffect(() => {
    const listener = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', listener);
    window.addEventListener('keyup', listener);
    return () => {
      window.removeEventListener('keydown', listener);
      window.removeEventListener('keyup', listener);
    };
  }, []);

  const press = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    tapping.tap(e.timeStamp);
  };
  const ended = !playing && !finished && tapping.canStartVerse && player.at.bar >= player.total - 1;
  const label = !ready ? 'Loading the sound' : playing ? (finished ? 'All placed' : syllables[next].text.replace(/[-\u2011]$/, '')) : 'Start the music';
  return (
    <>
      <div role="group" aria-label="Tapping tools" className="flex min-h-toolrow shrink-0 flex-wrap items-center bg-blue px-6 max-sm:px-1">
        <button type="button" disabled={!ready} onClick={() => (playing ? player.pause() : player.play())} className={TOOL}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <button type="button" disabled={taps.length === 0} onClick={tapping.undo} className={TOOL}>
          Undo
        </button>
        <button type="button" disabled={taps.length === 0} onClick={tapping.startOver} className={TOOL}>
          Start over
        </button>
        <label className="flex min-h-12 items-center gap-2.5 px-4 max-sm:px-1">
          <span className="max-sm:sr-only">Speed</span>
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="field font-bold">
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {Math.round(s * 100)}%
              </option>
            ))}
          </select>
        </label>
        {tapping.canStartVerse && (
          <button type="button" onClick={tapping.nextVerse} className={TOOL}>
            Start verse {verse + 2}
          </button>
        )}
        <span className="flex-1 max-sm:hidden" />
        <button type="button" onClick={onEditWords} className={TOOL}>
          Edit words
        </button>
        <button type="button" disabled={taps.length === 0 || saving} onClick={onSave} className="btn-second min-h-12 max-sm:ml-auto">
          {saving ? 'Saving' : finished ? 'Save the words' : 'Save so far'}
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto border-r-2 border-line">
        <BarGrid song={music} words={words} at={player.at} latest={last?.verse === verse ? `${last.bar}:${last.beat}` : null} onBar={tapping.redoFrom} />
      </div>
      <div aria-hidden className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden">
        <div ref={player.hostRef} />
      </div>
      {tapping.liftedCount > 0 && (
        <p role="status" className="flex shrink-0 items-center gap-4 bg-pink px-6 max-sm:px-[18px]">
          {plural(tapping.liftedCount, 'syllable')} taken off.
          <button type="button" onClick={tapping.putBack} className="btn-quiet">
            Put {tapping.liftedCount === 1 ? 'it' : 'them'} back
          </button>
        </p>
      )}
      {ended && (
        <Message title="The music has ended" action={`Start verse ${verse + 2}`} onAction={tapping.nextVerse}>
          {plural(syllables.length - next, 'syllable')} left. Sing them over the same music as another verse.
        </Message>
      )}
      <NextWords syllables={syllables} next={next} verse={verse} />
      <button
        type="button"
        disabled={!ready}
        onPointerDown={press}
        onClick={(e) => e.detail === 0 && tapping.tap(e.timeStamp)}
        className="flex h-[104px] shrink-0 touch-none flex-col items-center justify-center bg-red text-white select-none pointer-coarse:h-[26dvh]"
      >
        <b className="type-title text-[44px] leading-none">{label}</b>
        <span className="mt-1.5 pointer-coarse:hidden">
          {playing ? 'Press the space bar as you sing it. Backspace undoes, Esc pauses.' : 'Press the space bar. You’ll hear one bar counted in.'}
        </span>
        <span className="mt-1.5 hidden pointer-coarse:inline">{playing ? 'Tap here as you sing it' : 'You’ll hear one bar counted in'}</span>
      </button>
    </>
  );
}
