import { describe, expect, it } from 'vitest';
import fixtureJson from '../../../../internal/testsong/fixture.json';
import {
  alignChromaDTW,
  buildSongChromaTemplate,
  findMusicalPositionAtMs,
  generateRubatoClickTrack,
  interpolateBeatTimeMs,
} from '../index.ts';
import type { SongAST } from '../types.ts';

const fixture = fixtureJson as SongAST;

describe('rubato sync, click track & DTW chroma alignment', () => {
  it('interpolates beat timestamps and finds inverse musical positions across syncPoints', () => {
    // the fixture has syncPoints: bar 0 -> 0ms, bar 4 -> 10435ms
    expect(interpolateBeatTimeMs(fixture, 0, 0)).toBe(0);
    expect(interpolateBeatTimeMs(fixture, 2, 0)).toBeCloseTo(5217.5, 1);
    // Quarter-way bar 1 beat 0 should be 10435 / 4 = 2608.75ms
    expect(interpolateBeatTimeMs(fixture, 1, 0)).toBeCloseTo(2608.75, 1);

    const pos = findMusicalPositionAtMs(fixture, 2608.75);
    expect(pos.barIndex).toBe(1);
    expect(pos.beatOffset).toBeCloseTo(0, 1);
    expect(pos.measureIndex).toBe(1);
    expect(pos.beatIndex).toBe(0);

    // At bar 4 (10435ms)
    const pos4 = findMusicalPositionAtMs(fixture, 10435);
    expect(pos4.barIndex).toBe(4);
    expect(pos4.measureIndex).toBe(4);
  });

  it('falls back cleanly to song.tempo when syncPoints is empty', () => {
    const noSync: SongAST = { ...fixture, syncPoints: [], tempo: 120 };
    // At 120 BPM, 1 beat = 500ms, 1 bar (4/4) = 2000ms
    expect(interpolateBeatTimeMs(noSync, 1, 0)).toBe(2000);
    expect(interpolateBeatTimeMs(noSync, 1, 2)).toBe(3000);
    const pos = findMusicalPositionAtMs(noSync, 3000);
    expect(pos.barIndex).toBe(1);
    expect(pos.beatOffset).toBeCloseTo(2, 5);
  });

  it('generates rubato-synced click track that breathes with non-uniform syncPoints', () => {
    const rubatoSong: SongAST = {
      ...fixture,
      syncPoints: [
        { barIndex: 0, beatOffset: 0, timeMs: 0 },
        { barIndex: 1, beatOffset: 0, timeMs: 2000 }, // fast bar: 500ms/beat
        { barIndex: 2, beatOffset: 0, timeMs: 5200 }, // slow rubato bar: 800ms/beat
      ],
    };

    const clicks = generateRubatoClickTrack(rubatoSong, 0, 1);
    expect(clicks).toHaveLength(8);
    expect(clicks[0]).toEqual({ timeMs: 0, barIndex: 0, beatIndex: 0, isDownbeat: true });
    expect(clicks[1].timeMs).toBeCloseTo(500, 1);
    expect(clicks[4]).toEqual({ timeMs: 2000, barIndex: 1, beatIndex: 0, isDownbeat: true });
    expect(clicks[5].timeMs).toBeCloseTo(2800, 1);
    expect(clicks[7].timeMs).toBeCloseTo(4400, 1);
  });

  it('builds 12-bin normalized chroma templates and aligns synthetic rubato audio via DTW', () => {
    const template = buildSongChromaTemplate(fixture);
    const totalMeasures = fixture.sections.reduce((acc, s) => acc + s.measures.length, 0);
    expect(template).toHaveLength(totalMeasures);

    for (const vec of template) {
      expect(vec).toHaveLength(12);
      const norm = Math.sqrt(vec.reduce((s, x) => s + x * x, 0));
      expect(norm).toBeCloseTo(1, 5);
    }

    // Synthesize a rubato audio chroma stream: each measure takes a variable number of 100ms frames
    const frameDurationMs = 100;
    const framesPerMeasure = template.map((_, idx) => (idx % 2 === 0 ? 18 : 24));
    const syntheticAudio: number[][] = [];
    const expectedStartsMs: number[] = [];
    let frameCursor = 0;

    for (let m = 0; m < template.length; m++) {
      expectedStartsMs.push(frameCursor * frameDurationMs);
      const count = framesPerMeasure[m];
      for (let f = 0; f < count; f++) {
        // Add tiny deterministic noise
        const noisy = template[m].map((v, bin) => v + (((m + f + bin) % 5) * 0.01));
        syntheticAudio.push(noisy);
      }
      frameCursor += count;
    }

    const aligned = alignChromaDTW(syntheticAudio, frameDurationMs, fixture);
    expect(aligned).toHaveLength(totalMeasures);

    // Verify strictly monotonically increasing timestamps
    for (let i = 1; i < aligned.length; i++) {
      expect(aligned[i].timeMs).toBeGreaterThan(aligned[i - 1].timeMs);
      expect(aligned[i].barIndex).toBe(i);
      expect(aligned[i].beatOffset).toBe(0);
    }

    // Verify DTW tracks the synthetic measure boundaries closely (within 400ms on distinct harmonic changes)
    expect(aligned[0].timeMs).toBe(0);
    // Measure 4 (Verse 1: A chord after Bm7 intro) should align closely
    expect(Math.abs(aligned[4].timeMs - expectedStartsMs[4])).toBeLessThanOrEqual(400);
    // Measure 13 (Chorus: Em chord after Bm7) should align closely
    expect(Math.abs(aligned[13].timeMs - expectedStartsMs[13])).toBeLessThanOrEqual(400);
  });
});
