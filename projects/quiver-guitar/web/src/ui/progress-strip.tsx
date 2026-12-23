import { songPath } from '@/lib/router.ts';
import { useTranscriptions, type TranscriptionJob } from '@/state/transcriptions.tsx';
import { Link } from './link.tsx';

const LINK = 'flex min-h-12 items-center px-3 font-bold';

export function progressText(job: TranscriptionJob): string {
  if (job.state === 'waiting') return 'Waiting its turn';
  const p = job.progress;
  if (p && p.totalStrips > 0) return `Line ${Math.min(p.completedStrips + 1, p.totalStrips)} of ${p.totalStrips}`;
  return 'Getting the pages ready';
}

/** Sits under the red header on every screen until transcribing is done or dismissed. */
export function ProgressStrip() {
  const { jobs, dismiss } = useTranscriptions();
  const active = jobs.find((j) => j.state === 'running') ?? jobs.find((j) => j.state === 'waiting');
  const settled = jobs.filter((j) => j.state === 'done' || j.state === 'failed');
  const waiting = jobs.filter((j) => j.state === 'waiting' && j !== active).length;
  if (jobs.length === 0) return null;
  return (
    <div data-chrome role="status" className="shrink-0 bg-navy text-white">
      {active && (
        <div className="flex min-h-12 flex-wrap items-center gap-x-6 px-6">
          <b className="font-extrabold">Transcribing {active.title}</b>
          <span>{progressText(active)}</span>
          <span aria-hidden className="h-2 min-w-32 flex-1 bg-navy-track">
            <span className="block h-2 bg-blue" style={{ width: `${active.progress?.percent ?? 0}%` }} />
          </span>
          {waiting > 0 && <span>{waiting} more after this</span>}
          <Link href={songPath(active.songId, 'original')} className={LINK}>
            View
          </Link>
        </div>
      )}
      {settled.map((job) => (
        <div key={job.songId} className="flex min-h-12 flex-wrap items-center gap-x-6 px-6">
          <b className="font-extrabold">
            {job.state === 'done' ? `${job.title} is ready` : `${job.title} didn’t finish`}
          </b>
          {job.state === 'failed' && <span className="min-w-0 flex-1 truncate">{job.error}</span>}
          <Link href={songPath(job.songId, 'original')} className={`${LINK} ml-auto`} onClick={() => dismiss(job.songId)}>
            {job.state === 'done' ? 'Check notes' : 'Open it'}
          </Link>
          <button type="button" className={LINK} onClick={() => dismiss(job.songId)}>
            Dismiss
          </button>
        </div>
      ))}
    </div>
  );
}
