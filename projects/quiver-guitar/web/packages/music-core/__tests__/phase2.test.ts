import { describe, expect, it } from 'vitest';
import * as alphaTab from '@coderline/alphatab';
import fixtureJson from '../../../../internal/testsong/fixture.json';
import {
  applyMeasuresPatch,
  buildMiniSongFromMeasures,
  canRedoHistory,
  canUndoHistory,
  compileSongToAlphaTex,
  createEditHistory,
  decryptSharePayload,
  encryptSharePayload,
  extractMeasuresSlice,
  pushEditHistory,
  redoEditHistory,
  removeNoteFromBeat,
  sanitizeSongForShare,
  setBeatChord,
  setBeatDuration,
  setBeatLyric,
  setNoteOnBeat,
  simplifyMeasureStretches,
  toggleBeatTechnique,
  undoEditHistory,
  validateMeasure,
  validateSongRange,
} from '../index.ts';
import type { Measure, SongAST } from '../types.ts';

const fixture = fixtureJson as SongAST;

function parseWithAlphaTab(tex: string) {
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(tex, new alphaTab.Settings());
  return importer.readScore();
}

describe('Phase 2: Playability & Rhythm Validator', () => {
  it('passes valid 4/4 measures including dotted rhythms and open strings with high frets', () => {
    const validMeasure: Measure = {
      index: 0,
      beats: [
        // Dotted quarter (0.375) + eighth (0.125) + half (0.5) = 1.0 (4/4)
        {
          duration: 4,
          dotted: true,
          notes: [
            { string: 6, fret: 0 }, // open string ignored for stretch
            { string: 1, fret: 7 },
            { string: 2, fret: 5 },
          ],
        },
        {
          duration: 8,
          notes: [{ string: 1, fret: 8 }],
        },
        {
          duration: 2,
          notes: [
            { string: 5, fret: 3 },
            { string: 3, fret: 5 },
            { string: 2, fret: 7 },
          ],
        },
      ],
    };

    const issues = validateMeasure(validMeasure, { numerator: 4, denominator: 4 });
    expect(issues).toEqual([]);
  });

  it('detects RHYTHM_MISMATCH, DUPLICATE_STRING, NEGATIVE_FRET, and WIDE_STRETCH', () => {
    const brokenMeasure: Measure = {
      index: 2,
      beats: [
        // Only 3 quarter notes in 4/4 -> RHYTHM_MISMATCH
        {
          duration: 4,
          notes: [
            { string: 6, fret: 1 },
            { string: 1, fret: 7 }, // 6-fret stretch -> WIDE_STRETCH
          ],
        },
        {
          duration: 4,
          notes: [
            { string: 3, fret: 2 },
            { string: 3, fret: 4 }, // same string -> DUPLICATE_STRING
          ],
        },
        {
          duration: 4,
          notes: [{ string: 4, fret: -1 }], // fret < 0 -> NEGATIVE_FRET
        },
      ],
    };

    const issues = validateMeasure(brokenMeasure, { numerator: 4, denominator: 4 }, 4);
    const codes = issues.map((i) => i.code);

    expect(codes).toContain('RHYTHM_MISMATCH');
    expect(codes).toContain('WIDE_STRETCH');
    expect(codes).toContain('DUPLICATE_STRING');
    expect(codes).toContain('NEGATIVE_FRET');

    const stretchIssue = issues.find((i) => i.code === 'WIDE_STRETCH');
    expect(stretchIssue?.severity).toBe('warning');
    expect(stretchIssue?.measureIndex).toBe(2);
    expect(stretchIssue?.beatIndex).toBe(0);
  });

  it('validates only the requested bar range with validateSongRange', () => {
    // Inject a wide stretch into measure 1 (bar index 1)
    const edited = setNoteOnBeat(
      setNoteOnBeat(fixture, 1, 0, 6, 1),
      1,
      0,
      1,
      8,
    );

    const range0Only = validateSongRange(edited, 0, 0);
    expect(range0Only.some((i) => i.code === 'WIDE_STRETCH')).toBe(false);

    const range1 = validateSongRange(edited, 1, 1);
    expect(range1.some((i) => i.code === 'WIDE_STRETCH' && i.measureIndex === 1)).toBe(true);
  });

  it('simplifyMeasureStretches fixes a 6-fret stretch while preserving the highest melody note', () => {
    const stretchedMeasure: Measure = {
      index: 0,
      beats: [
        {
          duration: 4,
          notes: [
            { string: 6, fret: 1 }, // bass F2
            { string: 4, fret: 2 }, // inner E3
            { string: 1, fret: 7 }, // top melody B4
          ],
        },
        { duration: 4, notes: [{ string: 1, fret: 5 }] },
        { duration: 4, notes: [{ string: 2, fret: 5 }] },
        { duration: 4, notes: [{ string: 3, fret: 4 }] },
      ],
    };

    const beforeIssues = validateMeasure(stretchedMeasure, { numerator: 4, denominator: 4 }, 4);
    expect(beforeIssues.some((i) => i.code === 'WIDE_STRETCH')).toBe(true);

    const simplified = simplifyMeasureStretches(stretchedMeasure, 4);

    // Original measure must not be mutated
    expect(stretchedMeasure.beats[0].notes[0].fret).toBe(1);

    // Highest melody note (string 1, fret 7) must remain completely intact
    const melodyNote = simplified.beats[0].notes.find((n) => n.string === 1);
    expect(melodyNote).toBeDefined();
    expect(melodyNote?.fret).toBe(7);

    // Resulting measure must have zero validation issues
    const afterIssues = validateMeasure(simplified, { numerator: 4, denominator: 4 }, 4);
    expect(afterIssues).toEqual([]);
  });
});

describe('Phase 2: Direct Canvas Editor & Patch Diff Engine', () => {
  it('supports pure immutable editing helpers (note, duration, technique, lyric, chord)', () => {
    // 1. setNoteOnBeat (add and update)
    let song = setNoteOnBeat(fixture, 0, 0, 1, 5, 1);
    expect(song).not.toBe(fixture);
    const beat0Notes = song.sections[0].measures[0].beats[0].notes;
    expect(beat0Notes.find((n) => n.string === 1)).toEqual({
      string: 1,
      fret: 5,
      finger: 1,
    });

    // Update existing note fret
    song = setNoteOnBeat(song, 0, 0, 1, 7, 3);
    expect(song.sections[0].measures[0].beats[0].notes.find((n) => n.string === 1)).toEqual({
      string: 1,
      fret: 7,
      finger: 3,
    });

    // 2. toggleBeatTechnique (set h, switch to b, toggle b off)
    song = toggleBeatTechnique(song, 0, 0, 1, 'h');
    expect(song.sections[0].measures[0].beats[0].notes.find((n) => n.string === 1)?.technique).toBe('h');

    song = toggleBeatTechnique(song, 0, 0, 1, 'b');
    expect(song.sections[0].measures[0].beats[0].notes.find((n) => n.string === 1)?.technique).toBe('b');

    song = toggleBeatTechnique(song, 0, 0, 1, 'b');
    expect(song.sections[0].measures[0].beats[0].notes.find((n) => n.string === 1)?.technique).toBeUndefined();

    // 3. setBeatDuration
    song = setBeatDuration(song, 0, 0, 8, true);
    expect(song.sections[0].measures[0].beats[0].duration).toBe(8);
    expect(song.sections[0].measures[0].beats[0].dotted).toBe(true);

    // 4. setBeatLyric & setBeatChord
    song = setBeatLyric(song, 0, 0, 'Hear');
    song = setBeatChord(song, 0, 0, 'Gadd9');
    expect(song.sections[0].measures[0].beats[0].lyric).toBe('Hear');
    expect(song.sections[0].measures[0].beats[0].chord).toBe('Gadd9');

    // Clearing lyric/chord removes the property
    song = setBeatLyric(song, 0, 0, '   ');
    song = setBeatChord(song, 0, 0, '');
    expect(song.sections[0].measures[0].beats[0].lyric).toBeUndefined();
    expect(song.sections[0].measures[0].beats[0].chord).toBeUndefined();

    // 5. removeNoteFromBeat
    song = removeNoteFromBeat(song, 0, 0, 1);
    expect(song.sections[0].measures[0].beats[0].notes.find((n) => n.string === 1)).toBeUndefined();
  });

  it('extracts measures, applies patches, and compiles Before/After mini songs + techniques to valid alphaTex', () => {
    const beforeSlice = extractMeasuresSlice(fixture, 0, 1);
    expect(beforeSlice.length).toBe(2);
    expect(beforeSlice[0].index).toBe(0);
    expect(beforeSlice[1].index).toBe(1);

    // Modify the slice with techniques (hammer-on, slide, bend)
    let patchedSong = setNoteOnBeat(fixture, 0, 0, 1, 5);
    patchedSong = toggleBeatTechnique(patchedSong, 0, 0, 1, 'h');
    patchedSong = setNoteOnBeat(patchedSong, 0, 1, 2, 7);
    patchedSong = toggleBeatTechnique(patchedSong, 0, 1, 2, 's');
    patchedSong = setNoteOnBeat(patchedSong, 1, 0, 3, 7);
    patchedSong = toggleBeatTechnique(patchedSong, 1, 0, 3, 'b');

    const afterSlice = extractMeasuresSlice(patchedSong, 0, 1);
    const reapplied = applyMeasuresPatch(fixture, afterSlice);
    expect(reapplied.sections[0].measures[0].beats[0].notes.find((n) => n.string === 1)?.technique).toBe('h');
    expect(reapplied.sections[0].measures[1].beats[0].notes.find((n) => n.string === 3)?.technique).toBe('b');

    // Build mini songs for Before vs. After alphaTab diff cards
    const beforeMini = buildMiniSongFromMeasures(fixture, beforeSlice, 'Before');
    const afterMini = buildMiniSongFromMeasures(fixture, afterSlice, 'After');

    expect(beforeMini.title).toContain('(Before)');
    expect(afterMini.title).toContain('(After)');
    expect(afterMini.sections.length).toBe(1);
    expect(afterMini.sections[0].measures.length).toBe(2);

    const afterTex = compileSongToAlphaTex(afterMini, { stage: 1 });
    expect(afterTex).toContain('{h}');
    expect(afterTex).toContain('{sl}');
    expect(afterTex).toContain('{b (0 4)}');

    const score = parseWithAlphaTab(afterTex);
    expect(score.masterBars.length).toBe(2);

    // Verify memoryFadeLevel suppresses lyrics and chords cleanly
    const totalMeasures = fixture.sections.reduce((acc, s) => acc + s.measures.length, 0);
    const fadedTex = compileSongToAlphaTex(fixture, { stage: 1, memoryFadeLevel: 3 });
    expect(fadedTex).not.toContain('txt "');
    expect(fadedTex).not.toContain('ch "');
    expect(parseWithAlphaTab(fadedTex).masterBars.length).toBe(totalMeasures);
  });

  it('manages pure Undo/Redo edit history cleanly', () => {
    let history = createEditHistory(fixture);
    expect(canUndoHistory(history)).toBe(false);
    expect(canRedoHistory(history)).toBe(false);

    const step1 = setBeatChord(fixture, 0, 0, 'Em7');
    history = pushEditHistory(history, step1);
    expect(canUndoHistory(history)).toBe(true);
    expect(history.present.sections[0].measures[0].beats[0].chord).toBe('Em7');

    history = undoEditHistory(history);
    expect(canUndoHistory(history)).toBe(false);
    expect(canRedoHistory(history)).toBe(true);
    expect(history.present).toBe(fixture);

    history = redoEditHistory(history);
    expect(canUndoHistory(history)).toBe(true);
    expect(canRedoHistory(history)).toBe(false);
    expect(history.present).toBe(step1);
  });
});

describe('Phase 2: E2EE Web Crypto Share Helper', () => {
  it('shares the transcription without the original upload or recording', () => {
    const owned = {
      ...fixture,
      source: 'songbook:my-book.pdf (pp. 5-14)',
      sourceDocument: { kind: 'pdf', filename: 'my-book.pdf', url: '/api/songs/x/source' },
      localAudioFile: 'backing.mp3',
      _internalDraftId: 'secret-123',
      privateNotes: 'do not share',
    } as unknown as SongAST;
    const before = structuredClone(owned);

    const { source: _source, localAudioFile: _audio, ...expected } = fixture;
    expect(sanitizeSongForShare(owned)).toEqual(expected);
    expect(owned).toEqual(before);
  });

  it('encrypts and decrypts a SongAST roundtrip via Node 22 Web Crypto AES-GCM 256-bit', async () => {
    const cleanSong = sanitizeSongForShare({
      ...fixture,
      localAudioFile: '/tmp/private.wav',
    });

    const { ciphertext, iv, keyFragment } = await encryptSharePayload(cleanSong);

    // Base64url safe for URL fragment (#key=...)
    expect(keyFragment).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(iv).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(ciphertext).toMatch(/^[A-Za-z0-9_-]+$/);

    const decrypted = await decryptSharePayload(ciphertext, iv, keyFragment);
    expect(decrypted).toEqual(cleanSong);
    expect(decrypted.localAudioFile).toBeUndefined();

    // Tampered key must fail AES-GCM authentication
    const badKey = (keyFragment[0] === 'A' ? 'B' : 'A') + keyFragment.slice(1);
    await expect(decryptSharePayload(ciphertext, iv, badKey)).rejects.toThrow();
  });
});
