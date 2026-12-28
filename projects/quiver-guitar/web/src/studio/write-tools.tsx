import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { NoteTechnique } from '@music-core';
import { barsLabel } from '@/lib/music-text.ts';
import type { LoopRange } from './use-player.ts';
import type { Duration, Writer } from './use-writer.ts';

const LENGTHS: Array<{ value: Duration; label: string }> = [
  { value: 1, label: 'Whole' },
  { value: 2, label: 'Half' },
  { value: 4, label: 'Quarter' },
  { value: 8, label: 'Eighth' },
  { value: 16, label: 'Sixteenth' },
];
const TECHNIQUES: Array<{ id: NoteTechnique; label: string }> = [
  { id: 'h', label: 'Hammer' },
  { id: 'p', label: 'Pull' },
  { id: 's', label: 'Slide' },
  { id: 'b', label: 'Bend' },
];
const BUTTON = 'flex min-h-12 shrink-0 items-center px-2.5 font-bold';

interface WriteToolsProps {
  writer: Writer;
  range: LoopRange;
}

export function WriteTools({ writer, range }: WriteToolsProps) {
  const { selection, beat, note } = writer;
  const nothing = !selection;
  return (
    <>
      <button type="button" aria-label="Previous note" disabled={nothing} onClick={() => writer.step(-1)} className={BUTTON}>
        <ChevronLeft aria-hidden className="size-6" strokeWidth={2.75} />
      </button>
      <button type="button" aria-label="Next note" disabled={nothing} onClick={() => writer.step(1)} className={BUTTON}>
        <ChevronRight aria-hidden className="size-6" strokeWidth={2.75} />
      </button>
      <FretField
        key={selection ? `${selection.bar}:${selection.beat}:${selection.string}:${note?.fret}` : 'none'}
        fret={note?.fret}
        disabled={nothing}
        onChange={writer.setFret}
      />
      <select
        aria-label="Note length"
        disabled={nothing}
        value={`${beat?.duration ?? 8}${beat?.dotted ? '.' : beat?.triplet ? 't' : ''}`}
        onChange={(e) => writer.setLength(parseInt(e.target.value, 10) as Duration, e.target.value.endsWith('.'), e.target.value.endsWith('t'))}
        className="field shrink-0 font-semibold"
      >
        {LENGTHS.flatMap((l) => [
          <option key={l.value} value={`${l.value}`}>
            {l.label}
          </option>,
          <option key={`${l.value}.`} value={`${l.value}.`}>
            Dotted {l.label.toLowerCase()}
          </option>,
          <option key={`${l.value}t`} value={`${l.value}t`}>
            Triplet {l.label.toLowerCase()}
          </option>,
        ])}
      </select>
      {TECHNIQUES.map((t) => {
        const on = note?.technique === t.id;
        return (
          <button
            key={t.id}
            type="button"
            aria-pressed={on}
            disabled={!note}
            onClick={() => writer.toggleTechnique(t.id)}
            className={`${BUTTON} ${on ? 'bg-navy text-white' : ''}`}
          >
            {t.label}
          </button>
        );
      })}
      <button type="button" disabled={!writer.canUndo} onClick={writer.undo} className={BUTTON}>
        Undo
      </button>
      <AskField range={range} busy={writer.asking} onAsk={(prompt) => void writer.ask(prompt, range)} />
    </>
  );
}

function FretField({ fret, disabled, onChange }: { fret?: number; disabled: boolean; onChange: (fret: number | null) => void }) {
  const [text, setText] = useState(fret === undefined ? '' : String(fret));
  const commit = () => {
    if (text === (fret === undefined ? '' : String(fret))) return;
    onChange(text === '' ? null : Number(text));
  };
  return (
    <label className="flex shrink-0 items-center gap-2 px-1 font-semibold">
      Fret
      <input
        inputMode="numeric"
        disabled={disabled}
        value={text}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setText(e.target.value.replace(/\D/g, '').slice(0, 2))}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
        className="field w-14 font-extrabold"
      />
    </label>
  );
}

function AskField({ range, busy, onAsk }: { range: LoopRange; busy: boolean; onAsk: (prompt: string) => void }) {
  const [text, setText] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) onAsk(text.trim());
  };
  return (
    <form onSubmit={submit} className="flex min-w-[340px] flex-1 max-sm:min-w-full sm:ml-2">
      <input
        aria-label={`Ask for a change to ${barsLabel(range.from, range.to)}`}
        placeholder={`Ask for a change to ${barsLabel(range.from, range.to)}`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="field min-w-0 flex-1"
      />
      <button type="submit" disabled={busy || !text.trim()} className="h-12 shrink-0 bg-navy px-4 font-extrabold text-white">
        {busy ? 'Working' : 'Suggest'}
      </button>
    </form>
  );
}

export function SuggestionBar({ writer }: { writer: Writer }) {
  const { suggestion, showAfter, setShowAfter } = writer;
  const summary = useRef<HTMLParagraphElement>(null);
  useEffect(() => summary.current?.focus(), []);
  if (!suggestion) return null;
  const tab = (on: boolean) => `min-h-12 shrink-0 px-[18px] font-extrabold ${on ? 'bg-navy text-white' : ''}`;
  return (
    <>
      <p ref={summary} tabIndex={-1} title={suggestion.summary} className="line-clamp-2 min-w-40 px-2.5 leading-tight font-bold outline-none">
        {suggestion.summary}
      </p>
      <button type="button" aria-pressed={!showAfter} onClick={() => setShowAfter(false)} className={tab(!showAfter)}>
        Before
      </button>
      <button type="button" aria-pressed={showAfter} onClick={() => setShowAfter(true)} className={tab(showAfter)}>
        After
      </button>
      <button type="button" onClick={writer.discard} className="ml-auto min-h-12 shrink-0 px-5 font-bold">
        Discard
      </button>
      <button type="button" onClick={() => void writer.keep()} className="min-h-12 shrink-0 bg-red px-[22px] font-extrabold text-white">
        Keep change
      </button>
    </>
  );
}
