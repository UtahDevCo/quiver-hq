import { useState, type FormEvent } from 'react';
import { plural } from '@/lib/music-text.ts';
import { readSplit, type PastedWord } from '@/lib/pasted-words.ts';
import type { WordDraftState } from '@/state/use-word-draft.ts';

const bare = (part: string) => part.replace(/\u2011$/, '-');

export function PasteStep({ draft, onDone }: { draft: WordDraftState; onDone: () => void }) {
  const { text, setText, lines, syllables, taps } = draft;
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <main className="grid min-h-0 flex-1 gap-x-10 gap-y-6 overflow-y-auto px-8 py-6 max-sm:px-[18px] lg:grid-cols-2">
      <section className="flex flex-col">
        <label htmlFor="pasted-words" className="type-heading text-page">
          Paste the words
        </label>
        <p className="mt-1.5 mb-3 leading-normal">
          Put every verse in the order it’s sung, and write a repeated chorus out each time. Chords and names like “Chorus” are left out.
        </p>
        <textarea
          id="pasted-words"
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          className="field h-auto min-h-[300px] flex-1 resize-none p-3 text-[18px] leading-normal max-lg:min-h-[220px]"
        />
      </section>
      <section aria-label="Syllables" className="flex min-h-0 flex-col">
        <h2 className="type-heading text-page">{syllables.length === 0 ? 'Syllables' : plural(syllables.length, 'syllable')}</h2>
        <p className="mt-1.5 mb-3 leading-normal">You’ll tap once for each one. If a word is split the wrong way, choose it and move the hyphens.</p>
        <div className="flex-1 border-t-3 border-navy py-2 text-[18px]">
          {lines.map((line, l) => (
            <p key={l} className="flex flex-wrap items-center gap-x-1">
              {line.map((word, w) =>
                editing === `${l}:${w}` ? (
                  <SplitField key={w} word={word} onSave={(split) => draft.setSplit(word.key, split)} onClose={() => setEditing(null)} />
                ) : (
                  <button key={w} type="button" onClick={() => setEditing(`${l}:${w}`)} className="min-h-9 px-1 font-semibold hover:bg-blue">
                    {word.parts.map((part, i) => (
                      <span key={i}>
                        {i > 0 && <span className="px-0.5 font-black text-red">·</span>}
                        {bare(part)}
                      </span>
                    ))}
                  </button>
                ),
              )}
            </p>
          ))}
        </div>
        <button type="button" disabled={syllables.length === 0} onClick={onDone} className="btn-main sticky bottom-0 mt-4 self-start max-sm:self-stretch">
          {taps.length > 0 ? 'Carry on tapping' : 'Tap them in'}
        </button>
      </section>
    </main>
  );
}

function SplitField({ word, onSave, onClose }: { word: PastedWord; onSave: (split: string) => void; onClose: () => void }) {
  const [typed, setTyped] = useState(word.parts.map((p) => p.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).join('-'));
  const split = readSplit(word.key, typed);
  const save = (e?: FormEvent) => {
    e?.preventDefault();
    if (split) onSave(split);
    onClose();
  };
  return (
    <form onSubmit={save} className="py-0.5">
      <input
        autoFocus
        aria-label={`Split ${word.parts.join('')}`}
        aria-invalid={!split}
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={() => save()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        size={Math.max(6, typed.length + 1)}
        className={`field h-9 px-2 font-semibold ${split ? '' : 'bg-pink'}`}
      />
    </form>
  );
}
