import { useMemo } from 'react';
import {
  getNextChordSuggestions,
  getShapeKey,
  parseKeySignature,
  type GuitarTuning,
  type SongAST,
} from '@music-core';
import { previewVoicingStrum } from '@/audio/strumSynth.ts';
import { pretty } from '@/lib/music-text.ts';
import { describeMove } from '@/screens/chords/chord-data.ts';
import { ChordDiagram } from '@/ui/chord-diagram.tsx';

interface NextPanelProps {
  song: SongAST;
  tuning: GuitarTuning;
  capo: number;
  chord: string;
}

export function NextPanel({ song, tuning, capo, chord }: NextPanelProps) {
  const next = useMemo(() => {
    const key = parseKeySignature(getShapeKey(song));
    return getNextChordSuggestions(key.root, key.mode, chord, tuning).slice(0, 8);
  }, [song, chord, tuning]);
  return (
    <div className="grid grid-cols-2 gap-1">
      {next.map((s) => (
        <button
          key={s.toChord}
          type="button"
          onClick={() => previewVoicingStrum(s.voicing, tuning.strings, capo)}
          className="flex flex-col items-start bg-white p-3 text-left"
        >
          <b className="mb-1.5 text-[26px] leading-none font-black">{pretty(s.toChord)}</b>
          <ChordDiagram frets={s.voicing.frets} accent size={112} label={s.toChord} />
          <span className="mt-1.5 text-support leading-snug">{describeMove(chord, s)}</span>
        </button>
      ))}
    </div>
  );
}
