import { expect, test } from 'vitest';
import type { OmrMismatch, SongAST } from '@music-core';
import { doubtsIn } from './use-doubts.ts';

test('gives one reason for each bar a transcription was unsure of', () => {
  const beats = [{ duration: 1, notes: [{ string: 1, fret: 3 }] }];
  const measures = [
    { index: 0, beats },
    { index: 1, beats, check: 'guessed' },
    { index: 2, beats: [{ duration: 2, notes: [] }] },
    { index: 3, beats },
  ];
  const song = { timeSignature: { numerator: 4, denominator: 4 }, sections: [{ id: 'a', name: '', measures }] } as unknown as SongAST;
  const at = (measureIndex: number, fret: number) => ({ measureIndex, beatIndex: 0, string: 1, fret }) as OmrMismatch;
  expect([...doubtsIn(song, [at(1, 3), at(3, 3), at(0, 9)])]).toEqual([
    [1, 'The tab is hard to read here, so we worked this bar out from what we could see.'],
    [2, 'The note lengths don’t add up to a full bar.'],
    [3, 'We read fret 3, but the staff above it shows a different note.'],
  ]);
});
