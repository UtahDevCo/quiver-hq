import type { useCampfirePlayer } from './use-campfire-player.ts';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

interface CampfireDockProps {
  player: ReturnType<typeof useCampfirePlayer>;
  speed: number;
  onSpeed: (speed: number) => void;
  guitar: boolean;
  onGuitar: (on: boolean) => void;
  metronome: boolean;
  onMetronome: (on: boolean) => void;
}

export function CampfireDock({ player, speed, onSpeed, guitar, onGuitar, metronome, onMetronome }: CampfireDockProps) {
  const { playing, sound, toggle } = player;
  const at = SPEEDS.indexOf(speed);
  return (
    <footer data-chrome className="flex min-h-dock-touch shrink-0 flex-wrap items-stretch bg-navy text-white">
      <button
        type="button"
        onClick={toggle}
        disabled={sound === 'loading'}
        className="min-h-dock-touch min-w-28 flex-1 bg-red text-[32px] font-black [font-stretch:112%] max-sm:text-[24px]"
      >
        {sound === 'loading' ? 'Loading' : playing ? 'Pause' : 'Play'}
      </button>
      <div role="group" aria-label="Sound" className="flex max-sm:order-first max-sm:w-full">
        <SoundSwitch label="Guitar" on={guitar} off={sound === 'failed'} onChange={onGuitar} />
        <SoundSwitch label="Metronome" on={metronome} off={sound === 'failed'} onChange={onMetronome} />
      </div>
      <div role="group" aria-label="Speed" className="flex border-l-8 border-navy">
        <button type="button" aria-label="Slower" disabled={at <= 0} onClick={() => onSpeed(SPEEDS[at - 1])} className={STEP}>
          −
        </button>
        <span aria-live="polite" className="flex w-[100px] flex-col items-center justify-center leading-tight max-sm:w-[76px]">
          <b className="text-[26px] font-black">{speed}×</b>
          Speed
        </span>
        <button type="button" aria-label="Faster" disabled={at >= SPEEDS.length - 1} onClick={() => onSpeed(SPEEDS[at + 1])} className={STEP}>
          +
        </button>
      </div>
    </footer>
  );
}

const STEP = 'w-20 bg-navy-raised text-[34px] font-bold';

function SoundSwitch({ label, on, off, onChange }: { label: string; on: boolean; off: boolean; onChange: (on: boolean) => void }) {
  const lit = on && !off;
  return (
    <button
      type="button"
      aria-pressed={lit}
      disabled={off}
      onClick={() => onChange(!on)}
      className={`flex w-36 flex-col items-center justify-center border-l-8 border-navy leading-tight max-sm:min-h-14 max-sm:flex-1 max-sm:flex-row max-sm:gap-2 max-sm:border-y-4 max-sm:border-l-0 max-sm:text-base ${lit ? 'bg-blue text-navy' : 'bg-navy-raised'}`}
    >
      <b className="text-[26px] font-black max-sm:text-[18px]">{off ? 'No sound' : on ? 'On' : 'Off'}</b>
      {label}
    </button>
  );
}
