import { useEffect, useMemo, useState } from 'react';
import type { SongAST } from '@music-core';
import { readPastedWords, syllablesOf } from '@/lib/pasted-words.ts';
import { keepTaps, type Tap } from '@/lib/place-words.ts';
import { lyricLines, measuresOf } from '@/lib/song-shape.ts';
import { readStored, writeStored } from '@/lib/storage.ts';

interface WordDraft {
  /** Changes when the song's beats do, because taps point at them. */
  music: string;
  text: string;
  splits: Record<string, string>;
  taps: Tap[];
}

const musicOf = (song: SongAST) => measuresOf(song).map((m) => m.beats.length).join('.');
const wordsOf = (song: SongAST) =>
  lyricLines(song)
    .map((l) => l.bits.map((b) => (b.words.endsWith('-') ? b.words.slice(0, -1) : /\u2011$/.test(b.words) ? b.words : `${b.words} `)).join('').trim())
    .filter(Boolean)
    .join('\n');

/** The pasted words and where they've been tapped so far, kept on this device until they're saved to the song. */
export function useWordDraft(song: SongAST) {
  const key = `words:${song.id}`;
  const [draft, setDraft] = useState<WordDraft>(() => {
    const music = musicOf(song);
    const stored = readStored<WordDraft | null>(key, null);
    if (!stored) return { music, text: wordsOf(song), splits: {}, taps: [] };
    return stored.music === music ? stored : { ...stored, music, taps: [] };
  });
  useEffect(() => writeStored(key, draft), [key, draft]);

  const lines = useMemo(() => readPastedWords(draft.text, draft.splits), [draft.text, draft.splits]);
  const syllables = useMemo(() => syllablesOf(lines), [lines]);

  const edit = (patch: Partial<Pick<WordDraft, 'text' | 'splits'>>) =>
    setDraft((d) => {
      const next = { ...d, ...patch };
      if (d.taps.length === 0) return next;
      const read = (w: WordDraft) => syllablesOf(readPastedWords(w.text, w.splits));
      return { ...next, taps: keepTaps(read(d), read(next), d.taps) };
    });
  return {
    text: draft.text,
    splits: draft.splits,
    taps: draft.taps,
    lines,
    syllables,
    setText: (text: string) => edit({ text }),
    setSplit: (word: string, split: string) => edit({ splits: { ...draft.splits, [word]: split } }),
    setTaps: (taps: Tap[]) => setDraft((d) => ({ ...d, taps })),
  };
}

export type WordDraftState = ReturnType<typeof useWordDraft>;
