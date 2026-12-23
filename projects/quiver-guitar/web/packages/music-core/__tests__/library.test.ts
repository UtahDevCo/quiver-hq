import { readdirSync, readFileSync } from 'node:fs';
import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { compileSongToAlphaTex } from '../alphatex.ts';
import type { SongAST } from '../types.ts';

const folder = new URL('../../../../internal/seeddata/songs/', import.meta.url);

describe('public domain library', () => {
  it.each(readdirSync(folder))('%s renders in every view', (file) => {
    const song = JSON.parse(readFileSync(new URL(file, folder), 'utf8')) as SongAST;
    const bars = song.sections.flatMap((s) => s.measures).length;
    for (const stage of [1, 2, 3] as const) {
      const importer = new alphaTab.importer.AlphaTexImporter();
      importer.initFromString(compileSongToAlphaTex(song, { stage }), new alphaTab.Settings());
      expect(importer.readScore().masterBars).toHaveLength(bars);
    }
  });
});
