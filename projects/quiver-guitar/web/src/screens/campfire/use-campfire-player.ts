import { useEffect, useMemo, useState } from 'react';
import type { GuitarTuning, SongAST } from '@music-core';
import { sungBarCount } from '@/lib/song-shape.ts';
import { sungSong } from '@/lib/sung-song.ts';
import { useWakeLock } from '@/state/use-wake-lock.ts';
import { usePlayer } from '@/studio/use-player.ts';

const START = { bar: 0, beat: 0 };
const GIVE_UP_MS = 20_000;

interface CampfirePlayerInput {
  song: SongAST;
  tuning: GuitarTuning;
  capo: number;
  speed: number;
  guitar: boolean;
  metronome: boolean;
}

/** Moves through the bars as they're sung, to the guitar, to a metronome, or in silence. */
export function useCampfirePlayer({ song, tuning, capo, speed, guitar, metronome }: CampfirePlayerInput) {
  const wanted = guitar || metronome;
  // The sound is a download of a few megabytes, so it waits until someone asks for it. Then it stays.
  const [loads, setLoads] = useState(wanted && navigator.onLine);
  const [failed, setFailed] = useState(!navigator.onLine);
  useEffect(() => {
    if (wanted && !failed) setLoads(true);
  }, [wanted, failed]);

  const music = useMemo(() => sungSong(song, tuning), [song, tuning]);
  const player = usePlayer({
    song: music, tuning, capo, view: 'tab', showRhythm: false, concertNames: false, hideNumbers: false, barsPerRow: 4, start: START,
  });
  const { ready, setSpeed, setMetronome, setGuitar } = player;
  useEffect(() => setSpeed(speed), [speed, setSpeed]);
  useEffect(() => setMetronome(metronome), [metronome, setMetronome]);
  useEffect(() => setGuitar(guitar), [guitar, setGuitar]);
  useEffect(() => {
    if (!loads || ready) return;
    const timer = setTimeout(() => {
      setFailed(true);
      setLoads(false);
    }, GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [loads, ready]);

  const total = sungBarCount(song);
  const quiet = useQuietClock(song, speed, total);
  const bar = loads && ready ? player.at.bar : quiet.bar;
  const playing = loads ? player.playing : quiet.running;
  useWakeLock(playing);

  // Someone who was following along in silence carries on from the same bar.
  useEffect(() => {
    if (loads) quiet.setRunning(false);
  }, [loads]);
  useEffect(() => {
    if (ready) player.seek({ bar: quiet.bar, beat: 0 });
  }, [ready]);

  const seek = (next: number) => {
    quiet.setBar(next);
    if (loads && ready) player.seek({ bar: next, beat: 0 });
  };
  const toggle = () => {
    if (!playing && bar >= total - 1) seek(0);
    if (!loads) quiet.setRunning(!quiet.running);
    else if (playing) player.pause();
    else player.play();
  };
  const sound: 'ready' | 'loading' | 'failed' = failed ? 'failed' : loads && !ready ? 'loading' : 'ready';
  return { bar, playing, seek, toggle, sound, hostRef: loads ? player.hostRef : null };
}

/** Counts bars at the song's tempo without making a sound, which also works offline. */
function useQuietClock(song: SongAST, speed: number, total: number) {
  const [bar, setBar] = useState(0);
  const [running, setRunning] = useState(false);
  const { numerator, denominator } = song.timeSignature;
  const barMs = ((60000 / song.tempo) * numerator * 4) / denominator / speed;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setBar((b) => Math.min(total - 1, b + 1)), barMs);
    return () => clearInterval(timer);
  }, [running, barMs, total]);
  useEffect(() => {
    if (running && bar >= total - 1) setRunning(false);
  }, [running, bar, total]);
  return { bar, setBar, running, setRunning };
}
