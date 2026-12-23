import { useMemo } from 'react';
import { recommendCapoSweetSpots, type GuitarTuning, type SongAST } from '@music-core';
import { songChords } from '@/lib/song-shape.ts';
import { TUNINGS, pitchOffset, pitchSentence, pretty, tuningLabel } from '@/lib/music-text.ts';

interface TuningPanelProps {
  song: SongAST;
  tuning: GuitarTuning;
  capo: number;
  onTuning: (tuning: GuitarTuning) => void;
  onCapo: (capo: number) => void;
}

const CAPOS = [0, 1, 2, 3, 4, 5, 6, 7];

export function TuningPanel({ song, tuning, capo, onTuning, onCapo }: TuningPanelProps) {
  const tunings = TUNINGS.some((t) => t.id === tuning.id) ? TUNINGS : [tuning, ...TUNINGS];
  const matching = CAPOS.find((c) => pitchOffset(song, tuning, c) === 0);
  const suggestions = useMemo(
    () =>
      recommendCapoSweetSpots(songChords(song), tuning, song.capo)
        .filter((r) => r.openChordCount > 0 && r.capo <= 7)
        .slice(0, 3),
    [song, tuning],
  );
  return (
    <>
      <label className="block font-bold">
        My tuning
        <select
          value={tuning.id}
          onChange={(e) => onTuning(tunings.find((t) => t.id === e.target.value)!)}
          className="field mt-1.5 w-full font-bold"
        >
          {tunings.map((t) => (
            <option key={t.id} value={t.id}>
              {tuningLabel(t)}
            </option>
          ))}
        </select>
      </label>
      <div role="group" aria-label="Capo" className="mt-4">
        <span className="font-bold">Capo</span>
        <div className="mt-1.5 grid grid-cols-4 gap-1">
          {CAPOS.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={capo === c}
              onClick={() => onCapo(c)}
              className={`h-12 font-extrabold ${capo === c ? 'bg-navy text-white' : 'bg-white'}`}
            >
              {c === 0 ? 'None' : c}
            </button>
          ))}
        </div>
      </div>
      <p aria-live="polite" className="mt-4 text-[19px] leading-snug font-bold">
        {pitchSentence(song, tuning, capo)}
      </p>
      {matching !== undefined && matching !== capo && (
        <button type="button" onClick={() => onCapo(matching)} className="btn-quiet mt-1">
          {matching === 0 ? 'Take the capo off to match it' : `Use capo ${matching} to match it`}
        </button>
      )}
      {suggestions.length > 0 && (
        <section className="mt-5">
          <h3 className="text-row font-black">Easier shapes at the same pitch</h3>
          <p className="mt-1 mb-2 leading-snug">For strumming. The tab keeps the shapes it was written with.</p>
          {suggestions.map((r) => (
            <div key={r.capo} className="border-t-2 border-navy py-2.5">
              <b className="font-extrabold">{r.capo === 0 ? 'No capo' : `Capo ${r.capo}`}</b>
              <p className="leading-snug">
                {r.openChordCount} of {r.totalUniqueChords} are open chords: {pretty(r.transposedChords.slice(0, 6).join(', '))}
              </p>
            </div>
          ))}
        </section>
      )}
    </>
  );
}
