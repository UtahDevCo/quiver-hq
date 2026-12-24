import { expect, test } from 'vitest';
import type { SongAST } from '@music-core';
import { doubtChecks } from './use-checks.ts';

test('lists the bars a transcription was unsure of', () => {
  const beats = [{ duration: 1, notes: [] }];
  const measures = [
    { index: 0, beats },
    { index: 1, beats, check: 'guessed' },
    { index: 2, beats, check: 'missing' },
  ];
  const song = { sections: [{ id: 'a', name: '', measures }] } as unknown as SongAST;
  expect(doubtChecks(song).map(({ id, bar, accept }) => ({ id, bar, accept }))).toEqual([
    { id: 'guessed:1', bar: 1, accept: 'It’s right' },
    { id: 'missing:2', bar: 2, accept: 'Leave it empty' },
  ]);
});
