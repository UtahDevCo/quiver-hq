import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { alignChromaDTW, interpolateBeatTimeMs, type GuitarTuning, type SongAST } from '@music-core';
import { fetchPrivateFile, uploadMedia } from '@/api/client.ts';
import { extractChromaFromAudioBuffer, LocalAudioEngine } from '@/audio/localAudio.ts';
import { beatLength, flattenBeats } from '@/lib/song-shape.ts';
import { pitchOffset } from '@/lib/music-text.ts';
import { useStored } from '@/lib/storage.ts';
import type { BeatRef } from './score-engine.ts';
import type { Player } from './use-player.ts';

interface BackingTrackInput {
  song: SongAST;
  tuning: GuitarTuning;
  capo: number;
  player: Player;
  update: (next: SongAST) => void;
}

const FRAME_MS = 200;
const DRIFT_LIMIT_SEC = 0.12;

export type BackingTrack = ReturnType<typeof useBackingTrack>;

export function useBackingTrack({ song, tuning, capo, player, update }: BackingTrackInput) {
  const engine = useRef<LocalAudioEngine | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<'loading' | 'matching' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [volume, setVolume] = useStored('backing-volume', 0.7);
  const file = song.localAudioFile;
  const shift = pitchOffset(song, tuning, capo) ?? 0;

  useEffect(() => {
    if (!file) return;
    let live = true;
    const audio = new LocalAudioEngine();
    engine.current = audio;
    setBusy('loading');
    setError(null);
    fetchPrivateFile(file.startsWith('/') ? file : `/api/media/${encodeURIComponent(file)}`)
      .then((blob) => blob.arrayBuffer())
      .then((data) => audio.loadArrayBuffer(data))
      .then(() => live && setLoaded(true))
      .catch(() => live && setError('We couldn’t load this recording. Check your connection, or add it again.'))
      .finally(() => live && setBusy(null));
    return () => {
      live = false;
      audio.dispose();
      engine.current = null;
      setLoaded(false);
    };
  }, [file]);

  useEffect(() => engine.current?.setVolume(volume), [volume, loaded]);
  useEffect(() => engine.current?.setPitchSemitones(shift), [shift, loaded]);
  useEffect(() => engine.current?.setPlaybackRate(player.speed), [player.speed, loaded]);

  const offsets = useMemo(() => {
    const byBeat = new Map<string, number>();
    let bar = -1;
    let position = 0;
    for (const b of flattenBeats(song)) {
      if (b.bar !== bar) {
        bar = b.bar;
        position = 0;
      }
      byBeat.set(`${b.bar}:${b.beat}`, position);
      position += beatLength(b.data) * song.timeSignature.denominator;
    }
    return byBeat;
  }, [song]);
  const secondsAt = useCallback(
    (at: BeatRef) => interpolateBeatTimeMs(song, at.bar, offsets.get(`${at.bar}:${at.beat}`) ?? 0) / 1000,
    [song, offsets],
  );

  const { at, playing, setTempoScale } = player;
  useEffect(() => {
    if (!loaded || song.syncPoints.length < 2) {
      setTempoScale(1);
      return;
    }
    const recorded = interpolateBeatTimeMs(song, at.bar + 1, 0) - interpolateBeatTimeMs(song, at.bar, 0);
    const written = (60000 / song.tempo) * song.timeSignature.numerator;
    setTempoScale(recorded > 0 ? Math.max(0.5, Math.min(2, written / recorded)) : 1);
  }, [loaded, song, at.bar, setTempoScale]);

  const position = useRef(at);
  position.current = at;
  useEffect(() => {
    const audio = engine.current;
    if (!loaded || !audio || !playing) return;
    audio.seek(Math.max(0, secondsAt(position.current)));
    void audio.play();
    return () => audio.pause();
  }, [loaded, playing, secondsAt]);
  useEffect(() => {
    const audio = engine.current;
    if (!loaded || !audio || !playing) return;
    const target = secondsAt(at);
    if (target >= 0 && Math.abs(audio.getCurrentTimeSec() - target) > DRIFT_LIMIT_SEC) audio.seek(target);
    // Checking once a bar keeps corrections from being heard on every note.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at.bar]);

  const add = async (picked: File) => {
    setBusy('loading');
    setError(null);
    try {
      const { filename } = await uploadMedia(picked);
      update({ ...song, localAudioFile: filename, syncPoints: [{ barIndex: 0, beatOffset: 0, timeMs: 0 }] });
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  const match = async () => {
    const buffer = engine.current?.getAudioBuffer();
    if (!buffer) return;
    setBusy('matching');
    // Lets the button show it is working before the maths starts.
    await new Promise((resolve) => setTimeout(resolve, 30));
    const points = alignChromaDTW(extractChromaFromAudioBuffer(buffer, FRAME_MS), FRAME_MS, song);
    setBusy(null);
    if (points.length === 0) setError('We couldn’t match this recording. Set where bar 1 starts instead.');
    else update({ ...song, syncPoints: points });
  };

  return {
    file,
    loaded,
    busy,
    error,
    shift,
    volume,
    setVolume,
    add,
    match,
    startSec: secondsAt({ bar: 0, beat: 0 }),
    setStart: (sec: number) => update({ ...song, syncPoints: [{ barIndex: 0, beatOffset: 0, timeMs: Math.round(sec * 1000) }] }),
    matched: song.syncPoints.length > 1,
    remove: () => update({ ...song, localAudioFile: undefined, syncPoints: [] }),
  };
}
