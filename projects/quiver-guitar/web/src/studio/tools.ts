import { navigate, sharedPath, songPath, type SongScreen } from '@/lib/router.ts';
import { hasOriginalPdf, hasWords } from '@/lib/song-shape.ts';
import type { Task } from './dock.tsx';
import type { Tool } from './tool-row.tsx';
import type { Studio } from './use-studio.ts';

export function toolsFor(task: Task, s: Studio, go: (screen: SongScreen) => void): Tool[] {
  const { player, wait } = s;
  if (task === 'practice') {
    return [
      { kind: 'switch', label: 'Metronome', on: player.metronome, onToggle: () => player.setMetronome(!player.metronome) },
      { kind: 'switch', label: 'Wait for my notes', on: wait.on, onToggle: wait.toggle },
      { kind: 'switch', label: 'Hide numbers', on: s.hideNumbers, onToggle: () => s.setHideNumbers(!s.hideNumbers) },
      { kind: 'switch', label: 'Speed up each pass', on: player.speedUp, onToggle: player.toggleSpeedUp },
      { kind: 'panel', label: 'Tuner', panel: 'tuner' },
      { kind: 'panel', label: 'Chord changes', panel: 'changes' },
      ...(s.shared ? [] : [{ kind: 'panel', label: 'Review', panel: 'review' } as const, { kind: 'panel', label: 'Backing track', panel: 'backing' } as const]),
    ];
  }
  if (task === 'chords') {
    return [
      { kind: 'switch', label: 'Fretboard', on: s.fretboard, onToggle: () => s.setFretboard(!s.fretboard) },
      { kind: 'panel', label: 'Change a shape', panel: 'shape' },
      { kind: 'panel', label: 'What comes next', panel: 'next' },
      { kind: 'switch', label: 'Concert pitch names', on: s.concertNames, onToggle: () => s.setConcertNames(!s.concertNames) },
      {
        kind: 'switch',
        label: 'Show rhythm',
        on: s.showRhythm && s.view !== 'score',
        onToggle: () => {
          const on = s.showRhythm && s.view !== 'score';
          s.setShowRhythm(!on);
          if (!on) s.setView('chart');
        },
      },
      ...(s.shared ? [] : [{ kind: 'action', label: 'Chord finder', onClick: () => go('chords') } as const]),
    ];
  }
  if (task === 'write') {
    return [
      { kind: 'panel', label: 'Notes', panel: 'notes' },
      { kind: 'action', label: hasWords(s.song) ? 'Change the words' : 'Add the words', onClick: () => go('words') },
      ...(hasOriginalPdf(s.song) ? [{ kind: 'action', label: 'Fix mistakes', onClick: () => go('fix') } as const] : []),
      { kind: 'action', label: hasOriginalPdf(s.song) ? 'Check against PDF' : 'Add the original PDF', onClick: () => go('original') },
    ];
  }
  return [
    ...(s.shared ? [] : [{ kind: 'panel', label: 'Share a link', panel: 'share' } as const]),
    { kind: 'panel', label: 'Export', panel: 'export' },
    { kind: 'action', label: 'Print', onClick: () => window.print() },
  ];
}

/** Write is left out of shared links, which can't be changed. Visitors who choose it are asked to sign in. */
export function tasksFor(s: Studio): Task[] {
  return s.shared ? ['practice', 'chords', 'share'] : ['practice', 'chords', 'write', 'share'];
}

export function screenPath(songId: string, token: string | undefined, screen: SongScreen = 'studio'): string {
  return token ? sharedPath(token, screen) : songPath(songId, screen);
}

export function goTo(songId: string, token: string | undefined, screen: SongScreen): void {
  navigate(screenPath(songId, token, screen));
}
