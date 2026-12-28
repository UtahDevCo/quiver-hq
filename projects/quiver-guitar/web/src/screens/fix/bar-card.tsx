import type { SongAST } from '@music-core';
import { playsTheSame } from '@/lib/fix-bars.ts';
import { openAccount } from '@/lib/router.ts';
import { measuresOf } from '@/lib/song-shape.ts';
import { PrintedCrop } from './printed-crop.tsx';
import type { Fixes } from './use-fixes.ts';
import type { Printed } from './use-printed.ts';
import { Versions } from './versions.tsx';

const MAX_NOTE = 500;

interface BarCardProps {
  song: SongAST;
  bar: number;
  fixes: Fixes;
  printed: Printed;
  hasKey: boolean;
  /** Why the AI wasn't sure of this bar. */
  why?: string;
  phone: boolean;
  onClose: () => void;
  /** The player kept one version, so the next bar can come up. */
  onSettled: () => void;
}

/** One marked bar: the printed page, what the tab says now, and the new reading once there is one. */
export function BarCard({ song, bar, fixes, printed, hasKey, why, phone, onClose, onSettled }: BarCardProps) {
  const { state, note, reading, problem } = fixes.fixes[bar];
  const old = measuresOf(song)[bar];
  const same = reading !== undefined && playsTheSame(old, reading);
  const canRead = printed.state === 'ready' && fixes.places[bar]?.printed != null;
  const read = (harder: boolean) => (hasKey ? void fixes.read([bar], harder) : openAccount());
  const settle = (action: (bar: number) => void) => {
    action(bar);
    onSettled();
  };
  return (
    <section aria-label={`Bar ${bar + 1}`} className="max-h-[64dvh] shrink-0 overflow-y-auto bg-white px-6 py-4 max-sm:px-[18px]">
      <div className="flex items-start gap-4">
        <h2 className="type-heading text-panel">Bar {bar + 1}</h2>
        <p role="status" className="flex-1 pt-1">
          {state === 'reading' && 'Reading it again. This can take up to a minute.'}
          {state === 'failed' && problem}
          {state === 'read' && (same ? 'It came out the same. If it still sounds wrong, ask for a closer look and say what you hear.' : 'Listen to both, then keep the one that’s right.')}
          {state === 'marked' && why}
        </p>
        <button type="button" onClick={onClose} className="min-h-12 px-3 font-bold">
          Close
        </button>
      </div>
      <div className="mt-2 grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-8 gap-y-4 max-sm:grid-cols-1">
        <PrintedCrop bar={bar} fixes={fixes} printed={printed} />
        <Versions key={reading ? 'both' : 'now'} song={song} old={old} reading={reading} phone={phone} />
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        {canRead && (
          <label className="min-w-[240px] flex-1 font-bold">
            What’s wrong with it, if you can tell
            <input
              value={note}
              maxLength={MAX_NOTE}
              disabled={state === 'reading'}
              onChange={(e) => fixes.setNote(bar, e.target.value)}
              placeholder="The second note is too high"
              className="field mt-1 block w-full font-normal"
            />
          </label>
        )}
        {state === 'read' ? (
          <>
            <button type="button" onClick={() => read(true)} className="btn-quiet px-2">
              Take a closer look
            </button>
            <button type="button" onClick={() => settle(fixes.unmark)} className="btn-second">
              Keep it as it is
            </button>
            {!same && (
              <button type="button" onClick={() => settle(fixes.keep)} className="btn-main">
                Use the new one
              </button>
            )}
          </>
        ) : (
          <>
            <button type="button" disabled={state === 'reading'} onClick={() => settle(fixes.unmark)} className="btn-second">
              It’s right after all
            </button>
            {canRead && (
              <button type="button" disabled={state === 'reading'} onClick={() => read(false)} className="btn-main">
                {state === 'reading' ? 'Reading' : 'Read it again'}
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}
