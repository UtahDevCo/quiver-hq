import { useState } from 'react';
import { plural } from '@/lib/music-text.ts';
import { useNow } from '@/lib/use-now.ts';
import { useTranscriptions, type TranscriptionJob } from '@/state/transcriptions.tsx';
import { progressText } from '@/ui/progress-strip.tsx';

const FILL: Record<string, string> = {
  '.': 'bg-navy-track',
  r: 'bg-blue',
  w: 'bg-pink',
  d: 'bg-white',
  x: 'bg-red',
};

function elapsed(from: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(from)) / 1000));
  return seconds < 60 ? plural(seconds, 'second') : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

function doing(job: TranscriptionJob, now: number): string {
  const p = job.progress;
  if (job.state === 'waiting' || !p?.lines) return 'You can keep playing while this runs.';
  const count = (letter: string) => p.lines!.split(letter).length - 1;
  const reading = count('r');
  const paused = count('w');
  if (paused > 0 && p.retryAt) {
    const seconds = Math.ceil((Date.parse(p.retryAt) - now) / 1000);
    const again = seconds > 0 ? `Asking again in ${plural(seconds, 'second')}` : 'Asking again now';
    return `The AI service is busy. ${again}${reading > 0 ? `, and reading ${plural(reading, 'line')} meanwhile` : ''}.`;
  }
  if (reading === 0) return 'Putting the lines together.';
  return `Reading ${plural(reading, 'line')} now. You can keep playing while this runs.`;
}

/** What a run is doing, one block for each line of music. */
export function RunBar({ job }: { job: TranscriptionJob }) {
  const { stop } = useTranscriptions();
  const now = useNow();
  const [stopping, setStopping] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const press = () => {
    setStopping(true);
    setProblem(null);
    stop(job.songId).catch((e: Error) => {
      setProblem(e.message);
      setStopping(false);
    });
  };
  return (
    <section aria-label="Transcribing" className="flex min-h-[84px] shrink-0 flex-wrap items-center gap-x-6 gap-y-2.5 bg-navy px-6 py-3 text-white max-sm:px-[18px]">
      <div className="min-w-[260px] flex-1">
        <p className="flex flex-wrap items-baseline gap-x-4">
          <b role="status" className="type-heading text-[26px]">
            {progressText(job)}
          </b>
          {job.state === 'running' && job.progress?.startedAt && <span>{elapsed(job.progress.startedAt, now)}</span>}
        </p>
        <p className="leading-snug">{problem ?? doing(job, now)}</p>
        {job.progress?.lines && (
          <div aria-hidden className="mt-2 flex gap-1">
            {[...job.progress.lines].map((state, i) => (
              <span key={i} className={`h-3 max-w-16 flex-1 ${FILL[state] ?? FILL['.']}`} />
            ))}
          </div>
        )}
      </div>
      <button type="button" disabled={stopping} onClick={press} className="btn-main">
        {stopping ? 'Stopping' : 'Stop'}
      </button>
    </section>
  );
}
