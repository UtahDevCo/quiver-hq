import type { SongAST } from '@music-core';
import { Message } from '@/ui/message.tsx';
import { ChordChart } from './chord-chart.tsx';
import { LyricView } from './lyric-view.tsx';
import { ScoreView } from './score-view.tsx';
import { goTo } from './tools.ts';
import type { Studio } from './use-studio.ts';

export type StageView = 'score' | 'chart' | 'lyrics';

export function ScoreStage({ studio, view }: { studio: Studio; view: StageView }) {
  const { player, writer, song, tuning, capo } = studio;
  const shown = writer.suggestion && writer.showAfter ? writer.suggestion.after : song;
  return (
    <main data-print-flow className="relative min-h-0 min-w-0 flex-1 bg-white">
      <h1 className="type-title mb-4 hidden text-[32px] print:block">{song.title}</h1>
      <ScoreView
        player={player}
        hidden={view !== 'score'}
        selection={studio.writing ? writer.selection : null}
        outline={writer.suggestion?.range ?? null}
        chordNames={studio.chordNames}
        onPickNote={studio.pickNote}
        onPickChord={(_, at) => studio.pickChord(at)}
        footer={<Credit song={song} />}
      />
      {view !== 'score' && (
        <div data-print-flow className="absolute inset-0 overflow-y-auto bg-white">
          {view === 'lyrics' ? (
            <LyricView song={shown} at={player.at} onSeek={player.seek} onAddWords={studio.canSave ? () => goTo(shown.id, undefined, 'words') : undefined} />
          ) : (
            <ChordChart
              song={shown}
              tuning={tuning}
              capo={capo}
              concertNames={studio.concertNames}
              at={player.at}
              phone={studio.phone}
              onSeek={player.seek}
            />
          )}
        </div>
      )}
    </main>
  );
}

function Credit({ song }: { song: SongAST }) {
  if (!song.rights?.credit) return null;
  return (
    <p className="mt-6 max-w-3xl text-support leading-snug">
      {song.rights.credit}
      {song.arranger && ` ${song.arranger}.`}{' '}
      {song.rights.sourceUrl && (
        <a data-chrome href={song.rights.sourceUrl} target="_blank" rel="noreferrer" className="underline underline-offset-4">
          See the source
        </a>
      )}
    </p>
  );
}

/** Problems worth interrupting for. They sit above the tool row and push the score up, never over it. */
export function StudioMessages({ studio, onSignIn }: { studio: Studio; onSignIn: () => void }) {
  const { writer, doc, wait, shared, signedIn } = studio;
  if (writer.problem) {
    return (
      <Strip>
        <Message title={writer.problem.title} action="OK" onAction={writer.dismissProblem}>
          {writer.problem.body}
        </Message>
      </Strip>
    );
  }
  if (doc.saveError) {
    return (
      <Strip>
        <Message title="Your last change isn’t saved" action="Save again" onAction={() => void doc.flush().catch(() => undefined)}>
          {navigator.onLine ? doc.saveError : 'You’re offline. It saves when you’re back.'}
        </Message>
      </Strip>
    );
  }
  if (wait.mic === 'blocked' && wait.on) {
    return (
      <Strip>
        <Message title="Your microphone is blocked" action="Try again" onAction={wait.retry}>
          Allow it in your browser’s site settings, then try again. Until then, press Skip note or the space bar to move on.
        </Message>
      </Strip>
    );
  }
  if (doc.changedForVisit && !signedIn && !shared) {
    return (
      <Strip>
        <Message kind="empty" title="This change lasts until you leave" action="Sign in to keep changes" onAction={onSignIn}>
          Songs you change while signed in are saved to your own copy.
        </Message>
      </Strip>
    );
  }
  return null;
}

function Strip({ children }: { children: React.ReactNode }) {
  return (
    <div data-chrome className="shrink-0 border-t-2 border-navy">
      {children}
    </div>
  );
}
