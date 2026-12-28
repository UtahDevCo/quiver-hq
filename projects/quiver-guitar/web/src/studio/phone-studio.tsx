import { useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { capoLabel, capitalize } from '@/lib/music-text.ts';
import { openAccount, type SongScreen } from '@/lib/router.ts';
import { useStored } from '@/lib/storage.ts';
import { Link } from '@/ui/link.tsx';
import { ProgressStrip } from '@/ui/progress-strip.tsx';
import { SwitchGlyph } from '@/ui/switch-glyph.tsx';
import { TASKS, type Task } from './dock.tsx';
import { FretboardStrip } from './fretboard-strip.tsx';
import { ScoreStage, StudioMessages } from './score-stage.tsx';
import { SongTitle } from './song-title.tsx';
import { StudioPanel } from './studio-panel.tsx';
import type { Tool } from './tool-row.tsx';
import { goTo, tasksFor, toolsFor } from './tools.ts';
import type { Studio } from './use-studio.ts';
import { SuggestionBar, WriteTools } from './write-tools.tsx';

type PhoneView = 'tab' | 'lyrics' | 'chords';

const VIEWS: Array<{ id: PhoneView; label: string }> = [
  { id: 'tab', label: 'Tab' },
  { id: 'lyrics', label: 'Lyrics' },
  { id: 'chords', label: 'Chords' },
];

export function PhoneStudio({ studio, token }: { studio: Studio; token?: string }) {
  const { song, capo, player, wait, writer } = studio;
  const [view, setView] = useStored<PhoneView>('phone-view', 'tab');
  const [tools, setTools] = useState(false);
  const stage = view === 'tab' || (view === 'chords' && studio.showRhythm) ? 'score' : view === 'lyrics' ? 'lyrics' : 'chart';
  const step = (delta: number) => player.seek({ bar: player.at.bar + delta, beat: 0 });
  return (
    <div data-print-flow className="flex h-dvh flex-col overflow-hidden">
      <header data-chrome className="shrink-0 bg-red text-white">
        <div className="flex min-h-14 items-center px-2">
          {token ? (
            <span className="px-2 font-black">Quiver</span>
          ) : (
            <Link href="/" aria-label="Songs" className="flex h-12 w-11 shrink-0 items-center justify-center">
              <ChevronLeft aria-hidden className="size-7" strokeWidth={2.75} />
            </Link>
          )}
          <h1 className="min-w-0 truncate text-[24px] font-black [font-stretch:112%]">
            <SongTitle studio={studio} />
          </h1>
          <button
            type="button"
            aria-expanded={studio.panel === 'tuning'}
            onClick={(e) => studio.openPanel('tuning', e.currentTarget)}
            className="ml-auto min-h-12 shrink-0 px-2 text-base"
          >
            {capitalize(capoLabel(capo))}
          </button>
        </div>
        <div role="group" aria-label="View" className="grid grid-cols-3">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              aria-pressed={view === v.id}
              onClick={() => setView(v.id)}
              className={`min-h-12 font-bold ${view === v.id ? 'bg-white text-red' : ''}`}
            >
              {v.label}
            </button>
          ))}
        </div>
      </header>
      {!token && <ProgressStrip />}
      <ScoreStage studio={studio} view={stage} />
      {studio.fretboard && <FretboardStrip song={song} tuning={studio.tuning} capo={capo} at={player.at} />}
      <StudioMessages studio={studio} onSignIn={openAccount} />
      {writer.suggestion ? (
        <div data-chrome className="flex shrink-0 flex-wrap items-center gap-1 bg-blue p-2">
          <SuggestionBar writer={writer} />
        </div>
      ) : studio.panel ? (
        <div data-chrome className="max-h-[56%] shrink-0 overflow-y-auto bg-blue [&>aside]:max-h-none">
          <StudioPanel studio={studio} token={token} />
        </div>
      ) : (
        tools && <ToolSheet studio={studio} token={token} onClose={() => setTools(false)} />
      )}
      <footer data-chrome className="flex h-dock-phone shrink-0 bg-navy text-white">
        <button
          type="button"
          onClick={studio.press}
          disabled={!player.ready && !wait.on}
          className="w-28 shrink-0 bg-red text-[24px] font-black [font-stretch:112%]"
        >
          {wait.on ? 'Skip' : player.playing ? 'Pause' : 'Play'}
        </button>
        <button type="button" aria-label="Previous bar" onClick={() => step(-1)} className="flex w-12 shrink-0 items-center justify-center">
          <ChevronLeft aria-hidden className="size-7" strokeWidth={2.75} />
        </button>
        <span className="flex flex-1 items-center justify-center font-extrabold whitespace-nowrap tabular-nums">
          Bar {player.at.bar + 1} of {player.total}
        </span>
        <button type="button" aria-label="Next bar" onClick={() => step(1)} className="flex w-12 shrink-0 items-center justify-center">
          <ChevronRight aria-hidden className="size-7" strokeWidth={2.75} />
        </button>
        <button
          type="button"
          aria-expanded={tools}
          onClick={() => {
            if (studio.panel) studio.closePanel();
            setTools(!tools || studio.panel !== null);
          }}
          className={`w-[84px] shrink-0 text-[18px] font-extrabold ${tools ? 'bg-blue text-navy' : 'bg-navy-raised'}`}
        >
          Tools
        </button>
      </footer>
    </div>
  );
}

const ROW = 'flex min-h-[50px] w-full items-center justify-between gap-4 border-t border-navy text-left font-bold';

function ToolSheet({ studio, token, onClose }: { studio: Studio; token?: string; onClose: () => void }) {
  const { player, song } = studio;
  const tasks = tasksFor(studio);
  const task: Task = studio.task ?? 'practice';
  const go = (screen: SongScreen) => goTo(song.id, token, screen);
  const list: Tool[] = toolsFor(task, studio, go);
  if (task === 'practice') {
    const from = player.at.bar - (player.at.bar % 2);
    list.splice(2, 0, {
      kind: 'switch',
      label: player.loop ? 'Loop' : 'Loop these two bars',
      on: player.loop !== null,
      onToggle: () => player.setLoop(player.loop ? null : { from, to: from + 1 }),
    });
    list.push({ kind: 'action', label: 'Campfire', onClick: () => go('campfire') });
  }
  return (
    <div
      data-chrome
      role="group"
      aria-label="Tools"
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
      className="max-h-[52%] shrink-0 overflow-y-auto bg-blue"
    >
      <div role="group" aria-label="Tasks" className="sticky top-0 z-10 flex bg-blue">
        {TASKS.filter((t) => tasks.includes(t.id)).map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={task === t.id}
            onClick={() => task !== t.id && studio.changeTask(t.id)}
            className={`min-h-[52px] flex-1 font-extrabold ${task === t.id ? 'bg-navy text-white' : ''}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="px-[18px] pb-4">
        {task === 'practice' && (
          <label className="flex min-h-[58px] items-center gap-4 font-bold">
            Speed
            <input
              type="range"
              min={Math.round(song.tempo * 0.4)}
              max={Math.round(song.tempo * 1.5)}
              value={player.bpm}
              onChange={(e) => player.setBpm(Number(e.target.value))}
              className="on-blue h-11 min-w-0 flex-1"
            />
            <span className="tabular-nums">{player.bpm} BPM</span>
          </label>
        )}
        {task === 'write' && (
          <div className="flex flex-wrap items-center gap-1 py-3">
            <WriteTools writer={studio.writer} range={studio.range} />
          </div>
        )}
        {list.map((tool) => (
          <SheetRow key={tool.label} tool={tool} studio={studio} />
        ))}
      </div>
    </div>
  );
}

function SheetRow({ tool, studio }: { tool: Tool; studio: Studio }): ReactNode {
  if (tool.kind === 'switch') {
    return (
      <button type="button" aria-pressed={tool.on} onClick={tool.onToggle} className={ROW}>
        {tool.label}
        <SwitchGlyph on={tool.on} large />
      </button>
    );
  }
  if (tool.kind === 'action') {
    return (
      <button type="button" onClick={tool.onClick} className={ROW}>
        {tool.label}
      </button>
    );
  }
  return (
    <button type="button" aria-expanded={false} onClick={() => studio.openPanel(tool.panel)} className={ROW}>
      {tool.label}
    </button>
  );
}
