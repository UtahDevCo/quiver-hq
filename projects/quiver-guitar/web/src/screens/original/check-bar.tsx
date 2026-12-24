import { useEffect, useState, type FormEvent } from 'react';
import { plural } from '@/lib/music-text.ts';
import { navigate, songPath } from '@/lib/router.ts';
import { progressText } from '@/ui/progress-strip.tsx';
import type { TranscriptionJob } from '@/state/transcriptions.tsx';
import type { Checks } from './use-checks.ts';

const BAR = 'flex min-h-[84px] shrink-0 flex-wrap items-center gap-x-6 gap-y-2 bg-navy px-6 py-2 text-white max-sm:px-[18px]';
const HEADING = 'type-heading text-[26px]';

interface CheckBarProps {
  songId: string;
  checks: Checks;
  job: TranscriptionJob | undefined;
}

export function CheckBar({ songId, checks, job }: CheckBarProps) {
  if (job?.state === 'running' || job?.state === 'waiting') {
    return (
      <section aria-label="Transcribing" role="status" className={BAR}>
        <b className={HEADING}>Transcribing</b>
        <span>{progressText(job)}. You can keep playing while this runs.</span>
        <span aria-hidden className="h-3 min-w-40 flex-1 bg-navy-track">
          <span className="block h-3 bg-blue" style={{ width: `${job.progress?.percent ?? 0}%` }} />
        </span>
      </section>
    );
  }
  if (!checks.current) {
    if (!checks.transcribed) return null;
    return (
      <section aria-label="Check the transcription" className={BAR}>
        <b className={HEADING}>{checks.anyPassed ? 'Every note checked' : 'No problems found'}</b>
        {!checks.anyPassed && <span>The note lengths add up, and the tab matches the staff.</span>}
        <button type="button" onClick={() => navigate(songPath(songId))} className="btn-main ml-auto">
          Play it
        </button>
      </section>
    );
  }
  return <CurrentCheck key={checks.current.id} checks={checks} />;
}

function CurrentCheck({ checks }: { checks: Checks }) {
  const { note, bar, beat, reason, accept } = checks.current!;
  const [fret, setFret] = useState(String(note?.suggested ?? note?.fret ?? ''));
  useEffect(() => setFret(String(note?.fret ?? '')), [note?.fret]);
  const value = Number(fret);
  const valid = fret !== '' && Number.isInteger(value) && value >= 0 && value <= 22;
  const changed = note !== undefined && valid && value !== note.fret;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (changed) checks.saveFret(value);
    else checks.pass();
  };
  return (
    <form onSubmit={submit} aria-label="Check the transcription" className={BAR}>
      <b className={HEADING}>
        {plural(checks.count, note ? 'note' : 'spot')} to check
      </b>
      <p role="status" className="min-w-[260px] flex-1 text-[18px] leading-snug">
        Bar {bar + 1}, beat {beat + 1}.<br />
        {reason}
      </p>
      {note && (
        <label className="flex items-center gap-2.5 font-bold">
          Correct fret
          <input
            type="number"
            min={0}
            max={22}
            value={fret}
            onChange={(e) => setFret(e.target.value)}
            className="field w-[76px] text-[20px] font-extrabold"
          />
        </label>
      )}
      <button type="submit" disabled={note !== undefined && !valid} className="btn-main">
        {changed ? `Save fret ${value}` : accept}
      </button>
      <button type="button" onClick={checks.skip} className="min-h-[52px] px-3 font-bold">
        Skip
      </button>
    </form>
  );
}
