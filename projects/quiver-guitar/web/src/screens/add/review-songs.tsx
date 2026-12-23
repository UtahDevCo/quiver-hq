import { useState } from 'react';
import type { Songbook } from '@music-core';
import { dollars, plural, TUNINGS, tuningLabel } from '@/lib/music-text.ts';
import { useAiModel } from '@/state/use-ai-model.ts';
import { Message } from '@/ui/message.tsx';
import { ModelPicker } from '@/ui/model-picker.tsx';
import type { Row, SongImport } from './use-import.ts';

const FIRST_ROWS = 7;
const CAPOS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const pagesIn = (r: Row) => Math.max(1, r.endPage - r.startPage + 1);

export function ReviewSongs({ flow, book }: { flow: SongImport; book: Songbook }) {
  const { rows, setRows } = flow;
  const ai = useAiModel();
  const [all, setAll] = useState(false);
  const [wantsTab, setWantsTab] = useState(true);
  const transcribe = wantsTab && ai.hasKey;
  const picked = rows.filter((r) => r.picked);
  const pages = picked.reduce((n, r) => n + pagesIn(r), 0);
  const visible = all || rows.length <= FIRST_ROWS + 1 ? rows : rows.slice(0, FIRST_ROWS);
  const badPages = picked.some((r) => r.startPage < 1 || r.endPage < r.startPage || r.endPage > book.pageCount);
  const unnamed = picked.some((r) => !r.title.trim());
  const patch = (id: string, change: Partial<Row>) => setRows(rows.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const add = () => {
    setAll(true);
    setRows([
      ...rows,
      { id: crypto.randomUUID(), picked: true, known: false, title: '', artist: '', startPage: 1, endPage: 1, tuningId: 'e-standard', capo: 0 },
    ]);
  };
  return (
    <>
      <main className="flex-1 px-8 py-6 max-sm:px-[18px]">
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1.5">
          <h2 className="type-heading text-page">{plural(rows.length, 'song')} found</h2>
          <span className="text-[18px]">
            {book.title}, {plural(book.pageCount, 'page')}. Fix anything we misread.
          </span>
          <button type="button" onClick={flow.restart} className="btn-quiet ml-auto">
            Use another file
          </button>
        </div>
        {flow.problem && (
          <div className="mt-3">
            <Message title={flow.problem.title}>{flow.problem.body}</Message>
          </div>
        )}
        <div className="mt-2.5 overflow-x-auto">
          <table className="w-full min-w-[980px] table-fixed text-left">
            <thead>
              <tr className="h-12 border-b-3 border-navy">
                <th className="w-[5%]">
                  <input
                    type="checkbox"
                    aria-label="Select every song"
                    className="tick block"
                    checked={rows.length > 0 && picked.length === rows.length}
                    onChange={(e) => setRows(rows.map((r) => ({ ...r, picked: e.target.checked })))}
                  />
                </th>
                <th className="w-[30%] font-extrabold">Song</th>
                <th className="w-[20%] font-extrabold">Artist</th>
                <th className="w-[14%] font-extrabold">Pages</th>
                <th className="w-[13%] font-extrabold">Tuning</th>
                <th className="w-[8%] font-extrabold">Capo</th>
                <th className="w-[10%]">
                  <span className="sr-only">Notes</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r, i) => (
                <ReviewRow key={r.id} row={r} label={r.title || `Song ${i + 1}`} pageCount={book.pageCount} onChange={(c) => patch(r.id, c)} />
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex gap-6">
          {visible.length < rows.length && (
            <button type="button" onClick={() => setAll(true)} className="btn-quiet">
              Show {rows.length - visible.length} more
            </button>
          )}
          <button type="button" onClick={add} className="btn-quiet">
            Add a song we missed
          </button>
        </div>
      </main>
      <section aria-label="Import options" className="sticky bottom-0 flex min-h-19 shrink-0 flex-wrap items-center gap-x-6 bg-navy pl-8 text-white max-sm:pl-[18px]">
        <label className="flex min-h-12 items-center gap-3 font-bold">
          <input type="checkbox" className="size-6 accent-red" checked={transcribe} disabled={!ai.hasKey} onChange={(e) => setWantsTab(e.target.checked)} />
          Transcribe to playable tab
        </label>
        <ModelPicker ai={ai} />
        <span className="text-[18px]">
          {badPages
            ? `Page numbers must be between 1 and ${book.pageCount}`
            : unnamed
              ? 'Every ticked song needs a name'
              : transcribe
                ? `${plural(pages, 'page')}, ${dollars(ai.costFor(pages))} on your key`
                : plural(pages, 'page')}
        </span>
        <button
          type="button"
          disabled={picked.length === 0 || badPages || unnamed}
          onClick={() => void flow.importPicked(book, transcribe)}
          className="btn-main ml-auto min-h-19 px-9 text-[20px]"
        >
          Import {plural(picked.length, 'song')}
        </button>
      </section>
    </>
  );
}

interface ReviewRowProps {
  row: Row;
  label: string;
  pageCount: number;
  onChange: (change: Partial<Row>) => void;
}

function ReviewRow({ row, label, pageCount, onChange }: ReviewRowProps) {
  const cell = 'py-1.5 pr-3.5';
  const page = (key: 'startPage' | 'endPage', name: string) => (
    <input
      type="number"
      min={1}
      max={pageCount}
      aria-label={`${name}, ${label}`}
      value={row[key] || ''}
      onChange={(e) => onChange({ [key]: Number(e.target.value) })}
      className="field w-[70px] px-2"
    />
  );
  return (
    <tr className="border-b border-line">
      <td>
        <input type="checkbox" aria-label={`Import ${label}`} className="tick block" checked={row.picked} onChange={(e) => onChange({ picked: e.target.checked })} />
      </td>
      <td className={cell}>
        <input aria-label={`Song name, ${label}`} value={row.title} onChange={(e) => onChange({ title: e.target.value })} className="field w-full font-bold" />
      </td>
      <td className={cell}>
        <input aria-label={`Artist, ${label}`} value={row.artist} onChange={(e) => onChange({ artist: e.target.value })} className="field w-full" />
      </td>
      <td className={cell}>
        <span className="flex items-center gap-1.5">
          {page('startPage', 'First page')} to {page('endPage', 'Last page')}
        </span>
      </td>
      <td className={cell}>
        <select aria-label={`Tuning, ${label}`} value={row.tuningId || 'e-standard'} onChange={(e) => onChange({ tuningId: e.target.value })} className="field w-full">
          {TUNINGS.map((t) => (
            <option key={t.id} value={t.id}>
              {tuningLabel(t)}
            </option>
          ))}
        </select>
      </td>
      <td className={cell}>
        <select aria-label={`Capo, ${label}`} value={row.capo} onChange={(e) => onChange({ capo: Number(e.target.value) })} className="field w-full">
          {CAPOS.map((c) => (
            <option key={c} value={c}>
              {c === 0 ? 'None' : c}
            </option>
          ))}
        </select>
      </td>
      <td className="text-base leading-tight">{row.known && 'Already in your songs'}</td>
    </tr>
  );
}
