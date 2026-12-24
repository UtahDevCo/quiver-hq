import {
  TUNING_PRESETS,
  midiToNoteName,
  type GuitarProfile,
  type GuitarTuning,
  type SongAST,
} from '@music-core';

const D_STANDARD: GuitarTuning = {
  id: 'd-standard',
  name: 'D Standard',
  strings: [38, 43, 48, 53, 57, 62],
};

export const TUNINGS: GuitarTuning[] = [
  TUNING_PRESETS['e-standard'],
  TUNING_PRESETS['eb-standard'],
  D_STANDARD,
  ...Object.values(TUNING_PRESETS).filter((t) => t.id !== 'e-standard' && t.id !== 'eb-standard'),
];

/** Writes accidentals as music symbols: "Bb" to "B♭", "F#m" to "F♯m". */
export function pretty(symbol: string): string {
  return symbol.replace(/([A-G])b/g, '$1♭').replace(/([A-G])#/g, '$1♯').replace(/b(?=\d)/g, '♭').replace(/#(?=\d)/g, '♯');
}

export function tuningLabel(tuning: { name: string }): string {
  return pretty(tuning.name).replace(/ Standard$/i, ' standard');
}

export function tuningOf(profile: GuitarProfile): GuitarTuning {
  return (
    TUNINGS.find((t) => t.id === profile.tuningId) ?? {
      id: profile.tuningId,
      name: profile.tuningName,
      strings: profile.strings,
    }
  );
}

export function prefersFlats(tuning: GuitarTuning): boolean {
  return /(^|[^a-z])[a-g]b/i.test(tuning.name);
}

export function stringNames(tuning: GuitarTuning): string[] {
  return tuning.strings.map((midi) =>
    pretty(midiToNoteName(midi, prefersFlats(tuning)).replace(/-?\d+$/, '')),
  );
}

export function capoLabel(capo: number): string {
  return capo > 0 ? `capo ${capo}` : 'no capo';
}

/** Semitones between what the player will hear and the song's written pitch, or null when strings disagree. */
export function pitchOffset(song: SongAST, tuning: GuitarTuning, capo: number): number | null {
  const deltas = song.tuning.strings.map((midi, i) => (tuning.strings[i] ?? midi) + capo - (midi + song.capo));
  return deltas.every((d) => d === deltas[0]) ? deltas[0] : null;
}

const INTERVALS = [
  '',
  'half step',
  'whole step',
  'step and a half',
  'two whole steps',
  'fourth',
  'tritone',
  'fifth',
];

export function pitchSentence(song: SongAST, tuning: GuitarTuning, capo: number): string {
  const offset = pitchOffset(song, tuning, capo);
  if (offset === null) return `Written for ${tuningLabel(song.tuning)}.`;
  if (offset === 0) return 'In tune with the recording.';
  const size = Math.abs(offset);
  const words = INTERVALS[size] ? withArticle(INTERVALS[size]) : `${size} half steps`;
  return `${words} ${offset < 0 ? 'below' : 'above'} the recording.`;
}

function withArticle(words: string): string {
  if (words.startsWith('two')) return 'Two whole steps';
  return `A ${words}`;
}

export function barsLabel(from: number, to: number): string {
  return from === to ? `bar ${from + 1}` : `bars ${from + 1} to ${to + 1}`;
}

export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function dollars(amount: number | null): string {
  if (amount === null) return 'price unknown';
  return amount > 0 && amount < 0.01 ? 'less than $0.01' : `about $${amount.toFixed(2)}`;
}
