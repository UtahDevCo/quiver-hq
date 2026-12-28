import { describe, expect, it } from 'vitest';
import fixtureJson from '../../../../internal/testsong/fixture.json';
import { compileSongToAlphaTex, exportSongToMusicXML, importMusicXMLToSong, validateMeasure } from '../index.ts';
import type { SongAST } from '../types.ts';

const fixture = fixtureJson as SongAST;

describe('MusicXML 4.0 export & import roundtrip', () => {
  it('exports the fixture to valid MusicXML 4.0 and round-trips back to SongAST', () => {
    const xml = exportSongToMusicXML(fixture);

    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<score-partwise version="4.0">');
    expect(xml).toContain('<work-title>Fixture Song</work-title>');
    expect(xml).toContain('<capo>2</capo>');
    expect(xml).toContain('<staff-tuning line="1">');
    expect(xml).toContain('<harmony>');
    expect(xml).toContain('<lyric number="1">');

    const reimported = importMusicXMLToSong(xml, 'fixture.musicxml');

    expect(reimported.title).toBe(fixture.title);
    expect(reimported.artist).toBe(fixture.artist);
    expect(reimported.arranger).toBe(fixture.arranger);
    expect(reimported.tempo).toBe(fixture.tempo);
    expect(reimported.capo).toBe(fixture.capo);
    expect(reimported.keySignature).toBe(fixture.keySignature);
    expect(reimported.timeSignature).toEqual(fixture.timeSignature);
    expect(reimported.tuning.strings).toEqual(fixture.tuning.strings);

    // Check sections and total measure count
    expect(reimported.sections.length).toBe(fixture.sections.length);
    const origMeasures = fixture.sections.flatMap((s) => s.measures);
    const roundMeasures = reimported.sections.flatMap((s) => s.measures);
    expect(roundMeasures.length).toBe(origMeasures.length);

    // Spot check a plain chord, a lyric and the slash chords
    expect(roundMeasures[0].beats[0].chord).toBe('G');
    expect(roundMeasures[0].beats[0].notes.length).toBe(origMeasures[0].beats[0].notes.length);

    expect(roundMeasures[4].beats[0].chord).toBe('A');
    expect(roundMeasures[8].beats[0].lyric).toBe('this');
    expect(roundMeasures[8].beats[3].lyric).toBe('is');

    expect(roundMeasures[7].beats[0].chord).toBe('A/E');
    expect(roundMeasures[8].beats[0].chord).toBe('G/B');
    expect(roundMeasures[9].beats[0].chord).toBe('D/E');
  });
});

describe('triplets', () => {
  it('keep their length through MusicXML and on the score', () => {
    const eighth = { duration: 8, triplet: true, notes: [{ string: 1, fret: 2 }] };
    const beats = [eighth, eighth, eighth, { duration: 2, dotted: true, notes: [{ string: 6, fret: 3 }] }];
    const song: SongAST = {
      ...fixture,
      timeSignature: { numerator: 4, denominator: 4 },
      sections: [{ id: 'a', name: 'A', measures: [{ index: 0, beats }] }],
    };
    expect(validateMeasure(song.sections[0].measures[0], song.timeSignature)).toEqual([]);
    expect(compileSongToAlphaTex(song, { stage: 1 })).toContain('tu 3');
    const back = importMusicXMLToSong(exportSongToMusicXML(song), 'x.musicxml').sections[0].measures[0].beats;
    expect(back.map((b) => [b.duration, Boolean(b.dotted), Boolean(b.triplet)])).toEqual([
      [8, false, true], [8, false, true], [8, false, true], [2, true, false],
    ]);
  });
});
