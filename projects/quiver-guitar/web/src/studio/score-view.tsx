import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import type { BeatRef, Box } from './score-engine.ts';
import type { LoopRange, Player } from './use-player.ts';

export interface NoteSelection extends BeatRef {
  string: number;
}

export interface BarMark {
  bar: number;
  kind: 'wrong' | 'doubt' | 'fixed';
}

const MARKS: Record<BarMark['kind'], string> = {
  wrong: 'bg-pink/50 outline-3 outline-red',
  doubt: 'outline-2 outline-dashed outline-navy',
  fixed: 'bg-blue-hover',
};

interface ScoreViewProps {
  player: Player;
  /** The chart covers the notes, which keep their layout so playback still works. */
  hidden: boolean;
  selection: NoteSelection | null;
  outline: LoopRange | null;
  marks?: BarMark[];
  chordNames: string[];
  onPickNote: (at: BeatRef & { string?: number }) => void;
  onPickChord: (chord: string, at: BeatRef) => void;
  /** Dragging across bars loops them unless this does something else with them. */
  onPickRange?: (range: LoopRange) => void;
  footer?: ReactNode;
}

const PLAYHEAD_WIDTH = 34;
const PRINT_WIDTH = 660;

function mergeByLine(player: Player, range: LoopRange): Box[] {
  const lines = new Map<number, Box>();
  for (let bar = range.from; bar <= range.to; bar++) {
    const box = player.engine?.barBox(bar);
    if (!box) continue;
    const line = lines.get(box.system);
    if (line) line.w = box.x + box.w - line.x;
    else lines.set(box.system, { x: box.x, y: box.y, w: box.w, h: box.h });
  }
  return [...lines.values()];
}

export function ScoreView(props: ScoreViewProps) {
  const { player, hidden, selection, outline, marks, chordNames, onPickNote, onPickChord, onPickRange, footer } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const drag = useRef<{ start: BeatRef; bar: number } | null>(null);
  const [dragRange, setDragRange] = useState<LoopRange | null>(null);
  const { engine, layout, at, loop } = player;

  // `layout` changes whenever the score has been drawn again, so every box is measured afresh.
  const playhead = useMemo(() => engine?.beatBox(at) ?? null, [engine, layout, at]);
  const playedNotes = useMemo(() => engine?.playedBoxes(at) ?? [], [engine, layout, at]);
  const selectedNote = useMemo(
    () => (selection && engine?.noteBoxes(selection).find((n) => n.string === selection.string)) ?? null,
    [engine, layout, selection],
  );
  const selectedBeat = useMemo(() => (selection ? (engine?.beatBox(selection) ?? null) : null), [engine, layout, selection]);
  const red = dragRange ?? loop;
  const loopLines = useMemo(() => (red ? mergeByLine(player, red) : []), [engine, layout, red]);
  const outlines = useMemo(() => (outline ? mergeByLine(player, outline) : []), [engine, layout, outline]);

  const marked = useMemo(
    () => (marks ?? []).flatMap(({ bar, kind }) => {
      const box = engine?.barBox(bar);
      return box ? [{ bar, kind, box }] : [];
    }),
    [engine, layout, marks],
  );

  useEffect(() => {
    const names = new Set(chordNames);
    sheet.current?.querySelectorAll<SVGTextElement>('.at-surface text').forEach((text) => {
      const isChord = names.has(text.textContent ?? '') && /21px/.test(text.getAttribute('style') ?? '');
      if (isChord) text.classList.add('chord-name');
    });
  }, [layout, chordNames]);

  const lineTop = useMemo(() => engine?.systemBox(at.bar) ?? null, [engine, layout, at.bar]);
  useEffect(() => {
    const box = scroller.current;
    if (!box || !lineTop || hidden) return;
    const top = lineTop.y - 8;
    const bottom = lineTop.y + lineTop.h + 24;
    if (top >= box.scrollTop && bottom <= box.scrollTop + box.clientHeight) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.scrollTo({ top: Math.max(0, top), behavior: reduced ? 'auto' : 'smooth' });
  }, [lineTop, hidden]);

  // Printing keeps the notes as drawn on screen and scales them to the paper.
  useEffect(() => {
    const drawn = sheet.current?.querySelector<HTMLElement>('.at-surface')?.offsetWidth;
    if (drawn) sheet.current!.closest<HTMLElement>('[data-print-score]')!.style.setProperty('--print-zoom', String(Math.min(1, PRINT_WIDTH / drawn)));
  }, [layout]);

  const hit = (e: PointerEvent) => {
    const origin = sheet.current!.getBoundingClientRect();
    return engine?.hitTest(e.clientX - origin.left, e.clientY - origin.top) ?? null;
  };
  const handleDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const start = hit(e);
    drag.current = start ? { start, bar: start.bar } : null;
  };
  const handleMove = (e: PointerEvent) => {
    // A finger moving on the score is scrolling it.
    if (!drag.current || e.pointerType === 'touch' || e.buttons === 0) return;
    const now = hit(e);
    if (!now || now.bar === drag.current.bar) return;
    drag.current.bar = now.bar;
    const { start } = drag.current;
    setDragRange({ from: Math.min(start.bar, now.bar), to: Math.max(start.bar, now.bar) });
  };
  const handleClick = (e: React.MouseEvent) => {
    const started = drag.current;
    drag.current = null;
    if (dragRange) {
      (onPickRange ?? player.setLoop)(dragRange);
      setDragRange(null);
      return;
    }
    if (!started) return;
    const target = e.target as Element;
    if (target.classList.contains('chord-name')) {
      onPickChord(target.textContent ?? '', started.start);
      return;
    }
    onPickNote(started.start);
  };

  return (
    <div
      ref={scroller}
      data-print-flow
      className={`absolute inset-0 overflow-x-hidden overflow-y-auto bg-white ${hidden ? 'invisible print:hidden!' : ''}`}
    >
      <div
        data-print-score
        className="px-11 pt-2 pb-6 max-lg:px-6 max-sm:px-3"
        onPointerDown={handleDown}
        onPointerMove={handleMove}
        onPointerLeave={() => setDragRange(null)}
        onClick={handleClick}
      >
        <div ref={sheet} className="relative cursor-pointer select-none">
          <div data-chrome aria-hidden className="pointer-events-none absolute inset-0">
            {marked.map((m) => (
              <span key={m.bar} className={`absolute ${MARKS[m.kind]}`} style={place(m.box, -2)} />
            ))}
            {outlines.map((b, i) => (
              <span key={i} className="absolute outline-3 outline-red" style={place(b)} />
            ))}
            {playhead && (
              <span
                className="absolute bg-pink"
                style={{ left: playhead.x - 8, top: playhead.y, width: PLAYHEAD_WIDTH, height: playhead.h }}
              />
            )}
            {selectedBeat && (
              <span className="absolute border-b-4 border-navy" style={{ ...place(selectedBeat), left: selectedBeat.x - 6, width: 26 }} />
            )}
          </div>
          <div ref={player.hostRef} className="relative" />
          <div data-chrome aria-hidden className="pointer-events-none absolute inset-0">
            {loopLines.map((b, i) => (
              <span key={i} className="absolute h-1 bg-red" style={{ left: b.x, top: b.y - 4, width: b.w }} />
            ))}
            {playedNotes.map((n, i) => (
              <span key={i} className="absolute bg-red mix-blend-lighten" style={place(n, 2)} />
            ))}
            {selectedNote && <span className="absolute outline-3 outline-navy" style={place(selectedNote, 3)} />}
          </div>
        </div>
        {footer}
      </div>
    </div>
  );
}

function place(b: Box, grow = 0) {
  return { left: b.x - grow, top: b.y - grow, width: b.w + grow * 2, height: b.h + grow * 2 };
}
