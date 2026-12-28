import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SongAST } from '@music-core';
import { isTyping } from '@/lib/keyboard.ts';
import { songPath } from '@/lib/router.ts';
import { useStored } from '@/lib/storage.ts';
import type { SongDocument } from '@/state/song-document.ts';
import { useAiModel } from '@/state/use-ai-model.ts';
import { ScoreView, type BarMark } from '@/studio/score-view.tsx';
import { usePlayer } from '@/studio/use-player.ts';
import { HeaderBar } from '@/ui/header-bar.tsx';
import { Link } from '@/ui/link.tsx';
import { Message } from '@/ui/message.tsx';
import { ModelPicker } from '@/ui/model-picker.tsx';
import { BarCard } from './fix/bar-card.tsx';
import { ListenButtons } from './fix/listen-buttons.tsx';
import { MarkedBars } from './fix/marked-bars.tsx';
import { useDoubts } from './fix/use-doubts.ts';
import { useFixes } from './fix/use-fixes.ts';
import { usePrinted } from './fix/use-printed.ts';

const SPEEDS = [0.5, 0.6, 0.75, 0.9, 1];
const TOOL = 'flex min-h-12 items-center px-4 font-bold disabled:opacity-50 max-sm:px-2.5';
const PHONE = '(max-width: 43.7rem)';

/** Play the song, mark the bars that sound wrong, and have only those read again. */
export function FixScreen({ doc, song }: { doc: SongDocument; song: SongAST }) {
  const [phone] = useState(() => window.matchMedia(PHONE).matches);
  const start = useMemo(() => ({ bar: 0, beat: 0 }), []);
  const player = usePlayer({
    song, tuning: song.tuning, capo: song.capo, view: 'tab', showRhythm: false, concertNames: false, hideNumbers: false, barsPerRow: phone ? 2 : 4, start,
  });
  const { engine, playing, ready, at, seek, setSpeed: setPlayerSpeed } = player;
  const [speed, setSpeed] = useStored('fix-speed', 1);
  useEffect(() => setPlayerSpeed(speed), [speed, setPlayerSpeed]);

  const ai = useAiModel();
  const printed = usePrinted(song.id);
  const fixes = useFixes(song, doc, printed);
  const { doubts, sayFine } = useDoubts(song);
  const [open, setOpen] = useState<number | null>(null);
  const shown = open !== null && fixes.fixes[open] ? open : null;

  const show = (bar: number | null) => {
    player.pause();
    setOpen(bar);
    if (bar !== null) seek({ bar, beat: 0 });
  };
  const markNow = (time: number) => fixes.mark([playing && engine ? engine.barHeardAt(time) : at.bar]);
  const pick = (next: { bar: number; beat: number }) => (fixes.fixes[next.bar] ? show(next.bar) : seek(next));
  const nextRead = (after: number) => {
    const waiting = fixes.bars.filter((bar) => bar !== after && fixes.fixes[bar].state === 'read');
    show(waiting.find((bar) => bar > after) ?? waiting[0] ?? null);
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e) => {
    if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape' && e.type === 'keydown') return playing ? player.pause() : show(null);
    if (e.key !== ' ' || shown !== null) return;
    // A button that has focus would otherwise be pressed as well.
    e.preventDefault();
    if (e.type !== 'keydown' || e.repeat || !ready) return;
    if (playing) markNow(e.timeStamp);
    else player.play();
  };
  useEffect(() => {
    const listener = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', listener);
    window.addEventListener('keyup', listener);
    return () => {
      window.removeEventListener('keydown', listener);
      window.removeEventListener('keyup', listener);
    };
  }, []);

  const doubtful = useMemo(() => [...doubts.keys()].filter((bar) => !fixes.fixes[bar] && !fixes.changed.includes(bar)), [doubts, fixes.fixes, fixes.changed]);
  const marks = useMemo<BarMark[]>(
    () => [
      ...fixes.changed.filter((bar) => !fixes.fixes[bar]).map((bar) => ({ bar, kind: 'fixed' as const })),
      ...doubtful.map((bar) => ({ bar, kind: 'doubt' as const })),
      ...Object.keys(fixes.fixes).map((bar) => ({ bar: Number(bar), kind: 'wrong' as const })),
    ],
    [fixes.fixes, fixes.changed, doubtful],
  );
  const { pageUrl, music } = printed;
  const pages = [...new Set(fixes.bars.map((bar) => music?.bars?.[fixes.places[bar]?.printed ?? -1]?.page))].join();
  useEffect(() => {
    for (const page of pages.split(',').filter(Boolean)) pageUrl(Number(page)).catch(() => undefined);
  }, [pages, pageUrl]);

  const noChords = useMemo<string[]>(() => [], []);
  const closeCard = useCallback(() => setOpen(null), []);

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <HeaderBar back={{ href: songPath(song.id), label: 'Score' }} title={song.title}>
        <span className="text-[18px] max-sm:hidden">Fix mistakes</span>
      </HeaderBar>
      <div role="group" aria-label="Listening tools" className="flex min-h-toolrow shrink-0 flex-wrap items-center bg-blue px-6 max-sm:px-1">
        <button type="button" disabled={at.bar === 0} onClick={() => seek({ bar: 0, beat: 0 })} className={`${TOOL} max-sm:hidden`}>
          From the top
        </button>
        <button type="button" disabled={at.bar === 0} onClick={() => seek({ bar: at.bar - 2, beat: 0 })} className={TOOL}>
          Back 2 bars
        </button>
        <label className="flex min-h-12 items-center gap-2.5 px-4 max-sm:px-1">
          <span className="max-sm:sr-only">Speed</span>
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="field font-bold">
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {Math.round(s * 100)}%
              </option>
            ))}
          </select>
        </label>
        <span className="flex-1 max-sm:hidden" />
        <Link href={songPath(song.id, 'original')} className={TOOL}>
          See the PDF
        </Link>
        <span className="max-sm:hidden">
          <ModelPicker ai={ai} />
        </span>
      </div>
      {(doc.saveError ?? ai.error) && <Message title="That didn’t save">{doc.saveError ?? ai.error}</Message>}
      {printed.state === 'none' && <Message title="This song has no original PDF">You can listen and mark bars, but there’s no page to read them from again.</Message>}
      {printed.state === 'failed' && (
        <Message title="The printed page didn’t load" action="Try again" onAction={printed.retry}>
          You can still listen and mark bars. Reading them again needs the page.
        </Message>
      )}
      <section aria-label="Your tab" className="relative min-h-[120px] flex-1">
        <ScoreView
          player={player}
          hidden={false}
          selection={null}
          outline={null}
          marks={marks}
          chordNames={noChords}
          onPickNote={pick}
          onPickChord={(_, next) => pick(next)}
          onPickRange={(r) => fixes.mark(Array.from({ length: r.to - r.from + 1 }, (_, i) => r.from + i))}
        />
      </section>
      <MarkedBars
        fixes={fixes}
        open={shown}
        onOpen={show}
        doubtful={doubtful}
        onDoubtsFine={() => sayFine(doubtful)}
        ai={ai}
        printed={printed}
      />
      {shown === null ? (
        <ListenButtons player={player} marked={Boolean(fixes.fixes[at.bar])} onMark={markNow} />
      ) : (
        <BarCard key={shown} song={song} bar={shown} fixes={fixes} printed={printed} hasKey={ai.hasKey} why={doubts.get(shown)} phone={phone} onClose={closeCard} onSettled={() => nextRead(shown)} />
      )}
    </div>
  );
}
