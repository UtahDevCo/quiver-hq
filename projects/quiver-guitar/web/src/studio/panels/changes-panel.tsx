import { useMemo } from 'react';
import { extractChordTransitions, type GuitarTuning, type SongAST } from '@music-core';
import { plural, pretty } from '@/lib/music-text.ts';
import { Link } from '@/ui/link.tsx';
import { Message } from '@/ui/message.tsx';

interface ChangesPanelProps {
  song: SongAST;
  tuning: GuitarTuning;
  hrefFor: (pairId: string) => string;
}

export function ChangesPanel({ song, tuning, hrefFor }: ChangesPanelProps) {
  const pairs = useMemo(() => extractChordTransitions(song, tuning), [song, tuning]);
  if (pairs.length === 0) {
    return (
      <Message kind="empty" title="No chord changes here">
        This one is written note by note.
      </Message>
    );
  }
  return (
    <>
      <h3 className="mb-2 font-bold">Hardest first</h3>
      {pairs.slice(0, 8).map((p) => (
        <Link key={p.id} href={hrefFor(p.id)} className="flex min-h-16 flex-col justify-center border-t-2 border-navy py-2">
          <b className="text-row leading-tight font-black">
            {pretty(p.fromChord)} to {pretty(p.toChord)}
          </b>
          <span>{plural(p.occurrences, 'time')} in this song</span>
        </Link>
      ))}
    </>
  );
}
