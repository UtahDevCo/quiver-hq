import { plural } from '@/lib/music-text.ts';
import { songPath } from '@/lib/router.ts';
import { useTranscriptions, type TranscriptionJob } from '@/state/transcriptions.tsx';
import { Link } from './link.tsx';

const LINK = 'flex min-h-12 items-center px-3 font-bold';

export function progressText(job: TranscriptionJob): string {
  if (job.state === 'waiting') return 'Waiting its turn';
  const p = job.progress;
  if (p && p.totalStrips > 0) return `${p.lines ? p.lines.split('d').length - 1 : p.completedStrips} of ${plural(p.totalStrips, 'line')} read`;
  return 'Getting the pages ready';
}

/** Sits under the red header on every screen until transcribing is done or dismissed. A song's own page shows its run in full. */
export function ProgressStrip({ except }: { except?: string }) {
  const { jobs: all, dismiss } = useTranscriptions();
  const jobs = all.filter((j) => j.songId !== except);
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
