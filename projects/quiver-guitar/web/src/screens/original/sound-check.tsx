import type { SongAST } from '@music-core';
import { navigate, songPath } from '@/lib/router.ts';
import type { TranscriptionJob } from '@/state/transcriptions.tsx';
import { useDoubts } from '../fix/use-doubts.ts';
import { RunBar } from './run-bar.tsx';

/** What to do with a transcription once it's done: play it and mark what's wrong. */
export function SoundCheck({ song, job }: { song: SongAST; job: TranscriptionJob | undefined }) {
  const { doubts } = useDoubts(song);
  if (job?.state === 'running' || job?.state === 'waiting') return <RunBar job={job} />;
  return (
    <section aria-label="Check the transcription" className="flex min-h-[84px] shrink-0 flex-wrap items-center gap-x-6 gap-y-2 bg-navy px-6 py-2 text-white max-sm:px-[18px]">
      <b className="type-heading text-[26px]">Does it sound right?</b>
      <p className="min-w-[260px] flex-1 text-[18px] leading-snug">
        Play it and mark the bars that are wrong. The AI reads only those again.
        {doubts.size > 0 && ` It wasn’t sure of ${doubts.size === 1 ? 'one bar' : `${doubts.size} bars`}.`}
      </p>
      <button type="button" onClick={() => navigate(songPath(song.id, 'fix'))} className="btn-main">
        Fix mistakes
      </button>
    </section>
  );
}
