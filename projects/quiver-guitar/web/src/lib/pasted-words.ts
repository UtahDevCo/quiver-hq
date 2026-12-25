import { HARD_HYPHEN, splitWord } from './syllables.ts';

export interface Syllable {
  /** Ends in a hyphen when the word goes on. */
  text: string;
  /** Opens a line of the words. */
  opensLine: boolean;
}

export interface PastedWord {
  /** What the player's own split is remembered under. */
  key: string;
  parts: string[];
}

const HEADING = /^(verse|chorus|refrain|bridge|intro|outro|ending|tag|coda|interlude|instrumental|solo|(pre|post)[- ]?chorus)\b[\s\dx().:]*$/i;
const CHORD = /^[A-G][#b♯♭]?(m|maj|min|dim|aug|sus|add|M|°|ø|\+)?\d*(sus|add|maj|b|#)?\d*(\/[A-G][#b♯♭]?)?$/;

function isMusic(line: string): boolean {
  if (/^\[[^\]]*\]$/.test(line) || HEADING.test(line)) return true;
  const tokens = line.split(/[\s|]+/).filter((t) => t && !/^(-+|%|\/+|N\.?C\.?|x\d+)$/i.test(t));
  return tokens.length > 0 ? tokens.every((t) => CHORD.test(t)) && !/^A$/.test(line) : /[|%]/.test(line);
}

const keyFor = (word: string) => word.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

function partsOf(word: string, splits: Record<string, string>): string[] {
  const own = splits[keyFor(word)];
  if (own) return applySplit(word, own);
  const halves = word.split(/(?<=[\p{L}\p{N}])[-\u2010\u2011](?=[\p{L}\p{N}])/u);
  return halves.flatMap((half, i) => {
    const parts = splitWord(half);
    if (i < halves.length - 1) parts[parts.length - 1] += HARD_HYPHEN;
    return parts;
  });
}

/** Cuts a word where the player's hyphens are, keeping its own capitals and punctuation. */
function applySplit(word: string, split: string): string[] {
  const lengths = split.split('-').map((s) => s.length);
  const lead = /^[^\p{L}\p{N}]*/u.exec(word)![0].length;
  let from = 0;
  return lengths.map((n, i) => {
    const to = i === lengths.length - 1 ? word.length : (i === 0 ? lead : from) + n;
    const part = word.slice(from, to);
    from = to;
    return part;
  });
}

/** The letters have to stay the same, because only where they're cut is up to the player. */
export function readSplit(key: string, typed: string): string | null {
  const split = typed.trim().toLowerCase().replace(/[\s·-]+/g, '-').replace(/^-|-$/g, '');
  return split.replaceAll('-', '') === key ? split : null;
}

/** Lines of words. Chords, section names and blank lines are left out. */
export function readPastedWords(text: string, splits: Record<string, string> = {}): PastedWord[][] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !isMusic(line))
    .map((line) =>
      line
        .replace(/\[[^\]]*\]/g, '')
        .split(/\s+/)
        .filter((word) => /[\p{L}\p{N}]/u.test(word))
        .map((word) => ({ key: keyFor(word), parts: partsOf(word, splits) })),
    )
    .filter((line) => line.length > 0);
}

export function syllablesOf(lines: PastedWord[][]): Syllable[] {
  return lines.flatMap((line) =>
    line.flatMap((word, w) =>
      word.parts.map((part, i) => ({
        text: i < word.parts.length - 1 && !part.endsWith(HARD_HYPHEN) ? `${part}-` : part,
        opensLine: w === 0 && i === 0,
      })),
    ),
  );
}
