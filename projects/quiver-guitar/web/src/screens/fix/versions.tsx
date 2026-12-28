import { useEffect, useMemo, useState } from 'react';
import type { Measure, SongAST } from '@music-core';
import { comparison } from '@/lib/fix-bars.ts';
import { ScoreView } from '@/studio/score-view.tsx';
import { usePlayer } from '@/studio/use-player.ts';

const NONE: string[] = [];

/** The bar as it is now and as it was read again, drawn from one small score so each can be heard on its own. */
export function Versions({ song, old, reading, phone }: { song: SongAST; old: Measure; reading?: Measure; phone: boolean }) {
  const tiny = useMemo(() => comparison(song, reading ? [old, reading] : [old]), [song, old, reading]);
  const start = useMemo(() => ({ bar: 0, beat: 0 }), []);
  const stacked = phone && reading !== undefined;
  const player = usePlayer({
    song: tiny, tuning: song.tuning, capo: song.capo, view: 'score', showRhythm: false, concertNames: false, hideNumbers: false, barsPerRow: reading && !stacked ? 2 : 1, start,
  });
  const { playing, ready, setLoop, play, pause } = player;
  const [hearing, setHearing] = useState<number | null>(null);
  useEffect(() => {
    if (hearing === null) return;
    setLoop({ from: hearing, to: hearing });
    play();
  }, [hearing, setLoop, play]);
  const hear = (version: number) => {
    if (playing && hearing === version) {
      pause();
      return setHearing(null);
    }
    if (hearing === version) return play();
    setHearing(version);
  };
  const names = reading ? ['Now', 'Read again'] : ['Now'];
  return (
    <div className="min-w-0">
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${names.length}, 1fr)` }}>
        {names.map((name, i) => {
          const on = playing && hearing === i;
          return (
            <button key={name} type="button" disabled={!ready} aria-pressed={on} onClick={() => hear(i)} className={`min-h-12 px-3 text-left font-extrabold outline-2 -outline-offset-2 outline-navy ${on ? 'bg-navy text-white' : 'bg-white'}`}>
              {name} <span className="font-medium">{on ? 'Stop' : 'Listen'}</span>
            </button>
          );
        })}
      </div>
      <div className={`relative mt-2 ${stacked ? 'h-[430px]' : 'h-[230px]'}`}>
        <ScoreView player={player} hidden={false} selection={null} outline={null} chordNames={NONE} onPickNote={() => undefined} onPickChord={() => undefined} onPickRange={() => undefined} />
      </div>
    </div>
  );
}
