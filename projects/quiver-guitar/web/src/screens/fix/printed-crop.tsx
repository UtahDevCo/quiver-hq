import { useEffect, useState } from 'react';
import { useSize } from '@/lib/use-size.ts';
import type { Fixes } from './use-fixes.ts';
import type { Printed } from './use-printed.ts';

const BESIDE = 14;
const TALLEST = 250;

/** The bar as it's printed, so the player can see what the AI is asked to read. */
export function PrintedCrop({ bar, fixes, printed }: { bar: number; fixes: Fixes; printed: Printed }) {
  const [box, { width }] = useSize<HTMLDivElement>();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const { music, pageUrl } = printed;
  const place = fixes.places[bar];
  const at = place?.printed ?? null;
  const found = at === null ? undefined : music?.bars?.[at];
  const page = found?.page;
  useEffect(() => {
    if (!page) return;
    let live = true;
    setFailed(false);
    pageUrl(page)
      .then((u) => live && setUrl(u))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [page, pageUrl]);
  if (!music) return printed.state === 'loading' ? <p role="status">Finding the bar on the page</p> : null;
  if (!found || at === null) return <p>We couldn’t find any bars on the printed page.</p>;

  const left = Math.max(0, found.x0 - BESIDE);
  const wide = found.x1 + BESIDE - left;
  const tall = found.y1 - found.y0;
  const scale = Math.min(width / wide, TALLEST / tall);
  const step = (by: number) => fixes.move(bar, at + by);
  const locked = fixes.fixes[bar]?.state === 'reading';
  return (
    <div ref={box} className="min-w-0">
      <div className="relative overflow-hidden bg-pdf" style={{ width: wide * scale, height: tall * scale }}>
        {!url && !failed && <p role="status" className="p-4">Loading the page</p>}
        {url && (
          <img
            src={url}
            alt={`The printed page at bar ${bar + 1}`}
            className="absolute max-w-none"
            style={{ left: -left * scale, top: -found.y0 * scale, width: music.pages[found.page - 1].width * scale }}
          />
        )}
      </div>
      {failed && <p role="alert">The page didn’t load. Close this bar and open it again.</p>}
      {found.whole && <p className="mt-1.5">The barlines are too faint to find, so this is the whole line. The AI reads bar {found.pos + 1} of it.</p>}
      <p className="flex flex-wrap items-center gap-x-3">
        {place.sure ? 'Not this bar?' : 'Is this the right bar? The page and your tab have different numbers of bars.'}
        <button type="button" disabled={locked || at === 0} onClick={() => step(-1)} className="btn-quiet">
          Earlier
        </button>
        <button type="button" disabled={locked || at >= (music.bars?.length ?? 0) - 1} onClick={() => step(1)} className="btn-quiet">
          Later
        </button>
      </p>
    </div>
  );
}
