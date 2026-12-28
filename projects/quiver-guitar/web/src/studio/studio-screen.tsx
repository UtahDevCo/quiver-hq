import type { SongAST } from '@music-core';
import { capoLabel, pitchSentence, tuningLabel } from '@/lib/music-text.ts';
import { openAccount, songPath, type SongScreen } from '@/lib/router.ts';
import { hasOriginalPdf } from '@/lib/song-shape.ts';
import { PHONE, useMedia } from '@/lib/use-media.ts';
import type { SongDocument } from '@/state/song-document.ts';
import { BackLink } from '@/ui/header-bar.tsx';
import { Link } from '@/ui/link.tsx';
import { ProgressStrip } from '@/ui/progress-strip.tsx';
import { Dock } from './dock.tsx';
import { FretboardStrip } from './fretboard-strip.tsx';
import { PhoneStudio } from './phone-studio.tsx';
import { ScoreStage, StudioMessages } from './score-stage.tsx';
import { SongTitle } from './song-title.tsx';
import { StudioPanel } from './studio-panel.tsx';
import { ToolButton, ToolRow } from './tool-row.tsx';
import { goTo, screenPath, tasksFor, toolsFor } from './tools.ts';
import type { StudioView } from './use-player.ts';
import { useStudio, type Studio } from './use-studio.ts';
import { SuggestionBar, WriteTools } from './write-tools.tsx';

interface StudioScreenProps {
  doc: SongDocument;
  song: SongAST;
  token?: string;
}

const VIEWS: Array<{ id: StudioView; label: string }> = [
  { id: 'score', label: 'Score' },
  { id: 'tab', label: 'Tab' },
  { id: 'chart', label: 'Chord chart' },
];

export function StudioScreen({ doc, song, token }: StudioScreenProps) {
  const phone = useMedia(PHONE);
  const studio = useStudio({ doc, song, shared: Boolean(token), phone });
  if (phone) return <PhoneStudio studio={studio} token={token} />;

  const { player, writer, task, focus } = studio;
  const go = (screen: SongScreen) => goTo(song.id, token, screen);
  const chart = studio.view === 'chart' && !studio.showRhythm;
  return (
    <div data-print-flow className="flex h-dvh flex-col overflow-hidden">
      {!focus && <StudioHeader studio={studio} token={token} />}
      {!focus && !token && <ProgressStrip />}
      <div data-print-flow className="flex min-h-0 flex-1 max-lg:flex-col-reverse">
        <ScoreStage studio={studio} view={chart ? 'chart' : 'score'} />
        <StudioPanel studio={studio} token={token} />
      </div>
      {studio.fretboard && <FretboardStrip song={song} tuning={studio.tuning} capo={studio.capo} at={player.at} />}
      <StudioMessages studio={studio} onSignIn={openAccount} />
      {!focus && task && (
        <ToolRow label="Tools">
          {writer.suggestion ? (
            <SuggestionBar writer={writer} />
          ) : (
            <>
              {task === 'write' && <WriteTools writer={writer} range={studio.range} />}
              {toolsFor(task, studio, go).map((tool) => (
                <ToolButton key={tool.label} tool={tool} openPanel={studio.panel} onPanel={studio.openPanel} />
              ))}
            </>
          )}
        </ToolRow>
      )}
      <Dock
        song={song}
        player={player}
        waiting={studio.wait.on}
        onPlay={studio.press}
        tasks={tasksFor(studio)}
        task={task}
        onTask={studio.changeTask}
        focus={focus}
        onLeaveFocus={studio.leaveFocus}
      />
    </div>
  );
}

function StudioHeader({ studio, token }: { studio: Studio; token?: string }) {
  const { song, tuning, capo, view, signedIn } = studio;
  const tab = 'flex min-h-header shrink-0 items-center px-4 font-bold whitespace-nowrap';
  const quiet = 'flex min-h-12 shrink-0 items-center px-2.5 font-semibold';
  return (
    <header data-chrome className="flex min-h-header shrink-0 items-center gap-x-[22px] bg-red pl-6 text-white max-xl:flex-wrap max-xl:pl-4">
      {token ? (
        <span className="text-[20px] font-black [font-stretch:115%]">Quiver</span>
      ) : (
        <BackLink href="/">Songs</BackLink>
      )}
      <h1 title={song.title} className="type-title max-w-[400px] min-w-[130px] truncate text-title max-xl:max-w-[60%]">
        <SongTitle studio={studio} />
      </h1>
      <p className="min-w-[200px] leading-tight">
        <button
          type="button"
          aria-expanded={studio.panel === 'tuning'}
          onClick={(e) => studio.openPanel('tuning', e.currentTarget)}
          className="relative font-medium underline underline-offset-4 after:absolute after:inset-x-0 after:-inset-y-3 after:content-['']"
        >
          {tuningLabel(tuning)}, {capoLabel(capo)}
        </button>
        . {pitchSentence(song, tuning, capo)}
      </p>
      <nav aria-label="Views" className="ml-auto flex shrink-0 overflow-x-auto pr-3 no-scrollbar max-xl:-ml-4 max-xl:w-[calc(100%+16px)]">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            aria-pressed={view === v.id}
            onClick={() => studio.setView(v.id)}
            className={`${tab} ${view === v.id ? 'bg-white text-red' : ''}`}
          >
            {v.label}
          </button>
        ))}
        {!token && signedIn && hasOriginalPdf(song) && (
          <Link href={songPath(song.id, 'original')} className={tab}>
            Original
          </Link>
        )}
        <Link href={screenPath(song.id, token, 'campfire')} className={tab}>
          Campfire
        </Link>
        <button type="button" onClick={() => window.print()} className={`${quiet} ml-3.5 max-xl:ml-auto`}>
          Print
        </button>
        <button type="button" onClick={studio.enterFocus} className={quiet}>
          Focus
        </button>
        {!token && (
          <Link
            href={`/account?return=${encodeURIComponent(songPath(song.id))}`}
            className={quiet}
          >
            {signedIn ? 'Account' : 'Sign in'}
          </Link>
        )}
      </nav>
    </header>
  );
}
