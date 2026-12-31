import {
  openingChord,
  resolveVoicingForBeat,
  type Beat,
  type GuitarTuning,
  type Measure,
  type Section,
  type SongAST,
  type Voicing,
} from '@music-core';

export interface FlatBeat {
  bar: number;
  beat: number;
  section: Section;
  chord?: string;
  /** Where that chord's name is written. Shape choices for a single chord are stored there. */
  chordStart: { bar: number; beat: number };
  data: Beat;
}

export function measuresOf(song: SongAST): Measure[] {
  return song.sections.flatMap((s) => s.measures);
}

export function barCount(song: SongAST): number {
  return song.sections.reduce((n, s) => n + s.measures.length, 0);
}

/** Whether there's a PDF to look at. Songs added from other files keep those, but have no page to show. */
export function hasOriginalPdf(song: SongAST): boolean {
  return song.sourceDocument?.kind === 'pdf';
}

/** Every beat in order, each carrying the chord that is sounding over it. */
export function flattenBeats(song: SongAST): FlatBeat[] {
  const out: FlatBeat[] = [];
  let chord: string | undefined;
  let chordStart = { bar: 0, beat: 0 };
  for (const section of song.sections) {
    for (const measure of section.measures) {
      const opening = openingChord(measure, chord ?? '');
      if (opening && opening !== chord) {
        chord = opening;
        chordStart = { bar: measure.index, beat: 0 };
      }
      measure.beats.forEach((data, beat) => {
        if (data.chord) {
          chord = data.chord;
          chordStart = { bar: measure.index, beat };
        }
        out.push({ bar: measure.index, beat, section, chord, chordStart, data });
      });
    }
  }
  return out;
}

export function beatAt(song: SongAST, at: { bar: number; beat: number }): FlatBeat | undefined {
  const inBar = flattenBeats(song).filter((b) => b.bar === at.bar);
  return inBar[Math.min(at.beat, inBar.length - 1)];
}

export function shapeFor(song: SongAST, at: Pick<FlatBeat, 'section' | 'chordStart' | 'chord'>, tuning: GuitarTuning): Voicing | undefined {
  if (!at.chord || at.chord === 'N.C.') return undefined;
  return resolveVoicingForBeat(song, at.section.id, at.chordStart, at.chord, tuning);
}

export function songChords(song: SongAST): string[] {
  const seen = new Set<string>();
  for (const b of flattenBeats(song)) if (b.chord && b.chord !== 'N.C.') seen.add(b.chord);
  return [...seen];
}

export interface BarGroup {
  label: string;
  from: number;
  to: number;
}

const MAX_SINGLE_BARS = 16;

/** Up to 16 bars get a button each. Longer songs show named sections, or equal groups when sections say nothing. */
export function barGroups(song: SongAST): BarGroup[] {
  const total = barCount(song);
  if (total <= MAX_SINGLE_BARS) {
    return Array.from({ length: total }, (_, i) => ({ label: String(i + 1), from: i, to: i }));
  }
  const named = song.sections.filter((s) => s.measures.length > 0);
  if (named.length > 1 && named.length <= MAX_SINGLE_BARS && named.every((s) => s.name.trim())) {
    return named.map((s) => ({
      label: s.name.trim(),
      from: s.measures[0].index,
      to: s.measures[s.measures.length - 1].index,
    }));
  }
  const size = [2, 4, 8, 16, 32].find((n) => total / n <= 12) ?? Math.ceil(total / 12);
  return Array.from({ length: Math.ceil(total / size) }, (_, i) => {
    const from = i * size;
    const to = Math.min(total, from + size) - 1;
    return { label: from === to ? `${from + 1}` : `${from + 1} to ${to + 1}`, from, to };
  });
}

export interface ChordSpan {
  chord: string;
  bar: number;
  beat: number;
  section: Section;
  chordStart: { bar: number; beat: number };
  /** Length in whole notes. */
  length: number;
  words: string;
}

export function joinWords(tokens: string[]): string {
  return tokens
    .map((t) => t.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/- (?=\S)/g, '')
    .replace(/\u2011 (?=\S)/g, '\u2011')
    .trim();
}

export function beatLength(beat: Beat): number {
  return (1 / beat.duration) * (beat.dotted ? 1.5 : 1) * (beat.triplet ? 2 / 3 : 1);
}

/** One span per chord change, however many bars it lasts. A new section, or a shape picked for one chord, also starts one. */
export function chordSpans(song: SongAST): ChordSpan[] {
  const spans: ChordSpan[] = [];
  let current: (ChordSpan & { tokens: string[] }) | null = null;
  const close = () => {
    if (current) {
      const { tokens, ...span } = current;
      spans.push({ ...span, words: joinWords(tokens) });
    }
  };
  const hasOwnShape = (at: FlatBeat['chordStart']) => Boolean(song.voicingOverrides?.[`${at.bar}:${at.beat}`]);
  const sameStart = (a: FlatBeat['chordStart'], b: FlatBeat['chordStart']) => a.bar === b.bar && a.beat === b.beat;
  for (const b of flattenBeats(song)) {
    const chord = b.chord ?? '';
    const reshaped =
      current && !sameStart(current.chordStart, b.chordStart) && (hasOwnShape(current.chordStart) || hasOwnShape(b.chordStart));
    if (!current || current.section !== b.section || current.chord !== chord || reshaped) {
      close();
      current = { chord, bar: b.bar, beat: b.beat, section: b.section, chordStart: b.chordStart, length: 0, words: '', tokens: [] };
    }
    current.length += beatLength(b.data);
    if (b.data.lyric) current.tokens.push(b.data.lyric);
  }
  close();
  return spans;
}

const ROW_BARS = 4;
const WIDEST_BARS = 2;

/** Rows of about four bars. A long-held chord counts as two, so it never pushes the changes around it off the row. */
export function chordRows(song: SongAST): Array<Array<ChordSpan & { width: number }>> {
  const spans = chordSpans(song);
  const bar = spans.reduce((n, s) => n + s.length, 0) / Math.max(1, barCount(song));
  const rows: Array<Array<ChordSpan & { width: number }>> = [];
  let filled = 0;
  for (const span of spans) {
    const width = Math.min(span.length / bar, WIDEST_BARS);
    if (rows.length === 0 || filled + width / 2 > ROW_BARS) {
      rows.push([]);
      filled = 0;
    }
    rows.at(-1)!.push({ ...span, width });
    filled += width;
  }
  return rows;
}

export interface LyricLine {
  /** How many bars into the singing it starts. Each extra verse adds the bars it's sung over. */
  start: number;
  /** 0 is the first time through the music. */
  verse: number;
  from: number;
  to: number;
  bits: Array<{ chord: string; words: string }>;
}

const PHRASE_LETTERS = 18;
const LONG_LINE_LETTERS = 44;
const LINE_BARS = 4;

const wordAt = (beat: Beat, verse: number) => (verse === 0 ? beat.lyric : beat.verses?.[verse - 1])?.trim() ?? '';
const goesOn = (word: string) => /[-\u2011]$/.test(word);

/** The bars in the order they're sung. Every verse after the first covers only the bars that have its words. */
function sungBeats(song: SongAST): Array<{ verse: number; beats: FlatBeat[] }> {
  const beats = flattenBeats(song);
  const verses = 1 + beats.reduce((n, b) => Math.max(n, b.data.verses?.length ?? 0), 0);
  return Array.from({ length: verses }, (_, verse) => {
    if (verse === 0) return { verse, beats };
    const sung = beats.filter((b) => wordAt(b.data, verse));
    return { verse, beats: sung.length === 0 ? [] : beats.filter((b) => b.bar >= sung[0].bar && b.bar <= sung.at(-1)!.bar) };
  });
}

const barsIn = (beats: FlatBeat[]) => (beats.length === 0 ? 0 : beats.at(-1)!.bar - beats[0].bar + 1);

/** The bars each verse is sung over. */
export function sungBarRanges(song: SongAST): Array<{ from: number; to: number }> {
  return sungBeats(song).flatMap(({ beats }) => (beats.length === 0 ? [] : [{ from: beats[0].bar, to: beats.at(-1)!.bar }]));
}

/** How many bars it takes to sing every verse. */
export function sungBarCount(song: SongAST): number {
  return sungBeats(song).reduce((n, v) => n + barsIn(v.beats), 0);
}

export function lyricLines(song: SongAST): LyricLine[] {
  let start = 0;
  return sungBeats(song).flatMap(({ verse, beats }) => {
    const lines = linesOf(beats, verse, start);
    start += barsIn(beats);
    return lines;
  });
}

/** Starts a line where the player did. Otherwise it breaks where a singer would breathe: after punctuation, or before a capital that opens the next line. */
function linesOf(beats: FlatBeat[], verse: number, start0: number): LyricLine[] {
  const firstBar = beats[0]?.bar ?? 0;
  const marked = beats.some((b) => b.data.lineStarts?.includes(verse));
  const lines: LyricLine[] = [];
  let tokens: string[][] = [];
  let section: Section | undefined;
  let letters = 0;
  let lastWord = '';

  const start = (b: FlatBeat) => {
    finish();
    lines.push({ start: start0 + b.bar - firstBar, verse, from: b.bar, to: b.bar, bits: [] });
    tokens = [];
    letters = 0;
    lastWord = '';
  };
  const finish = () => {
    lines.at(-1)?.bits.forEach((bit, i) => {
      bit.words = joinWords(tokens[i]);
    });
  };
  const opensPhrase = (word: string) =>
    letters >= PHRASE_LETTERS &&
    !goesOn(lastWord) &&
    (/[,.;:!?]["'”’)]*$/.test(lastWord) || (/^["'“‘(]*[A-Z]/.test(word) && !/^I\b/.test(word)));

  for (const b of beats) {
    const line = lines.at(-1);
    const word = wordAt(b.data, verse);
    const opens = marked ? letters > 0 && b.data.lineStarts?.includes(verse) : word && opensPhrase(word);
    const full = line && b.beat === 0 && !goesOn(lastWord) && ((!marked && letters >= LONG_LINE_LETTERS) || (letters === 0 && b.bar - line.from >= LINE_BARS));
    if (!line || (b.section !== section && !(marked && letters > 0)) || full || opens) start(b);
    section = b.section;
    const current = lines.at(-1)!;
    const chord = b.chord ?? '';
    current.to = b.bar;
    if (current.bits.at(-1)?.chord !== chord) {
      current.bits.push({ chord, words: '' });
      tokens.push([]);
    }
    if (!word) continue;
    tokens.at(-1)!.push(word);
    letters += word.length;
    lastWord = word;
  }
  finish();
  return lines;
}

export function hasWords(song: SongAST): boolean {
  return flattenBeats(song).some((b) => Boolean(b.data.lyric?.trim() || b.data.verses?.some((v) => v.trim())));
}
