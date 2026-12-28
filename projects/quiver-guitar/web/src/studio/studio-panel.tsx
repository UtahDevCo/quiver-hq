import type { ReactNode } from 'react';
import { barsLabel, capitalize, pretty } from '@/lib/music-text.ts';
import { useRenameOpen } from '@/state/use-rename.ts';
import { NameForm } from '@/ui/name-form.tsx';
import { Panel } from '@/ui/panel.tsx';
import { BackingPanel } from './panels/backing-panel.tsx';
import { ChangesPanel } from './panels/changes-panel.tsx';
import { ExportPanel } from './panels/export-panel.tsx';
import { NextPanel } from './panels/next-panel.tsx';
import { NotesPanel } from './panels/notes-panel.tsx';
import { ReviewPanel } from './panels/review-panel.tsx';
import { ShapePanel } from './panels/shape-panel.tsx';
import { SharePanel } from './panels/share-panel.tsx';
import { TunerPanel } from './panels/tuner-panel.tsx';
import { TuningPanel } from './panels/tuning-panel.tsx';
import type { PanelName } from './tool-row.tsx';
import { screenPath } from './tools.ts';
import type { Studio } from './use-studio.ts';

interface PanelContent {
  title: string;
  hint?: string;
  body: ReactNode;
}

function contentFor(name: PanelName, s: Studio, token?: string): PanelContent {
  const { song, tuning, capo, player, now } = s;
  switch (name) {
    case 'name':
      return { title: 'Song and artist', body: <NamePanel studio={s} /> };
    case 'tuning':
      return {
        title: 'Tuning and capo',
        hint: 'Set these once. The app works out the rest.',
        body: <TuningPanel song={song} tuning={tuning} capo={capo} onTuning={s.setTuning} onCapo={s.setCapo} />,
      };
    case 'tuner':
      return {
        title: 'Tuner',
        hint: 'Matched to your guitar’s tuning. Choose a string, then play it.',
        body: <TunerPanel tuning={tuning} />,
      };
    case 'changes':
      return {
        title: 'Chord changes',
        hint: 'Switch between two chords for one minute. The clock starts on your first strum.',
        body: (
          <ChangesPanel
            song={song}
            tuning={tuning}
            hrefFor={(pair) => {
              const [path, hash] = screenPath(song.id, token, 'changes').split('#');
              return `${path}?pair=${encodeURIComponent(pair)}${hash ? `#${hash}` : ''}`;
            }}
          />
        ),
      };
    case 'review':
      return {
        title: 'Review',
        hint: 'Bars you marked as hard, spaced out so they stick.',
        body: <ReviewPanel song={song} range={s.range} speed={player.speed} onPractice={player.setLoop} />,
      };
    case 'backing':
      return {
        title: 'Backing track',
        hint: 'Add a recording and it’s shifted to match your tuning and capo.',
        body: <BackingPanel song={song} track={s.track} update={s.doc.update} />,
      };
    case 'shape':
      return {
        title: 'Change a shape',
        hint: 'Pick another way to play a chord, then choose where it applies.',
        body: (
          <ShapePanel song={song} tuning={tuning} capo={capo} custom={s.voicings} target={now} onPick={player.seek} onChange={s.doc.update} />
        ),
      };
    case 'next':
      return now?.chord
        ? {
            title: 'What comes next',
            hint: `You’re on ${pretty(now.chord)}. These lead on smoothly.`,
            body: <NextPanel song={song} tuning={tuning} capo={capo} chord={now.chord} />,
          }
        : { title: 'What comes next', hint: 'Move to a bar with a chord name to see what follows it.', body: null };
    case 'notes':
      return {
        title: 'Notes',
        hint: `${capitalize(barsLabel(player.at.bar, player.at.bar))}. Only you can see this.`,
        body: <NotesPanel song={song} bar={player.at.bar} onSeek={(bar) => player.seek({ bar, beat: 0 })} />,
      };
    case 'share':
      return {
        title: 'Share a link',
        hint: 'Anyone with the link can play this song. They can’t change it.',
        body: <SharePanel song={song} flush={s.doc.flush} />,
      };
    case 'export':
      return { title: 'Export', hint: 'Take this song to another app.', body: <ExportPanel song={song} tuning={tuning} /> };
  }
}

function NamePanel({ studio }: { studio: Studio }) {
  const { song, doc, closePanel } = studio;
  const rename = useRenameOpen(doc);
  return <NameForm song={song} onSave={(names) => rename(song.id, names)} onClose={closePanel} />;
}

export function StudioPanel({ studio, token }: { studio: Studio; token?: string }) {
  if (!studio.panel) return null;
  const { title, hint, body } = contentFor(studio.panel, studio, token);
  return (
    <Panel key={studio.panel} title={title} hint={hint} onClose={studio.closePanel}>
      {body}
    </Panel>
  );
}
