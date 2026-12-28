import { describe, expect, it } from 'vitest';
import type { Beat, Measure, SongAST } from '@music-core';
import type { PrintedBar } from '@/api/client.ts';
import { barHeard, playsTheSame, withReading } from '../fix-bars.ts';
import { placeBars } from '../printed-bars.ts';

const note = (duration: number, fret: number, extra: Partial<Beat> = {}): Beat => ({ duration, notes: [{ string: 1, fret }], ...extra });
const songOf = (measures: Array<Partial<Measure>>, extra = {}) =>
  ({
    voicingOverrides: {},
    sections: [{ id: 's', name: '', measures: measures.map((m, index) => ({ beats: [note(1, 0)], ...m, index })) }],
    ...extra,
  }) as unknown as SongAST;
const page = (...counts: number[]) =>
  counts.flatMap((n, i) => Array.from({ length: n }, (_, pos) => ({ page: 1, line: i + 1, pos, x0: 0, y0: 0, x1: 1, y1: 1 }) as PrintedBar));
const lined = (...counts: number[]) => songOf(counts.flatMap((n, i) => Array.from({ length: n }, () => ({ line: i + 1 }))));
const show = (song: SongAST, printed: PrintedBar[], moved = [] as Array<{ bar: number; printed: number }>) =>
  placeBars(song, printed, moved).map((p) => `${p.printed}${p.sure ? '' : '?'}`).join(' ');

describe('finding a bar on the page', () => {
  it('goes one for one when the counts agree', () => {
    expect(show(songOf([{}, {}, {}]), page(2, 1))).toBe('0 1 2');
  });
  it('keeps a miscounted line from shifting the others', () => {
    expect(show(lined(2, 3, 2), page(2, 4, 2))).toBe('0 1 2? 3? 5? 6 7');
  });
  it('counts from the nearer end when an older song has no lines', () => {
    expect(show(songOf([{}, {}, {}, {}]), page(3, 2))).toBe('0? 1? 3? 4?');
  });
  it('follows a place the player put right', () => {
    expect(show(songOf([{}, {}, {}, {}, {}, {}]), page(4, 4), [{ bar: 2, printed: 3 }])).toBe('0? 2 3 4 6? 7?');
  });
  it('says so when the page has no bars', () => {
    expect(show(songOf([{}]), [])).toBe('null?');
  });
});

describe('the bar a press was about', () => {
  const starts = [{ bar: 0, tick: 0 }, { bar: 1, tick: 3840 }, { bar: 2, tick: 7680 }];
  it('is the one before, just after a barline', () => {
    expect(barHeard(starts, 3840 + 300, 2, 0)).toBe(0);
    expect(barHeard(starts, 3840 + 900, 2, 0)).toBe(1);
  });
  it('is never one that hasn’t been played', () => {
    expect(barHeard(starts, 7680 + 100, 2, 7680)).toBe(2);
  });
});

describe('putting a new reading in', () => {
  const reading: Measure = { index: 0, line: 9, check: 'guessed', beats: [note(4, 5, { lyric: 'read', chord: 'G' }), note(4, 7), note(2, 8)] };
  it('changes that bar and nothing else', () => {
    const song = songOf([{ line: 1 }, { line: 1, check: 'guessed' }, { line: 2 }]);
    const next = withReading(song, 1, reading);
    expect(next.sections[0].measures).toEqual([song.sections[0].measures[0], { index: 1, line: 1, beats: reading.beats }, song.sections[0].measures[2]]);
  });
  it('keeps words the player tapped in, on the nearest beats', () => {
    const old = [note(2, 0, { lyric: 'my', verses: ['your'], lineStarts: [0] }), note(2, 0, { lyric: 'words' })];
    const next = withReading(songOf([{ beats: old }]), 0, reading).sections[0].measures[0].beats;
    expect(next).toEqual([note(4, 5, { chord: 'G', lyric: 'my', verses: ['your'], lineStarts: [0] }), note(4, 7), note(2, 8, { lyric: 'words' })]);
  });
  it('moves a chosen shape with its chord', () => {
    const song = songOf([{ beats: [note(2, 0), note(2, 0, { chord: 'G' })] }, {}], { voicingOverrides: { '0:1': 'mine', '1:0': 'other' } });
    expect(withReading(song, 0, reading).voicingOverrides).toEqual({ '0:0': 'mine', '1:0': 'other' });
  });
  it('knows when nothing you’d hear has changed', () => {
    const again = { ...reading, beats: reading.beats.map((b) => ({ ...b, lyric: undefined })) };
    expect(playsTheSame(reading, again)).toBe(true);
    expect(playsTheSame(reading, { ...reading, beats: [note(4, 5), note(4, 7), note(2, 9)] })).toBe(false);
  });
});
