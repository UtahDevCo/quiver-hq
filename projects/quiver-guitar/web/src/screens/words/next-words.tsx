import { useMemo } from 'react';
import { plural } from '@/lib/music-text.ts';
import type { Syllable } from '@/lib/pasted-words.ts';

interface NextWordsProps {
  syllables: Syllable[];
  next: number;
  verse: number;
}

function joined(syllables: Syllable[]): string {
  return syllables.map((s) => (/[-\u2011]$/.test(s.text) ? s.text.replace(/-$/, '') : `${s.text} `)).join('');
}

/** The line being sung, with the syllable the next tap will place. */
export function NextWords({ syllables, next, verse }: NextWordsProps) {
  const opens = useMemo(() => syllables.flatMap((s, i) => (s.opensLine ? [i] : [])), [syllables]);
  const from = opens.findLast((i) => i <= next) ?? 0;
  const [to = syllables.length, after = syllables.length] = opens.filter((i) => i > from);
  const current = syllables[next];
  return (
    <div className="shrink-0 border-t-3 border-navy px-6 py-3 max-sm:px-[18px]">
      <p className="text-[26px] leading-tight font-semibold max-sm:text-[22px]">
        {current ? (
          <>
            <span className="text-placeholder">{joined(syllables.slice(from, next))}</span>
            <b className="bg-navy px-1 text-white">{joined([current]).trim()}</b>
            {!/[-\u2011]$/.test(current.text) && ' '}
            {joined(syllables.slice(next + 1, to))}
          </>
        ) : (
          'Every word is placed. Save them, or choose a bar to tap it again.'
        )}
      </p>
      <p className="flex gap-6 text-placeholder">
        <span className="min-w-0 flex-1 truncate">{current && joined(syllables.slice(to, after))}</span>
        <span className="shrink-0 tabular-nums">
          {verse > 0 && `Verse ${verse + 1}. `}
          {next} of {plural(syllables.length, 'syllable')}
        </span>
      </p>
    </div>
  );
}
