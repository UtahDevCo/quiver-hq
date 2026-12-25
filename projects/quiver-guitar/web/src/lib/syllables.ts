import { syllable as countSyllables } from 'syllable';

/** Ends a syllable whose word is written with a hyphen, as in "well‑known". A plain hyphen joins and disappears. */
export const HARD_HYPHEN = '\u2011';

/** Sung lengths the counter gets wrong. */
const COUNTS: Record<string, number> = { else: 1, tongues: 1, tongue: 1, cruel: 2, fuel: 2, noel: 2, israel: 3, fire: 1, every: 2 };

const ONSETS = new Set(['bl', 'br', 'ch', 'cl', 'cr', 'dr', 'fl', 'fr', 'gl', 'gr', 'ph', 'pl', 'pr', 'sh', 'sl', 'st', 'th', 'tr', 'tw', 'wh']);
const ENDINGS = ['ing', 'ness', 'less', 'ful', 'ment'];
const DOUBLED = /([bdgmnprt])\1ing$/;

interface Vowels {
  from: number;
  to: number;
}

function vowelGroups(word: string): Vowels[] {
  return [...word.matchAll(/(?:(?<=q)u)?[aeiou]+y?|y(?![aeiou])/g)].map((m) => ({ from: m.index, to: m.index + m[0].length }));
}

function fitTo(groups: Vowels[], word: string, count: number): Vowels[] {
  const out = [...groups];
  while (out.length > count) {
    const silent = out.findLastIndex((g, i) => i > 0 && word.slice(g.from, g.to) === 'e' && /^e(s|d|ly|ment|less|ful)?$/.test(word.slice(g.from)));
    const inner = out.findLastIndex((g, i) => i > 0 && i < out.length - 1 && word.slice(g.from, g.to) === 'e');
    const drop = silent > 0 ? silent : inner > 0 ? inner : out.length - 1;
    out.splice(drop, 1);
  }
  while (out.length < count) {
    const i = out.findLastIndex((g) => g.to - g.from > 1);
    if (i < 0) break;
    const { from, to } = out[i];
    out.splice(i, 1, { from, to: to - 1 }, { from: to - 1, to });
  }
  return out;
}

function boundary(word: string, left: Vowels, right: Vowels): number {
  const between = word.slice(left.to, right.from);
  if (between.length <= 1) return right.from - between.length;
  if (/gh?t?$/.test(between) && between.includes('gh')) return right.from;
  const pair = between.slice(-2);
  return right.from - (ONSETS.has(pair) ? 2 : 1);
}

function splitLetters(word: string): string[] {
  const lower = word.toLowerCase().replace(/[’']/g, "'");
  const plain = lower.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (plain.length !== word.length) return [word];
  const count = COUNTS[plain] ?? countSyllables(plain.replace(/'/g, ''));
  if (count < 2) return [word];
  const groups = fitTo(vowelGroups(plain), plain, count);
  const cuts = groups.slice(1).map((g, i) => boundary(plain, groups[i], g));
  const ending = ENDINGS.find((e) => plain.endsWith(e));
  const at = plain.length - (ending?.length ?? 0);
  if (ending && !DOUBLED.test(plain) && at > (cuts.at(-2) ?? 0)) cuts[cuts.length - 1] = at;
  const le = /[^aeiouyl]le[sd]?$/.exec(plain);
  if (le && cuts.length > 0) cuts[cuts.length - 1] = le.index;
  return [0, ...cuts].map((from, i) => word.slice(from, cuts[i] ?? word.length));
}

/** "Amazing," becomes ["A", "maz", "ing,"], with punctuation left on the outside syllables. */
export function splitWord(word: string): string[] {
  const m = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/su.exec(word)!;
  const [, before, core, after] = m;
  if (!core) return [word];
  const parts = splitLetters(core);
  parts[0] = before + parts[0];
  parts[parts.length - 1] += after;
  return parts;
}
