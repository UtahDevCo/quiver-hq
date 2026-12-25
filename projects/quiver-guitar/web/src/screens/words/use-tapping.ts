import { useEffect, useMemo, useRef, useState } from 'react';
import { beatForTap, liftFrom, type Tap } from '@/lib/place-words.ts';
import type { WordDraftState } from '@/state/use-word-draft.ts';
import type { Player } from '@/studio/use-player.ts';

/** Puts one syllable on the music for each tap. */
export function useTapping(draft: WordDraftState, player: Player) {
  const { syllables, taps, setTaps } = draft;
  const { engine, layout, playing } = player;
  const starts = useMemo(() => engine?.beatStarts() ?? [], [engine, layout]);
  const [verse, setVerse] = useState(taps.at(-1)?.verse ?? 0);
  const [lifted, setLifted] = useState<Tap[] | null>(null);
  // Two quick taps can both arrive before the screen is drawn again.
  const latest = useRef(taps);
  latest.current = taps;
  const runUp = useRef(true);

  useEffect(() => engine?.setCountIn(true), [engine]);

  const change = (next: Tap[], undone: Tap[] | null = null) => {
    latest.current = next;
    setTaps(next);
    setLifted(undone);
  };
  const goTo = (bar: number) => {
    runUp.current = true;
    player.seek({ bar: Math.max(0, bar), beat: 0 });
  };

  const tap = (time: number) => {
    if (!playing) return player.play();
    const now = latest.current;
    if (!engine || now.length >= syllables.length) return;
    const last = now.at(-1);
    const at = beatForTap(starts, engine.tickAt(time), last?.verse === verse ? last : undefined, runUp.current);
    if (!at) return;
    runUp.current = false;
    change([...now, { bar: at.bar, beat: at.beat, verse }]);
  };
  const undo = () => {
    const now = latest.current;
    const last = now.at(-1);
    if (!last) return;
    change(now.slice(0, -1));
    setVerse(last.verse);
    // While the music runs, a bar's run-up gives time to come back in.
    goTo(playing ? last.bar - 1 : last.bar);
  };
  const redoFrom = (bar: number) => {
    const now = latest.current;
    const next = liftFrom(now, bar, verse);
    if (next.length < now.length) change(next, now);
    goTo(bar);
  };
  const startOver = () => {
    const now = latest.current;
    player.pause();
    change([], now);
    setVerse(0);
    goTo(0);
  };
  const putBack = () => {
    if (!lifted) return;
    const last = lifted.at(-1)!;
    change(lifted);
    setVerse(last.verse);
    goTo(last.bar);
  };
  const nextVerse = () => {
    player.pause();
    setVerse(verse + 1);
    goTo(latest.current[0]?.bar ?? 0);
    player.play();
  };

  const verseStarted = taps.some((t) => t.verse === verse);
  return {
    verse,
    next: taps.length,
    finished: taps.length >= syllables.length,
    /** The next time through can only start once this one has some words. */
    canStartVerse: verseStarted && taps.length < syllables.length,
    liftedCount: lifted ? lifted.length - taps.length : 0,
    tap, undo, redoFrom, startOver, putBack, nextVerse,
  };
}

export type Tapping = ReturnType<typeof useTapping>;
