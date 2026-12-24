import { useRef, useState, type DragEvent } from 'react';
import { plural } from '@/lib/music-text.ts';
import { Message } from '@/ui/message.tsx';
import { ACCEPT, type SongImport } from './use-import.ts';

export function ChooseFile({ flow }: { flow: SongImport }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const reading = flow.step.name === 'reading' ? flow.step : null;
  const uploading = reading?.sent !== undefined && reading.sent < 1;
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const file = e.dataTransfer.files[0];
    if (file && !reading) void flow.open(file);
  };
  return (
    <main className="max-w-[1040px] px-8 py-10 max-sm:px-[18px] max-sm:py-5">
      {flow.problem && (
        <div className="mb-6">
          <Message title={flow.problem.title} action="Choose another file" onAction={() => input.current?.click()}>
            {flow.problem.body}
          </Message>
        </div>
      )}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={`flex min-h-[300px] flex-col items-center justify-center border-3 border-dashed border-navy p-8 text-center ${over ? 'bg-white' : 'bg-blue'}`}
      >
        {reading ? (
          <div role="status">
            <h2 className="type-heading text-page">
              {uploading ? 'Uploading' : 'Reading'} {reading.file}
            </h2>
            <p className="mt-2 text-[18px]">{uploading ? `${Math.floor(reading.sent! * 100)}% sent. Keep this page open.` : 'A big songbook can take a minute.'}</p>
          </div>
        ) : (
          <>
            <h2 className="type-title text-[46px] max-sm:text-[32px]">Drop a file here</h2>
            <p className="mt-2 mb-6 max-w-[56ch] text-[18px] leading-normal">
              Guitar Pro, MusicXML and JSON files open right away. A PDF can be one song or a whole songbook. Only you can see what you add.
            </p>
            <button type="button" onClick={() => input.current?.click()} className="btn-second">
              Choose a file
            </button>
          </>
        )}
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          aria-label="Song file"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void flow.open(file);
          }}
        />
      </div>
      {flow.books.length > 0 && !reading && (
        <section className="mt-10">
          <h2 className="type-heading border-b-3 border-navy pb-3 text-[26px]">Songbooks you’ve added</h2>
          {flow.books.map((b) => (
            <div key={b.id} className="flex min-h-[68px] flex-wrap items-center gap-x-6 border-b border-line">
              <b className="text-row font-extrabold">{b.title}</b>
              <span>
                {plural(b.pageCount, 'page')}, {plural(b.toc?.length ?? 0, 'song')}
              </span>
              <button type="button" onClick={() => flow.review(b)} className="btn-quiet ml-auto">
                Choose songs
              </button>
            </div>
          ))}
        </section>
      )}
    </main>
  );
}
