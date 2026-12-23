import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildExpectedChromaForBeat,
  scoreLiveChromaAgainstBeat,
  type BarTakeResult,
  type GuitarTuning,
  type SongAST,
} from '@music-core';
import { logPracticeTake } from '@/api/client.ts';
import { LiveGuitarListener } from '@/audio/liveListener.ts';
import { flattenBeats, type FlatBeat } from '@/lib/song-shape.ts';
import type { Player } from './use-player.ts';

const MATCH_THRESHOLD = 0.6;
const MIN_LOUDNESS = 0.012;
const MATCH_COOLDOWN_MS = 320;

interface WaitModeInput {
  song: SongAST;
  tuning: GuitarTuning;
  capo: number;
  player: Player;
  /** Visitors can practice, but only an account has somewhere to keep the result. */
  record: boolean;
}

export type Microphone = 'off' | 'on' | 'blocked';

export function useWaitMode({ song, tuning, capo, player, record }: WaitModeInput) {
  const [on, setOn] = useState(false);
  const [mic, setMic] = useState<Microphone>('off');
  const [attempt, setAttempt] = useState(0);
  const [lastPass, setLastPass] = useState<number | null>(null);
  const heard = useRef(new Map<number, { sum: number; count: number }>());
  const skipped = useRef(new Map<number, number>());

  const beats = useMemo(() => {
    const playable = flattenBeats(song).filter((b) => b.data.notes.some((n) => n.fret >= 0 && !n.tie));
    const { loop } = player;
    return loop ? playable.filter((b) => b.bar >= loop.from && b.bar <= loop.to) : playable;
  }, [song, player.loop]);

  const { at, seek } = player;
  const index = useMemo(() => {
    const i = beats.findIndex((b) => b.bar > at.bar || (b.bar === at.bar && b.beat >= at.beat));
    return i < 0 ? 0 : i;
  }, [beats, at]);
  const target: FlatBeat | undefined = beats[index];

  const finishPass = useCallback(() => {
    if (beats.length === 0) return;
    const from = beats[0].bar;
    const to = beats[beats.length - 1].bar;
    const results: BarTakeResult[] = [];
    for (let bar = from; bar <= to; bar++) {
      const good = heard.current.get(bar);
      const missed = skipped.current.get(bar) ?? 0;
      const played = (good?.count ?? 0) + missed;
      if (played === 0) continue;
      const accuracy = (good?.sum ?? 0) / played;
      results.push({ measureIndex: bar, accuracy, timingDriftMs: 0, pitchAccuracy: accuracy });
    }
    const anyHeard = heard.current.size > 0;
    heard.current.clear();
    skipped.current.clear();
    if (results.length === 0 || !anyHeard) return;
    const accuracy = results.reduce((sum, r) => sum + r.accuracy, 0) / results.length;
    setLastPass(accuracy);
    if (!record) return;
    void logPracticeTake(song.id, {
      mode: 'wait',
      barStart: from,
      barEnd: to,
      tempoPct: Math.round(player.speed * 100),
      accuracy,
      timingDriftMs: 0,
      barResults: results,
    }).catch(() => undefined);
  }, [beats, record, song.id, player.speed]);

  const advance = useCallback(
    (score: number | null) => {
      if (!target) return;
      if (score === null) {
        skipped.current.set(target.bar, (skipped.current.get(target.bar) ?? 0) + 1);
      } else {
        const bar = heard.current.get(target.bar) ?? { sum: 0, count: 0 };
        heard.current.set(target.bar, { sum: bar.sum + score, count: bar.count + 1 });
      }
      const next = beats[index + 1];
      if (!next) finishPass();
      const to = next ?? beats[0];
      seek({ bar: to.bar, beat: to.beat });
    },
    [target, beats, index, finishPass, seek],
  );
  const advanceRef = useRef(advance);
  advanceRef.current = advance;

  const expected = useMemo(
    () =>
      target
        ? buildExpectedChromaForBeat({ ...target.data, chord: target.data.chord ?? target.chord }, tuning.strings, capo)
        : null,
    [target, tuning, capo],
  );
  const expectedRef = useRef(expected);
  expectedRef.current = expected;

  useEffect(() => {
    if (!on) {
      setMic('off');
      return;
    }
    player.pause();
    heard.current.clear();
    skipped.current.clear();
    const listener = new LiveGuitarListener();
    let live = true;
    let lastMatch = 0;
    listener
      .start((frame) => {
        if (!live || !expectedRef.current || frame.rms < MIN_LOUDNESS) return;
        const now = performance.now();
        if (now - lastMatch < MATCH_COOLDOWN_MS) return;
        const result = scoreLiveChromaAgainstBeat(frame.chroma, expectedRef.current, MATCH_THRESHOLD);
        if (!result.matched) return;
        lastMatch = now;
        advanceRef.current(result.cosineSimilarity);
      })
      .then(() => live && setMic('on'))
      .catch(() => live && setMic('blocked'));
    return () => {
      live = false;
      listener.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, attempt]);

  return {
    on,
    toggle: () => setOn((v) => !v),
    turnOff: () => setOn(false),
    mic,
    retry: () => setAttempt((n) => n + 1),
    skip: () => advance(null),
    lastPass,
  };
}
