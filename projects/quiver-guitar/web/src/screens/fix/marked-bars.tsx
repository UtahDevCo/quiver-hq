import { dollars, plural } from '@/lib/music-text.ts';
import { openAccount } from '@/lib/router.ts';
import type { AiModel } from '@/state/use-ai-model.ts';
import type { Fix, Fixes } from './use-fixes.ts';
import type { Printed } from './use-printed.ts';

const STATE: Record<Fix['state'], { label: string; look: string }> = {
  marked: { label: '', look: 'bg-pink text-navy' },
  reading: { label: 'reading', look: 'bg-blue text-navy' },
  read: { label: 'ready', look: 'bg-white text-navy' },
  failed: { label: 'not read', look: 'bg-pink text-navy' },
};

interface MarkedBarsProps {
  fixes: Fixes;
  open: number | null;
  onOpen: (bar: number | null) => void;
  doubtful: number[];
  onDoubtsFine: () => void;
  ai: AiModel;
  printed: Printed;
}

/** Every marked bar and how far along it is, with the button that has them all read again. */
export function MarkedBars({ fixes, open, onOpen, doubtful, onDoubtsFine, ai, printed }: MarkedBarsProps) {
  const waiting = fixes.bars.filter((bar) => ['marked', 'failed'].includes(fixes.fixes[bar].state));
  const cost = printed.music ? printed.music.costPerBarUsd * waiting.length : null;
  const quiet = 'min-h-12 px-2 font-bold underline underline-offset-4';
  return (
    <section aria-label="Marked bars" className="flex max-h-[30dvh] shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 overflow-y-auto border-t-2 border-navy bg-navy px-6 py-2 text-white max-sm:px-3">
      {fixes.bars.length === 0 && fixes.last === null && doubtful.length === 0 && (
        <p className="py-2.5">Play the song. When a bar sounds wrong, mark it. Only the bars you mark are read again.</p>
      )}
      {fixes.bars.map((bar) => {
        const { label, look } = STATE[fixes.fixes[bar].state];
        return (
          <button
            key={bar}
            type="button"
            aria-pressed={open === bar}
            onClick={() => onOpen(open === bar ? null : bar)}
            className={`min-h-12 px-3.5 font-bold ${look} ${open === bar ? 'outline-4 -outline-offset-4 outline-red' : ''}`}
          >
            Bar {bar + 1}
            {label && <span className="font-medium">, {label}</span>}
          </button>
        );
      })}
      {fixes.last !== null && (
        <p role="status" className="flex items-center">
          Bar {fixes.last + 1} is changed.
          <button type="button" onClick={fixes.undo} className={quiet}>
            Undo
          </button>
        </p>
      )}
      {doubtful.length > 0 && (
        <p className="flex flex-wrap items-center">
          {doubtful.length === 1 ? 'The dashed bar is one' : `The ${doubtful.length} dashed bars are ones`} the AI wasn’t sure of.
          <button type="button" onClick={() => fixes.mark(doubtful)} className={quiet}>
            Mark {doubtful.length === 1 ? 'it' : 'them'}
          </button>
          <button type="button" onClick={onDoubtsFine} className={quiet}>
            {doubtful.length === 1 ? 'It’s' : 'They’re'} fine
          </button>
        </p>
      )}
      <span className="flex-1" />
      {fixes.reading > 0 && (
        <button type="button" onClick={fixes.stop} className="btn-second min-h-12 outline-2 -outline-offset-2 outline-white">
          Stop reading
        </button>
      )}
      {waiting.length > 0 && printed.state === 'ready' && ai.loaded && (
        <button type="button" onClick={() => (ai.hasKey ? void fixes.read(waiting) : openAccount())} className="btn-main min-h-12">
          {ai.hasKey ? `Read ${plural(waiting.length, 'bar')} again, ${dollars(cost)}` : 'Add an AI key to read them again'}
        </button>
      )}
    </section>
  );
}
