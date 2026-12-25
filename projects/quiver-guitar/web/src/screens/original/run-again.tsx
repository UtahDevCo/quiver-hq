import { useState, type FormEvent } from 'react';
import type { TranscribeRequest } from '@/api/client.ts';
import { plural } from '@/lib/music-text.ts';
import type { TranscriptionJob } from '@/state/transcriptions.tsx';

const MAX_NOTE = 500;

function readLines(job: TranscriptionJob | undefined): { read: number; total: number } {
  const lines = job?.progress?.lines ?? '';
  return { read: lines.split('d').length - 1, total: lines.length };
}

interface RunAgainProps {
  /** The run that stopped early, if there is one to carry on. */
  job: TranscriptionJob | undefined;
  onStart: (request: TranscribeRequest) => void;
}

/** Offers another go at a transcription, with a note to the AI if the player wants to add one. */
export function RunAgain({ job, onStart }: RunAgainProps) {
  const before = job?.request?.note ?? '';
  const [note, setNote] = useState(before);
  const { read, total } = readLines(job);
  const changed = note.trim() !== before.trim();
  const canCarryOn = read > 0 && !changed;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onStart({ note: note.trim(), fresh: !job });
  };
  const heading = !job ? 'Transcribe it again' : job.state === 'stopped' ? 'You stopped it' : 'Transcribing didn’t finish';
  return (
    <form onSubmit={submit} aria-label="Transcribe again" className={`shrink-0 px-6 py-5 outline-2 -outline-offset-2 outline-navy max-sm:px-[18px] ${job?.state === 'failed' ? 'bg-pink' : 'bg-white'}`}>
      <p role={job ? 'alert' : undefined} className="text-row leading-tight font-black">
        {heading}
      </p>
      {job?.error && <p className="mt-1.5 max-w-3xl leading-normal">{job.error}</p>}
      {read > 0 && (
        <p className="mt-1.5 leading-normal">
          {read} of {plural(total, 'line')} are read and kept.
          {changed && ' With a different note, every line is read again.'}
        </p>
      )}
      {!job && <p className="mt-1.5 leading-normal">The new version replaces your tab, including changes you’ve made to it.</p>}
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="min-w-[260px] flex-1 font-bold">
          Note to the AI, if it needs one
          <input
            value={note}
            maxLength={MAX_NOTE}
            onChange={(e) => setNote(e.target.value)}
            placeholder="The tab is in drop D. Ignore the handwriting."
            className="field mt-1 block w-full font-normal"
          />
        </label>
        <button type="submit" className="btn-main">
          {canCarryOn ? 'Carry on' : job ? 'Try again' : 'Transcribe'}
        </button>
        {canCarryOn && (
          <button type="button" onClick={() => onStart({ note: note.trim(), fresh: true })} className="btn-second">
            Start over
          </button>
        )}
      </div>
    </form>
  );
}
