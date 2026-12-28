import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { SongAST } from '@music-core';
import { attachSongPdf, removeSongPdf, type TranscribeRequest } from '@/api/client.ts';
import { dollars, plural } from '@/lib/music-text.ts';
import { openAccount, songPath } from '@/lib/router.ts';
import { barCount } from '@/lib/song-shape.ts';
import type { SongDocument } from '@/state/song-document.ts';
import { useTranscriptions } from '@/state/transcriptions.tsx';
import { useAiModel } from '@/state/use-ai-model.ts';
import { ScoreView } from '@/studio/score-view.tsx';
import { usePlayer } from '@/studio/use-player.ts';
import { useRenameOpen } from '@/state/use-rename.ts';
import { HeaderBar } from '@/ui/header-bar.tsx';
import { Message } from '@/ui/message.tsx';
import { ModelPicker } from '@/ui/model-picker.tsx';
import { NameForm } from '@/ui/name-form.tsx';
import { ProgressStrip } from '@/ui/progress-strip.tsx';
import { CheckBar } from './original/check-bar.tsx';
import { PastRuns } from './original/past-runs.tsx';
import { RunAgain } from './original/run-again.tsx';
import { useChecks, type Check } from './original/use-checks.ts';
import { useOriginalPdf } from './original/use-original-pdf.ts';

const TOOL = 'min-h-12 shrink-0 px-4 font-bold';

export function OriginalScreen({ doc, song }: { doc: SongDocument; song: SongAST }) {
  const pdf = useOriginalPdf(song.id);
  const ai = useAiModel();
  const { jobFor, enqueue } = useTranscriptions();
  const checks = useChecks(song, doc);
  const job = jobFor(song.id);
  const busy = job?.state === 'running' || job?.state === 'waiting';
  const [pdfOnly, setPdfOnly] = useState(false);
  const [runsOpen, setRunsOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [naming, setNaming] = useState(false);
  const rename = useRenameOpen(doc);
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const runsButton = useRef<HTMLButtonElement>(null);
  const written = barCount(song) > 0;

  const wasBusy = useRef(busy);
  const { reload } = doc;
  useEffect(() => {
    if (wasBusy.current && job?.state === 'done') void reload();
    wasBusy.current = busy;
  }, [busy, job?.state, reload]);

  const closeRuns = () => {
    setRunsOpen(false);
    runsButton.current?.focus();
  };
  const run = async (action: () => Promise<void>) => {
    setProblem(null);
    try {
      await action();
    } catch (e) {
      setProblem((e as Error).message);
    }
  };
  const choose = (file: File) =>
    run(async () => {
      await doc.flush();
      doc.replace(await attachSongPdf(song.id, file));
      pdf.reload();
    });
  const remove = () => {
    if (!confirming) return setConfirming(true);
    setConfirming(false);
    void run(async () => {
      await doc.flush();
      doc.replace(await removeSongPdf(song.id));
      pdf.reload();
    });
  };
  const transcribe = (request: TranscribeRequest = {}) => {
    if (!ai.hasKey) return openAccount();
    setAsking(false);
    void run(async () => {
      await doc.flush();
      enqueue([{ songId: song.id, title: song.title, request }]);
    });
  };
  const unfinished = job?.state === 'failed' || job?.state === 'stopped' ? job : undefined;
  return (
    <div
      className="flex h-dvh flex-col overflow-hidden max-sm:h-auto max-sm:min-h-dvh max-sm:overflow-visible"
      onKeyDown={(e) => e.key === 'Escape' && runsOpen && closeRuns()}
    >
      <HeaderBar back={written ? { href: songPath(song.id), label: 'Score' } : { href: '/', label: 'Songs' }} title={song.title}>
        <span className="text-[18px] max-sm:hidden">Original PDF</span>
        <button type="button" aria-expanded={naming} onClick={() => setNaming(!naming)} className="ml-auto min-h-12 font-semibold">
          Edit name
        </button>
      </HeaderBar>
      {naming && (
        <section aria-label="Song and artist" className="shrink-0 bg-blue px-6 py-4 max-sm:px-4">
          <NameForm wide song={song} onSave={(names) => rename(song.id, names)} onClose={() => setNaming(false)} />
        </section>
      )}
      {!busy && <ProgressStrip except={unfinished && song.id} />}
      {pdf.state === 'ready' && (
        <section aria-label="PDF tools" className="flex min-h-[60px] shrink-0 flex-wrap items-center gap-x-2 bg-blue px-6 max-sm:px-2">
          {written && (
            <>
              <button type="button" aria-pressed={!pdfOnly} onClick={() => setPdfOnly(false)} className={`${TOOL} ${pdfOnly ? '' : 'bg-navy text-white'}`}>
                Side by side
              </button>
              <button type="button" aria-pressed={pdfOnly} onClick={() => setPdfOnly(true)} className={`${TOOL} ${pdfOnly ? 'bg-navy text-white' : ''}`}>
                PDF only
              </button>
            </>
          )}
          <a href={pdf.url!} download={pdf.filename} className={`${TOOL} flex items-center`}>
            Download
          </a>
          <button type="button" disabled={busy} onClick={remove} onBlur={() => setConfirming(false)} className={TOOL}>
            {confirming ? 'Remove it for good' : 'Remove PDF'}
          </button>
          <span className="flex-1" />
          <button ref={runsButton} type="button" aria-expanded={runsOpen} onClick={() => setRunsOpen(!runsOpen)} className={TOOL}>
            Past runs
          </button>
          <ModelPicker ai={ai} />
          {ai.choices.length > 0 && (
            <>
              <span className="px-1.5">
                {plural(pdf.pages, 'page')}, {dollars(ai.costFor(pdf.pages))}
              </span>
              {!unfinished && <button type="button" disabled={busy || !ai.hasKey} aria-expanded={written ? asking : undefined} onClick={() => (written ? setAsking(!asking) : transcribe())} className="btn-second min-h-12">
                {busy ? 'Transcribing' : written ? 'Transcribe again' : 'Transcribe'}
              </button>}
            </>
          )}
        </section>
      )}
      {(problem ?? ai.error ?? doc.saveError) && <Message title="That didn’t work">{problem ?? ai.error ?? doc.saveError}</Message>}
      {pdf.state === 'ready' && !busy && (unfinished || asking) && <RunAgain key={unfinished ? 'unfinished' : 'again'} job={unfinished} onStart={transcribe} />}
      <div className="flex min-h-0 flex-1 max-lg:flex-col">
        {pdf.state === 'loading' && <p role="status" className="p-6">Loading</p>}
        {pdf.state === 'failed' && (
          <div className="max-w-xl p-6">
            <Message title="The PDF didn’t load" action="Try again" onAction={pdf.reload}>
              Check your connection, then try again.
            </Message>
          </div>
        )}
        {pdf.state === 'none' && <NoPdf onChoose={(f) => void choose(f)} />}
        {pdf.state === 'ready' && (
          <>
            <section aria-label="Printed page" className="min-h-0 min-w-0 flex-1 bg-pdf max-sm:min-h-[60vh]">
              <iframe title={`${song.title}, original PDF`} src={`${pdf.url}#toolbar=0&navpanes=0&view=FitH`} className="block size-full max-sm:h-[60vh]" />
            </section>
            {written && !pdfOnly && <YourTab song={song} check={checks.current} />}
          </>
        )}
        {runsOpen && <PastRuns songId={song.id} onClose={closeRuns} />}
      </div>
      {pdf.state === 'ready' && (written || busy) && <CheckBar songId={song.id} checks={checks} job={job} />}
    </div>
  );
}

function NoPdf({ onChoose }: { onChoose: (file: File) => void }): ReactNode {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="max-w-2xl p-8 max-sm:p-[18px]">
      <h2 className="type-heading text-page">No original PDF for this song</h2>
      <p className="mt-2 mb-5 text-[18px] leading-normal">
        Add one to check this version against the printed page, or to have it transcribed again. Only you can see it, even if you share the song.
      </p>
      <button type="button" onClick={() => input.current?.click()} className="btn-main">
        Choose a PDF
      </button>
      <input
        ref={input}
        type="file"
        accept=".pdf,application/pdf"
        aria-label="PDF file"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onChoose(file);
        }}
      />
    </div>
  );
}

function YourTab({ song, check }: { song: SongAST; check: Check | null }) {
  const player = usePlayer({
    song,
    tuning: song.tuning,
    capo: song.capo,
    view: 'tab',
    showRhythm: false,
    concertNames: false,
    hideNumbers: false,
    barsPerRow: 2,
    start: { bar: 0, beat: 0 },
  });
  const { seek } = player;
  useEffect(() => {
    if (check) seek({ bar: check.bar, beat: check.beat });
  }, [check?.id, seek]);
  return (
    <section aria-label="Your tab" className="relative min-h-0 min-w-0 flex-1 max-sm:min-h-[60vh]">
      <ScoreView
        player={player}
        hidden={false}
        selection={check?.note ? { bar: check.bar, beat: check.beat, string: check.note.string } : null}
        outline={check && !check.note ? { from: check.bar, to: check.bar } : null}
        chordNames={[]}
        onPickNote={seek}
        onPickChord={(_, at) => seek(at)}
      />
    </section>
  );
}
