import { useMemo } from 'react';
import { Pause, Play } from 'lucide-react';
import { barGroups } from '@/lib/song-shape.ts';
import { capitalize, barsLabel } from '@/lib/music-text.ts';
import type { SongAST } from '@music-core';
import type { Player } from './use-player.ts';

export type Task = 'practice' | 'chords' | 'write' | 'share';

export const TASKS: Array<{ id: Task; label: string }> = [
  { id: 'practice', label: 'Practice' },
  { id: 'chords', label: 'Chords' },
  { id: 'write', label: 'Write' },
  { id: 'share', label: 'Share' },
];

interface DockProps {
  song: SongAST;
  player: Player;
  onPlay: () => void;
  waiting: boolean;
  tasks: Task[];
  task: Task | null;
  onTask: (task: Task) => void;
  focus: boolean;
  onLeaveFocus: () => void;
}

export function Dock({ song, player, onPlay, waiting, tasks, task, onTask, focus, onLeaveFocus }: DockProps) {
  return (
    <footer data-chrome className="flex min-h-dock shrink-0 items-stretch bg-navy text-white max-lg:flex-wrap">
      <PlayButton player={player} waiting={waiting} onPlay={onPlay} />
      <BarMap song={song} player={player} />
      <SpeedControl song={song} player={player} />
      <LoopControl player={player} />
      {focus ? (
        <button type="button" onClick={onLeaveFocus} className="shrink-0 bg-blue px-6 text-[18px] font-extrabold text-navy">
          Leave focus
        </button>
      ) : (
        <div role="group" aria-label="Tasks" className="flex shrink-0 border-l-2 border-navy-track max-lg:w-full max-lg:border-t-2 max-lg:border-l-0">
          {TASKS.filter((t) => tasks.includes(t.id)).map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={task === t.id}
              onClick={() => onTask(t.id)}
              className={`px-[18px] text-[18px] font-extrabold max-lg:min-h-14 max-lg:flex-1 ${task === t.id ? 'bg-blue text-navy' : ''}`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}
    </footer>
  );
}

function PlayButton({ player, waiting, onPlay }: { player: Player; waiting: boolean; onPlay: () => void }) {
  const Icon = player.playing ? Pause : Play;
  return (
    <button
      type="button"
      onClick={onPlay}
      disabled={!player.ready && !waiting}
      className="flex min-h-dock w-[148px] shrink-0 items-center justify-center gap-2.5 bg-red text-[22px] font-black [font-stretch:112%]"
    >
      {!waiting && <Icon aria-hidden className="size-6" fill="currentColor" strokeWidth={1} />}
      {waiting ? 'Skip note' : player.playing ? 'Pause' : 'Play'}
    </button>
  );
}

function BarMap({ song, player }: { song: SongAST; player: Player }) {
  const groups = useMemo(() => barGroups(song), [song]);
  const { at, loop, seek } = player;
  return (
    <div role="group" aria-label="Bars" className="flex min-w-[300px] flex-1 max-lg:min-w-[180px] items-center gap-0.5 overflow-x-auto px-4 no-scrollbar">
      {groups.map((g) => {
        const current = at.bar >= g.from && at.bar <= g.to;
        const looped = loop !== null && g.to >= loop.from && g.from <= loop.to;
        const tone = current ? 'bg-white text-navy' : looped ? 'bg-red' : 'bg-navy-raised';
        return (
          <button
            key={g.from}
            type="button"
            ref={current ? keepVisible : undefined}
            aria-label={capitalize(/^\d/.test(g.label) ? barsLabel(g.from, g.to) : `${g.label}, ${barsLabel(g.from, g.to)}`)}
            aria-current={current || undefined}
            onClick={() => seek({ bar: g.from, beat: 0 })}
            className={`h-11 min-w-max flex-1 shrink-0 basis-11 px-1.5 font-bold whitespace-nowrap ${tone}`}
          >
            {g.label.replace(/^(\d+) to .*/, '$1')}
          </button>
        );
      })}
    </div>
  );
}

function keepVisible(el: HTMLElement | null) {
  el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function SpeedControl({ song, player }: { song: SongAST; player: Player }) {
  return (
    <label className="flex shrink-0 items-center gap-3 px-3.5 font-semibold">
      <input
        type="range"
        aria-label="Speed"
        aria-valuetext={`${player.bpm} beats per minute`}
        min={Math.round(song.tempo * 0.4)}
        max={Math.round(song.tempo * 1.5)}
        value={player.bpm}
        onChange={(e) => player.setBpm(Number(e.target.value))}
        className="on-navy h-11 w-[104px]"
      />
      <span className="min-w-[4.6em] tabular-nums">{player.bpm} BPM</span>
    </label>
  );
}

function LoopControl({ player }: { player: Player }) {
  const { loop, setLoop, at, total } = player;
  const bars = Array.from({ length: total }, (_, i) => i);
  const select = 'h-11 border-2 border-navy bg-white pl-2 font-bold text-navy';
  return (
    <div className={`flex shrink-0 items-center gap-2 pr-3.5 ${loop ? 'bg-white text-navy' : ''}`}>
      <button
        type="button"
        aria-pressed={loop !== null}
        onClick={() => setLoop(loop ? null : { from: at.bar, to: Math.min(total - 1, at.bar + 3) })}
        className="h-full px-3.5 font-bold"
      >
        Loop
      </button>
      {loop && (
        <>
          <select
            aria-label="Loop from bar"
            value={loop.from}
            onChange={(e) => {
              const from = Number(e.target.value);
              setLoop({ from, to: Math.max(from, loop.to) });
            }}
            className={select}
          >
            {bars.map((b) => (
              <option key={b} value={b}>
                {b + 1}
              </option>
            ))}
          </select>
          to
          <select
            aria-label="Loop to bar"
            value={loop.to}
            onChange={(e) => setLoop({ from: loop.from, to: Number(e.target.value) })}
            className={select}
          >
            {bars.slice(loop.from).map((b) => (
              <option key={b} value={b}>
                {b + 1}
              </option>
            ))}
          </select>
        </>
      )}
    </div>
  );
}
