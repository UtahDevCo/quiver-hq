import { useMemo } from 'react';
import type { SongAST } from '@music-core';
import { hasWords, lyricLines } from '@/lib/song-shape.ts';
import { pretty } from '@/lib/music-text.ts';
import { Message } from '@/ui/message.tsx';
import type { BeatRef } from './score-engine.ts';

interface LyricViewProps {
  song: SongAST;
  at: BeatRef;
  onSeek: (at: BeatRef) => void;
}

export function LyricView({ song, at, onSeek }: LyricViewProps) {
  const lines = useMemo(() => lyricLines(song), [song]);
  if (!hasWords(song)) {
    return (
      <div className="p-[18px]">
        <Message kind="empty" title="No words in this one">
          It’s an instrumental. Play it from the Tab view.
        </Message>
      </div>
    );
  }
  const current = lines.findLastIndex((l) => l.from <= at.bar);
  return (
    <div className="py-2">
      {lines.map((line, i) => {
        const active = i === current;
        return (
          <button
            key={`${line.from}-${i}`}
            type="button"
            ref={active ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
            aria-current={active || undefined}
            onClick={() => onSeek({ bar: line.from, beat: 0 })}
            className={`flex w-full flex-wrap px-[18px] py-3 text-left ${active ? 'bg-navy text-white' : ''}`}
          >
            <LyricBits line={line} chordClass={`text-[22px] ${active ? 'text-blue' : 'text-red'}`} wordClass="text-[22px] leading-[30px]" />
          </button>
        );
      })}
    </div>
  );
}

interface LyricBitsProps {
  line: ReturnType<typeof lyricLines>[number];
  chordClass: string;
  wordClass: string;
  chordName?: (chord: string) => string;
}

export function LyricBits({ line, chordClass, wordClass, chordName = pretty }: LyricBitsProps) {
  return line.bits.map((bit, i) => {
    const midWord = bit.words.endsWith('-');
    return (
      <span key={i} className="flex max-w-full flex-col whitespace-pre-wrap">
        <b className={`min-h-[1.1em] pr-2 font-black ${chordClass}`}>{chordName(bit.chord)}</b>
        <span className={`font-semibold ${wordClass}`}>{midWord ? bit.words.slice(0, -1) : `${bit.words} `}</span>
      </span>
    );
  });
}
