import { describe, expect, it } from 'vitest';
import fixtureJson from '../../../../internal/testsong/fixture.json';
import {
  TUNING_PRESETS,
  buildExpectedChromaForBeat,
  computeNextSM2State,
  evaluateAccuracyGatedLadder,
  extractChordTransitions,
  scoreLiveChromaAgainstBeat,
} from '../index.ts';
import type { Beat, SongAST } from '../types.ts';

const fixture = fixtureJson as SongAST;

function chromaFromPitchClasses(pcs: number[]): number[] {
  const vec = new Array<number>(12).fill(0);
  for (const pc of pcs) {
    vec[((pc % 12) + 12) % 12] += 1;
  }
  return vec;
}

describe('Phase 4 music-core practice engine', () => {
  describe('buildExpectedChromaForBeat & scoreLiveChromaAgainstBeat', () => {
    const openGBeat: Beat = {
      duration: 4,
      chord: 'G',
      notes: [
        { string: 6, fret: 3 },
        { string: 5, fret: 2 },
        { string: 4, fret: 0 },
        { string: 3, fret: 0 },
        { string: 2, fret: 3 },
        { string: 1, fret: 3 },
      ],
    };

    it('builds L2-normalized chromagram and matches exact chord while rejecting wrong chord', () => {
      const eStd = TUNING_PRESETS['e-standard'].strings;
      // Open G in E Standard + Capo 0 -> G(7), B(11), D(2)
      const expected = buildExpectedChromaForBeat(openGBeat, eStd, 0);
      expect(expected).toHaveLength(12);

      // Verify L2 norm is ~1
      const norm = Math.sqrt(expected.reduce((sum, v) => sum + v * v, 0));
      expect(norm).toBeCloseTo(1, 5);
      expect(expected[7]).toBeGreaterThan(0); // G
      expect(expected[11]).toBeGreaterThan(0); // B
      expect(expected[2]).toBeGreaterThan(0); // D

      // Exact G major chord live chroma passes
      const liveG = chromaFromPitchClasses([7, 11, 2, 7, 2, 7]);
      const matchPass = scoreLiveChromaAgainstBeat(liveG, expected);
      expect(matchPass.matched).toBe(true);
      expect(matchPass.cosineSimilarity).toBeGreaterThan(0.95);
      expect(matchPass.matchedPitchClasses).toEqual([2, 7, 11]);
      expect(matchPass.missingPitchClasses).toEqual([]);

      // Wrong chord (C#m: C#(1), E(4), G#(8)) fails
      const liveCSharpMinor = chromaFromPitchClasses([1, 4, 8]);
      const matchFail = scoreLiveChromaAgainstBeat(liveCSharpMinor, expected);
      expect(matchFail.matched).toBe(false);
      expect(matchFail.cosineSimilarity).toBeLessThan(0.1);
      expect(matchFail.missingPitchClasses).toEqual([2, 7, 11]);
    });

    it('calibrates expected chroma accurately to Eb Standard + Capo 2 (notes & chord fallback)', () => {
      const ebStd = TUNING_PRESETS['eb-standard'].strings;
      // Eb Standard (-1 st) + Capo 2 (+2 st) = +1 st net shift from E Standard.
      // Written G shape -> sounding Ab major: Ab(8), C(0), Eb(3)
      const expectedFromNotes = buildExpectedChromaForBeat(openGBeat, ebStd, 2);
      expect(expectedFromNotes[8]).toBeGreaterThan(0); // Ab
      expect(expectedFromNotes[0]).toBeGreaterThan(0); // C
      expect(expectedFromNotes[3]).toBeGreaterThan(0); // Eb
      expect(expectedFromNotes[7]).toBe(0); // No G natural

      // Live Ab major chroma passes against Eb Standard + Capo 2
      const liveAb = chromaFromPitchClasses([8, 0, 3]);
      const abResult = scoreLiveChromaAgainstBeat(liveAb, expectedFromNotes);
      expect(abResult.matched).toBe(true);
      expect(abResult.cosineSimilarity).toBeGreaterThan(0.85);
      expect(abResult.matchedPitchClasses).toEqual([0, 3, 8]);

      // Live A major (what E Standard + Capo 2 would sound like) fails against Eb Standard + Capo 2
      const liveA = chromaFromPitchClasses([9, 1, 4]);
      const aResult = scoreLiveChromaAgainstBeat(liveA, expectedFromNotes);
      expect(aResult.matched).toBe(false);
      expect(aResult.cosineSimilarity).toBe(0);

      // Chord-formula fallback when beat has chord but no notes
      const chordOnlyBeat: Beat = { duration: 4, chord: 'G', notes: [] };
      const expectedFromChord = buildExpectedChromaForBeat(chordOnlyBeat, ebStd, 2);
      const fallbackResult = scoreLiveChromaAgainstBeat(liveAb, expectedFromChord);
      expect(fallbackResult.matched).toBe(true);
      expect(fallbackResult.cosineSimilarity).toBeCloseTo(1, 4);
      expect(fallbackResult.matchedPitchClasses).toEqual([0, 3, 8]);
    });

    it('ignores muted and dead notes and returns zero vector for empty rest beat', () => {
      const eStd = TUNING_PRESETS['e-standard'].strings;
      const restBeat: Beat = {
        duration: 4,
        notes: [
          { string: 6, fret: -1 },
          { string: 5, fret: 2, dead: true },
        ],
      };
      const expected = buildExpectedChromaForBeat(restBeat, eStd, 0);
      expect(expected.every((v) => v === 0)).toBe(true);

      const res = scoreLiveChromaAgainstBeat(chromaFromPitchClasses([0, 4, 7]), expected);
      expect(res.matched).toBe(false);
      expect(res.cosineSimilarity).toBe(0);
    });
  });

  describe('extractChordTransitions', () => {
    it('extracts real chord transitions from the fixture and ranks barre/hard shifts above open switches', () => {
      const drills = extractChordTransitions(fixture);
      expect(drills.length).toBeGreaterThan(10);

      // Sorted descending by difficultyScore
      for (let i = 1; i < drills.length; i++) {
        expect(drills[i - 1].difficultyScore).toBeGreaterThanOrEqual(drills[i].difficultyScore);
      }

      const byId = new Map(drills.map((d) => [d.id, d]));

      const aToCSharpM7 = byId.get('A->C#m7');
      const cSharpM7ToFSharpM7 = byId.get('C#m7->F#m7');
      const gOverBToDOverE = byId.get('G/B->D/E');
      const emToC = byId.get('Em->C');

      expect(aToCSharpM7).toBeDefined();
      expect(cSharpM7ToFSharpM7).toBeDefined();
      expect(gOverBToDOverE).toBeDefined();
      expect(emToC).toBeDefined();

      expect(aToCSharpM7!.occurrences).toBeGreaterThanOrEqual(5);
      expect(cSharpM7ToFSharpM7!.occurrences).toBeGreaterThanOrEqual(5);
      expect(gOverBToDOverE!.occurrences).toBeGreaterThanOrEqual(4);
      expect(emToC!.occurrences).toBeGreaterThanOrEqual(5);

      // Barre-to-barre C#m7 -> F#m7 and barre entry A -> C#m7 must outrank open Em -> C
      expect(cSharpM7ToFSharpM7!.difficultyScore).toBeGreaterThan(emToC!.difficultyScore);
      expect(aToCSharpM7!.difficultyScore).toBeGreaterThan(emToC!.difficultyScore);
      expect(cSharpM7ToFSharpM7!.reason).toContain('barre');
      expect(gOverBToDOverE!.reason).toContain('slash');
      expect(typeof aToCSharpM7!.exampleMeasureIndex).toBe('number');
    });
  });

  describe('computeNextSM2State', () => {
    it('grows interval and maxCleanBpm on high accuracy takes', () => {
      const t0 = '2026-12-20T10:00:00.000Z';
      const first = computeNextSM2State(null, 'fixture-song', 4, 0.96, 82, t0);
      expect(first.repetitions).toBe(1);
      expect(first.intervalDays).toBe(1);
      expect(first.maxCleanBpm).toBe(82);
      expect(first.accuracyEma).toBeCloseTo(0.96, 4);
      expect(first.nextReviewAt).toBe('2026-12-21T10:00:00.000Z');

      const t1 = '2026-12-21T10:00:00.000Z';
      const second = computeNextSM2State(first, 'fixture-song', 4, 0.94, 88, t1);
      expect(second.repetitions).toBe(2);
      expect(second.intervalDays).toBe(6);
      expect(second.maxCleanBpm).toBe(88);
      expect(second.nextReviewAt).toBe('2026-12-27T10:00:00.000Z');

      const t2 = '2026-12-27T10:00:00.000Z';
      const third = computeNextSM2State(second, 'fixture-song', 4, 0.98, 92, t2);
      expect(third.repetitions).toBe(3);
      expect(third.intervalDays).toBeGreaterThan(6);
      expect(third.maxCleanBpm).toBe(92);
    });

    it('resets interval to 1 day and repetitions to 0 on low accuracy while preserving maxCleanBpm', () => {
      const mastered = computeNextSM2State(
        computeNextSM2State(null, 'fixture-song', 4, 0.96, 86, '2026-12-20T10:00:00.000Z'),
        'fixture-song',
        4,
        0.95,
        92,
        '2026-12-21T10:00:00.000Z',
      );
      expect(mastered.intervalDays).toBe(6);
      expect(mastered.maxCleanBpm).toBe(92);

      const slipped = computeNextSM2State(
        mastered,
        'fixture-song',
        4,
        0.62,
        92,
        '2026-12-27T10:00:00.000Z',
      );
      expect(slipped.repetitions).toBe(0);
      expect(slipped.intervalDays).toBe(1);
      expect(slipped.maxCleanBpm).toBe(92);
      expect(slipped.easeFactor).toBeLessThan(mastered.easeFactor);
      expect(slipped.accuracyEma).toBeLessThan(mastered.accuracyEma);
      expect(slipped.nextReviewAt).toBe('2026-12-28T10:00:00.000Z');
    });
  });

  describe('evaluateAccuracyGatedLadder', () => {
    it('waits for 2 consecutive takes >= 90%, advances speed, and resets streak on a 78% take', () => {
      // Take 1: 92% -> hold speed, streak becomes 1
      const take1 = evaluateAccuracyGatedLadder({
        currentSpeedPct: 75,
        stepPct: 5,
        targetPct: 100,
        cleanStreak: 0,
        requiredCleanTakes: 2,
        takeAccuracy: 0.92,
      });
      expect(take1.shouldAdvance).toBe(false);
      expect(take1.nextSpeedPct).toBe(75);
      expect(take1.nextCleanStreak).toBe(1);

      // Sloppy take: 78% -> resets streak back to 0, holds speed
      const sloppy = evaluateAccuracyGatedLadder({
        currentSpeedPct: take1.nextSpeedPct,
        stepPct: 5,
        targetPct: 100,
        cleanStreak: take1.nextCleanStreak,
        requiredCleanTakes: 2,
        takeAccuracy: 0.78,
      });
      expect(sloppy.shouldAdvance).toBe(false);
      expect(sloppy.nextSpeedPct).toBe(75);
      expect(sloppy.nextCleanStreak).toBe(0);

      // Rebuild streak: take A (91%) then take B (95%) -> bumps speed to 80%
      const takeA = evaluateAccuracyGatedLadder({
        currentSpeedPct: 75,
        stepPct: 5,
        targetPct: 100,
        cleanStreak: 0,
        requiredCleanTakes: 2,
        takeAccuracy: 0.91,
      });
      expect(takeA.shouldAdvance).toBe(false);
      expect(takeA.nextCleanStreak).toBe(1);

      const takeB = evaluateAccuracyGatedLadder({
        currentSpeedPct: takeA.nextSpeedPct,
        stepPct: 5,
        targetPct: 100,
        cleanStreak: takeA.nextCleanStreak,
        requiredCleanTakes: 2,
        takeAccuracy: 0.95,
      });
      expect(takeB.shouldAdvance).toBe(true);
      expect(takeB.nextSpeedPct).toBe(80);
      expect(takeB.nextCleanStreak).toBe(0);
    });

    it('caps speed at targetPct and reports mastery once at target', () => {
      const capHit = evaluateAccuracyGatedLadder({
        currentSpeedPct: 98,
        stepPct: 5,
        targetPct: 100,
        cleanStreak: 1,
        requiredCleanTakes: 2,
        takeAccuracy: 0.93,
      });
      expect(capHit.shouldAdvance).toBe(true);
      expect(capHit.nextSpeedPct).toBe(100);
      expect(capHit.nextCleanStreak).toBe(0);

      const mastered = evaluateAccuracyGatedLadder({
        currentSpeedPct: 100,
        stepPct: 5,
        targetPct: 100,
        cleanStreak: 1,
        requiredCleanTakes: 2,
        takeAccuracy: 0.96,
      });
      expect(mastered.shouldAdvance).toBe(false);
      expect(mastered.nextSpeedPct).toBe(100);
      expect(mastered.nextCleanStreak).toBe(2);
    });
  });
});
