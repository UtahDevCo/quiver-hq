import type { PointerEvent } from 'react';
import type { Player } from '@/studio/use-player.ts';

const BIG = 'flex flex-1 touch-none flex-col items-center justify-center text-white select-none disabled:opacity-60';
const HINT = 'mt-1 pointer-coarse:hidden';

interface ListenButtonsProps {
  player: Player;
  /** Whether the bar under the playhead is marked already. */
  marked: boolean;
  onMark: (time: number) => void;
}

export function ListenButtons({ player, marked, onMark }: ListenButtonsProps) {
  const { ready, playing, at } = player;
  // Marks on the way down, so a slow click doesn't land in the next bar.
  const press = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    onMark(e.timeStamp);
  };
  return (
    <div className="flex h-[96px] shrink-0 pointer-coarse:h-[18dvh]">
      <button type="button" disabled={!ready} onClick={() => (playing ? player.pause() : player.play())} className={`${BIG} max-w-[34%] bg-navy`}>
        <b className="type-title text-[30px] leading-none">{!ready ? 'Loading' : playing ? 'Pause' : 'Play'}</b>
        <span className={HINT}>{playing ? 'Esc' : 'Space bar'}</span>
      </button>
      <button type="button" disabled={!ready} onPointerDown={press} onClick={(e) => e.detail === 0 && onMark(e.timeStamp)} className={`${BIG} bg-red`}>
        <b className="type-title text-[30px] leading-none">
          Bar {at.bar + 1} {marked ? 'is marked' : 'is wrong'}
        </b>
        <span className={HINT}>{playing ? 'Space bar, as soon as you hear it' : 'Or drag across several bars'}</span>
      </button>
    </div>
  );
}
