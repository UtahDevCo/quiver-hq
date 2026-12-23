import { useEffect, useMemo, useState } from 'react';
import { computeNextSM2State, type MeasureMastery, type PracticeQueueItem, type SongAST } from '@music-core';
import { getPracticeQueue, getSongMastery, logPracticeTake } from '@/api/client.ts';
import { barsLabel, capitalize } from '@/lib/music-text.ts';
import { songPath } from '@/lib/router.ts';
import { Link } from '@/ui/link.tsx';
import { Message } from '@/ui/message.tsx';
import type { LoopRange } from '../use-player.ts';

interface ReviewPanelProps {
  song: SongAST;
  /** What "Mark these bars" would mark: the loop, or the bar at the playhead. */
  range: LoopRange;
  speed: number;
  onPractice: (range: LoopRange) => void;
}

interface ReviewGroup extends LoopRange {
  state: MeasureMastery;
  days: number;
}

const DAY_MS = 86_400_000;
const HARD_PASSAGE = 0.5;
const GRADES = [
  { label: 'Forgot', accuracy: 0.4 },
  { label: 'Hard', accuracy: 0.82 },
  { label: 'Good', accuracy: 0.92 },
  { label: 'Easy', accuracy: 1 },
];

function daysUntil(iso: string): number {
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.max(0, Math.round((startOfDay(new Date(iso)) - startOfDay(new Date())) / DAY_MS));
}

function when(days: number): string {
  if (days === 0) return 'today';
  return days === 1 ? 'tomorrow' : `in ${days} days`;
}

/** Neighbouring bars that come back on the same day read as one passage. */
function groupBars(mastery: MeasureMastery[]): ReviewGroup[] {
  const groups: ReviewGroup[] = [];
  for (const state of [...mastery].sort((a, b) => a.measureIndex - b.measureIndex)) {
    const days = daysUntil(state.nextReviewAt);
    const last = groups[groups.length - 1];
    if (last && last.to === state.measureIndex - 1 && last.days === days) last.to = state.measureIndex;
    else groups.push({ from: state.measureIndex, to: state.measureIndex, state, days });
  }
  return groups.sort((a, b) => a.days - b.days || a.from - b.from);
}

export function ReviewPanel({ song, range, speed, onPractice }: ReviewPanelProps) {
  const [mastery, setMastery] = useState<MeasureMastery[] | null>(null);
  const [elsewhere, setElsewhere] = useState<PracticeQueueItem[]>([]);
  const [picked, setPicked] = useState<LoopRange | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    getSongMastery(song.id)
      .then((r) => live && setMastery(r.mastery ?? []))
      .catch((e: Error) => live && setError(e.message));
    getPracticeQueue()
      .then((q) => live && setElsewhere((q.items ?? []).filter((i) => i.songId !== song.id).slice(0, 5)))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [song.id]);

  const groups = useMemo(() => groupBars(mastery ?? []), [mastery]);
  const current = groups.find((g) => picked && g.from === picked.from) ?? groups[0];

  const log = async (bars: LoopRange, accuracy: number) => {
    setError(null);
    try {
      const result = await logPracticeTake(song.id, {
        mode: 'listen',
        barStart: bars.from,
        barEnd: bars.to,
        tempoPct: Math.round(speed * 100),
        accuracy,
        timingDriftMs: 0,
      });
      setMastery(result.mastery ?? []);
      setPicked(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const mark = () => void log(range, HARD_PASSAGE);

  if (!mastery && !error) return <p>Loading</p>;
  return (
    <>
      {error && (
        <div className="mb-4">
          <Message title="That didn’t save">{error}</Message>
        </div>
      )}
      {groups.length === 0 ? (
        <Message kind="empty" title="Nothing to review today" action="Mark these bars" onAction={mark}>
          Mark a hard passage while you play and we’ll bring it back at the right time.
        </Message>
      ) : (
        <>
          {groups.map((g) => (
            <button
              key={g.from}
              type="button"
              aria-pressed={g === current}
              onClick={() => {
                setPicked(g);
                onPractice(g);
              }}
              className="flex min-h-[60px] w-full flex-col justify-center border-t-2 border-navy text-left"
            >
              <b className="text-[19px] leading-tight font-extrabold">{capitalize(barsLabel(g.from, g.to))}</b>
              <span>Due {when(g.days)}</span>
            </button>
          ))}
          {current && (
            <div className="mt-3 bg-white p-4">
              <p className="mb-2.5 text-[19px] font-extrabold">How did {barsLabel(current.from, current.to)} go?</p>
              <div className="grid grid-cols-2 gap-1">
                {GRADES.map((g) => {
                  const next = computeNextSM2State(current.state, song.id, current.from, g.accuracy, song.tempo * speed);
                  return (
                    <button key={g.label} type="button" onClick={() => void log(current, g.accuracy)} className="min-h-14 bg-blue leading-tight">
                      <b className="block font-extrabold">{g.label}</b>
                      {capitalize(when(next.intervalDays))}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <button type="button" onClick={mark} className="btn-second mt-3 w-full">
            Mark {barsLabel(range.from, range.to)}
          </button>
        </>
      )}
      {elsewhere.length > 0 && (
        <section className="mt-6">
          <h3 className="mb-2 text-row font-black">In your other songs</h3>
          {elsewhere.map((i) => (
            <Link
              key={`${i.songId}:${i.barStart}`}
              href={songPath(i.songId)}
              className="flex min-h-[60px] flex-col justify-center border-t-2 border-navy"
            >
              <b className="font-extrabold">{i.songTitle}</b>
              <span>{capitalize(barsLabel(i.barStart, i.barEnd))}</span>
            </Link>
          ))}
        </section>
      )}
    </>
  );
}
