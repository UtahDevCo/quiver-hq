import {
  getNextChordSuggestions,
  getVoicingsForChord,
  noteNameToPitchClass,
  solveAltTuningVoicings,
  TUNING_PRESETS,
  type GuitarTuning,
  type KeyHarmonyExplorer,
  type KeyMode,
  type TransitionSuggestion,
  type Voicing,
} from '@music-core';
import { pretty } from '@/lib/music-text.ts';

export type Region = 'all' | 'open' | 'mid' | 'high';

export interface ChordCardData {
  chord: string;
  sub: string;
  /** Same root, other flavors. The first is the plain chord. */
  kinds?: Array<{ label: string; chord: string }>;
}

const ROLES: Record<string, string> = {
  I: 'Home',
  ii: 'Leads to the 5 chord',
  iii: 'Shares two notes with home',
  IV: 'Lifts away from home',
  V: 'Pulls back home',
  vi: 'The relative minor',
  'vii°': 'Leans hard into home',
  i: 'Home',
  'ii°': 'Leads to the 5 chord',
  III: 'The relative major',
  iv: 'Darker step away',
  v: 'Gentle pull home',
  VI: 'Wide and open',
  VII: 'Rolls back home',
};

function inRegion(frets: number[], region: Region): boolean {
  const played = frets.filter((f) => f > 0);
  const low = Math.min(...played);
  const high = Math.max(...played);
  if (region === 'open') return played.length === 0 || high <= 4;
  if (region === 'mid') return !frets.includes(0) && low >= 3 && high <= 9;
  if (region === 'high') return !frets.includes(0) && low >= 7;
  return true;
}

function distance(frets: number[], region: Region): number {
  const played = frets.filter((f) => f > 0);
  const middle = played.length ? played.reduce((a, b) => a + b, 0) / played.length : 0;
  return Math.abs(middle - { all: 0, open: 2, mid: 6, high: 10 }[region]);
}

/** The shape for a neck region, or the nearest one when that region has none. */
export function shapeInRegion(chord: string, tuning: GuitarTuning, region: Region): { voicing?: Voicing; nearest: boolean } {
  const known = getVoicingsForChord(chord, tuning);
  if (region === 'all') return { voicing: known[0], nearest: false };
  const uniform = TUNING_PRESETS['e-standard'].strings.every((s, i) => tuning.strings[i] - s === tuning.strings[0] - 40);
  const strings = uniform ? TUNING_PRESETS['e-standard'].strings : tuning.strings;
  const candidates = [...known, ...solveAltTuningVoicings(chord, strings, 0, { neckRegion: region })];
  const match = candidates.find((v) => inRegion(v.frets, region));
  if (match) return { voicing: match, nearest: false };
  return { voicing: [...candidates].sort((a, b) => distance(a.frets, region) - distance(b.frets, region))[0], nearest: true };
}

const suffix = (chord: string) => chord.replace(/^[A-G][#b]?/, '');

export function inKeyCards(explorer: KeyHarmonyExplorer): ChordCardData[] {
  return explorer.diatonic.map((d) => {
    const root = d.chord.slice(0, d.chord.length - suffix(d.chord).length);
    const plain = suffix(d.chord) || 'maj';
    const kinds = d.extensions.filter((e) => e.startsWith(root)).map((e) => ({ label: suffix(e), chord: e }));
    return { chord: d.chord, sub: ROLES[d.roman] ?? '', kinds: [{ label: plain, chord: d.chord }, ...kinds] };
  });
}

export function slashCards(explorer: KeyHarmonyExplorer): ChordCardData[] {
  return explorer.inversions.map((i) => ({
    chord: i.chord,
    sub: `${pretty(i.chord.split('/')[0])} with ${pretty(i.bassNote)} in the bass`,
  }));
}

export function borrowedCards(explorer: KeyHarmonyExplorer): ChordCardData[] {
  return explorer.colorChords.map((c) => {
    const target = pretty(c.resolvesTo.replace(/\s*\(.*\)/, ''));
    return { chord: c.chord, sub: target ? `Leads to ${target}` : c.vibe };
  });
}

function bassPitch(chord: string): number {
  return noteNameToPitchClass(chord.split('/')[1] ?? chord);
}

/** What the two chords have in common and where the bass goes, in plain words. */
export function describeMove(from: string, next: TransitionSuggestion): string {
  const shared = next.commonTones.map(pretty);
  const list = shared.length > 1 ? `${shared.slice(0, -1).join(', ')} and ${shared[shared.length - 1]}` : shared[0];
  const up = (bassPitch(next.toChord) - bassPitch(from) + 12) % 12;
  const frets = Math.min(up, 12 - up);
  const bass = frets === 0 ? 'Same bass note.' : `Bass ${up <= 6 ? 'up' : 'down'} ${frets} ${frets === 1 ? 'fret' : 'frets'}.`;
  return `${list ? `Shares ${list}.` : 'No shared notes.'} ${bass}`;
}

export function nextCards(root: string, mode: KeyMode, from: string, tuning: GuitarTuning): ChordCardData[] {
  return getNextChordSuggestions(root, mode, from, tuning).map((n) => ({ chord: n.toChord, sub: describeMove(from, n) }));
}
