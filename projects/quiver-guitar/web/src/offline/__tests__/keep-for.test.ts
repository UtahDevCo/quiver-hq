import { expect, it } from 'vitest';
import { keptUntil, sizeLabel, type KeepFor } from '../keep-for.ts';

it('keeps a download for as long as it says', () => {
  const ends = (from: string, choice: KeepFor) => {
    const d = keptUntil(new Date(`${from}T20:00:00`), choice);
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()} ${d.getHours()}h`;
  };
  expect(ends('2026-12-31', 'day')).toBe('2027-1-1 20h');
  expect(ends('2026-12-28', 'week')).toBe('2027-1-4 20h');
  expect(ends('2027-01-31', 'month')).toBe('2027-2-28 20h');
  expect(ends('2028-02-29', 'year')).toBe('2029-2-28 20h');
});

it('writes sizes the way a phone does', () => {
  expect([120, 48_200, 1_340_000].map(sizeLabel)).toEqual(['1 KB', '48 KB', '1.3 MB']);
});
