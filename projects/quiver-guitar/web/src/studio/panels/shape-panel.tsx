import { useState } from 'react';
import {
  applyScopedVoicingReplace,
  getVoicingsForChord,
  type GuitarTuning,
  type ReplaceScope,
  type SongAST,
  type Voicing,
} from '@music-core';
import { previewVoicingStrum } from '@/audio/strumSynth.ts';
import { pretty } from '@/lib/music-text.ts';
import { flattenBeats, shapeFor, songChords, type FlatBeat } from '@/lib/song-shape.ts';
import { ChordDiagram } from '@/ui/chord-diagram.tsx';
import { Message } from '@/ui/message.tsx';

interface ShapePanelProps {
  song: SongAST;
  tuning: GuitarTuning;
  capo: number;
  custom: Voicing[];
  /** The beat whose chord is being changed. */
  target: FlatBeat | undefined;
  onPick: (at: FlatBeat) => void;
  onChange: (next: SongAST) => void;
}

const SCOPES: Array<{ id: ReplaceScope; label: string }> = [
  { id: 'beat', label: 'This chord' },
  { id: 'section', label: 'This section' },
  { id: 'song', label: 'Whole song' },
];

function clearNarrower(song: SongAST, chord: string, scope: ReplaceScope, sectionId: string): SongAST {
  if (scope === 'beat') return song;
  const overrides = { ...song.voicingOverrides };
  for (const beat of flattenBeats(song)) {
    if (beat.chord !== chord || (scope === 'section' && beat.section.id !== sectionId)) continue;
    delete overrides[`${beat.chordStart.bar}:${beat.chordStart.beat}`];
    if (scope === 'song') delete overrides[`${beat.section.id}:${chord}`];
  }
  return { ...song, voicingOverrides: overrides };
}

export function ShapePanel({ song, tuning, capo, custom, target, onPick, onChange }: ShapePanelProps) {
  const [scope, setScope] = useState<ReplaceScope>('song');
  const chords = songChords(song);
  if (!target?.chord) {
    return (
      <Message kind="empty" title="No chord here">
        Move to a bar with a chord name, or click one on the score.
      </Message>
    );
  }
  const { chord, section, chordStart } = target;
  const now = shapeFor(song, target, tuning);
  const shapes = getVoicingsForChord(chord, tuning, custom);
  const choose = (voicing: Voicing) => {
    previewVoicingStrum(voicing, tuning.strings, capo);
    onChange(
      applyScopedVoicingReplace(clearNarrower(song, chord, scope, section.id), chord, voicing, scope, {
        sectionId: section.id,
        measureIndex: chordStart.bar,
        beatIndex: chordStart.beat,
      }),
    );
  };
  return (
    <>
      <div role="group" aria-label="Chord" className="mb-3 flex flex-wrap gap-1">
        {chords.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={c === chord}
            onClick={() => onPick(flattenBeats(song).find((b) => b.chord === c)!)}
            className={`min-h-11 min-w-11 px-3 font-extrabold ${c === chord ? 'bg-navy text-white' : 'bg-white'}`}
          >
            {pretty(c)}
          </button>
        ))}
      </div>
      <div role="group" aria-label="Where to use it" className="mb-3 grid grid-cols-3 gap-1">
        {SCOPES.map((s) => (
          <button
            key={s.id}
            type="button"
            aria-pressed={scope === s.id}
            onClick={() => setScope(s.id)}
            className={`min-h-12 px-1 leading-tight font-bold ${scope === s.id ? 'bg-navy text-white' : 'bg-white'}`}
          >
            {s.label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-1">
        {shapes.map((v) => {
          const selected = v.frets.join() === now?.frets.join();
          return (
            <button
              key={v.frets.join()}
              type="button"
              aria-pressed={selected}
              onClick={() => choose(v)}
              className={`flex flex-col items-start gap-2 p-3 text-left ${selected ? 'bg-navy text-white' : 'bg-white'}`}
            >
              <ChordDiagram frets={v.frets} selected={selected} accent size={112} label={chord} />
              <span className="text-support leading-tight font-semibold">{pretty(v.name)}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}
