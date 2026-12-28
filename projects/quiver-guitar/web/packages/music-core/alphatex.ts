import type { Beat, GuitarTuning, Measure, Note, SongAST, Voicing } from './types.ts';
import { midiToNoteName, noteNameToPitchClass, transposeChordSymbol, TUNING_PRESETS } from './tuning.ts';
import { keyPrefersFlats, parseKeySignature } from './harmony.ts';
import { getVoicingsForChord } from './voicings.ts';

export interface CompileAlphaTexOptions {
  stage: 1 | 2 | 3;
  displayCapo?: number;
  physicalTuning?: GuitarTuning;
  showConcertChords?: boolean;
  /** Optional progressive memory fade level (0 = full, 1 = hide lyrics, 2 = hide lyrics & mid-bar chords, 3 = hide lyrics & all chords). */
  memoryFadeLevel?: 0 | 1 | 2 | 3;
  /** Notate at the pitch of the chord shapes, so staff, key signature and chord names agree under a capo. */
  writtenPitch?: boolean;
}

function chordRootPitch(chord: string): number | null {
  const root = /^[A-G][#b]?/.exec(chord.trim())?.[0];
  return root ? noteNameToPitchClass(root) : null;
}

/** Transcriptions store either the sounding key or the key of the shapes. The closing chord tells which. */
export function getShapeKey(song: SongAST): string {
  const key = song.keySignature?.trim() || 'C';
  if (!song.capo) return key;
  const shifted = transposeChordSymbol(key, -song.capo);
  const chords = song.sections.flatMap((s) =>
    s.measures.flatMap((m) => [m.chord, ...m.beats.map((b) => b.chord)]),
  );
  const last = chords.filter((c): c is string => Boolean(c)).pop();
  const lastPitch = last ? chordRootPitch(last) : null;
  return lastPitch !== null && lastPitch === chordRootPitch(shifted) ? shifted : key;
}

/**
 * The chord sounding when a bar begins. Songs store a bar's first named chord on the bar as well,
 * even when it arrives mid-bar, so until then the previous chord still holds.
 */
export function openingChord(measure: Measure, previous: string): string {
  const firstNamed = measure.beats.findIndex((b) => b.chord);
  if (previous && firstNamed > 0 && measure.beats[firstNamed].chord === measure.chord) return previous;
  return measure.chord ?? previous;
}

/** Names a chord shape by the pitch it sounds at, spelled for the key it lands in. */
export function concertChordName(song: SongAST, chord: string, shift: number): string {
  if (shift === 0) return chord;
  const { root, mode } = parseKeySignature(transposeChordSymbol(getShapeKey(song), shift));
  return transposeChordSymbol(chord, shift, keyPrefersFlats(root, mode));
}

const MAJOR_KEYS_BY_PITCH = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_KEYS_BY_PITCH = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];

function formatKeySignature(key: string): string | null {
  const pitch = chordRootPitch(key);
  if (pitch === null) return null;
  const minor = /^[A-G][#b]?\s*(m(?!aj)|min)/i.test(key.trim());
  return minor ? `${MINOR_KEYS_BY_PITCH[pitch]}minor` : MAJOR_KEYS_BY_PITCH[pitch];
}

/** Guitar is written an octave above where it sounds. */
const GUITAR_OCTAVE = 12;

/** Semitones from a chord shape's name to what the listener hears. */
export function soundingShift(tuning: GuitarTuning, capo: number): number {
  return tuning.strings[5] - TUNING_PRESETS['e-standard'].strings[5] + capo;
}

function writtenPitchLines(song: SongAST, tuning: GuitarTuning, capo: number, concert: boolean): string[] {
  const offset = soundingShift(tuning, capo);
  const shapeKey = getShapeKey(song);
  const key = formatKeySignature(concert ? transposeChordSymbol(shapeKey, offset) : shapeKey);
  const lines = concert ? [] : [`\\displaytranspose ${GUITAR_OCTAVE - offset}`];
  return key ? [...lines, `\\ks ${key}`] : lines;
}

function escapeAlphaTexString(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/"/g, "'").replace(/\r?\n/g, ' ').trim();
}

function formatTuningForAlphaTex(tuning: GuitarTuning): string {
  const preferFlats =
    tuning.id.includes('eb') ||
    tuning.id.includes('db') ||
    tuning.name.toLowerCase().includes('b');
  // alphaTex \tuning expects strings from highest (String 1) to lowest (String 6)
  const reversed = [...tuning.strings].reverse();
  return reversed.map((midi) => midiToNoteName(midi, preferFlats)).join(' ');
}

export function resolveVoicingForBeat(
  song: SongAST,
  sectionId: string,
  chordStart: { bar: number; beat: number },
  chordSymbol: string,
  tuning: GuitarTuning,
): Voicing | undefined {
  const overrides = song.voicingOverrides ?? {};
  const beatKey = `${chordStart.bar}:${chordStart.beat}`;
  if (overrides[beatKey]) return overrides[beatKey];

  const sectionKey = `${sectionId}:${chordSymbol}`;
  if (overrides[sectionKey]) return overrides[sectionKey];

  if (overrides[chordSymbol]) return overrides[chordSymbol];

  const voicings = getVoicingsForChord(chordSymbol, tuning);
  return voicings[0];
}

function formatNoteEffectSuffix(note: Partial<Note>): string {
  const parts: string[] = [];
  const tech = note.technique;

  if (tech === 'h' || tech === 'p' || (!tech && (note.hammerOn || note.pullOff))) {
    parts.push('h');
  } else if (tech === 's' || (!tech && note.slide)) {
    parts.push('sl');
  } else if (tech === 'b') {
    parts.push('b (0 4)');
  } else if (tech === 'nh') {
    parts.push('nh');
  } else if (tech === 'pm') {
    parts.push('pm');
  } else if (tech === 'lr') {
    parts.push('lr');
  } else if (tech === 't') {
    parts.push('t');
  }

  if (parts.length === 0) return '';
  return `{${parts.join(' ')}}`;
}

function formatSingleNoteToken(n: Partial<Note> & { string: number; fret: number }): string {
  if (n.technique === 'x') {
    return `x.${n.string}`;
  }
  return `${n.fret}.${n.string}${formatNoteEffectSuffix(n)}`;
}

function formatNotesToken(
  notes: Array<Partial<Note> & { string: number; fret: number }>,
  duration: number,
): string {
  const valid = notes.filter((n) => n.fret >= 0 && n.string >= 1 && n.string <= 6);
  if (valid.length === 0) {
    return `r.${duration}`;
  }
  if (valid.length === 1) {
    return `${formatSingleNoteToken(valid[0])}.${duration}`;
  }
  // Sort low string (6) to high string (1) for deterministic output
  const sorted = [...valid].sort((a, b) => b.string - a.string);
  const inner = sorted.map((n) => formatSingleNoteToken(n)).join(' ');
  return `(${inner}).${duration}`;
}

function formatBeatEffects(parts: string[]): string {
  if (parts.length === 0) return '';
  return ` {${parts.join(' ')}}`;
}

/**
 * Deterministic compiler generating valid alphaTex for `@coderline/alphatab` v1.4+.
 * - Stage 1: Full Score + Fingerstyle Tab (exact arranged notes, chords, lyrics)
 * - Stage 2: Compact Tab + Chords + Lyrics (streamlined tab with chord & lyric cues)
 * - Stage 3: Voiced Full Chord-Tab + Strum Lane (resolves voicings through overrides + strum arrows)
 */
export function compileSongToAlphaTex(
  song: SongAST,
  options: CompileAlphaTexOptions,
): string {
  const {
    stage,
    displayCapo,
    physicalTuning,
    showConcertChords = false,
    memoryFadeLevel = 0,
    writtenPitch = false,
  } = options;
  const effectiveTuning = physicalTuning ?? song.tuning;
  const effectiveCapo = displayCapo ?? song.capo;
  const hideLyrics = memoryFadeLevel >= 1;
  const hideMidBarChords = memoryFadeLevel >= 2;
  const hideAllChords = memoryFadeLevel >= 3;

  const concertShift = writtenPitch ? soundingShift(effectiveTuning, effectiveCapo) : song.capo;
  const pitchLines = writtenPitchLines(song, effectiveTuning, effectiveCapo, showConcertChords);
  const lines: string[] = [
    `\\title "${escapeAlphaTexString(song.title)}"`,
    `\\artist "${escapeAlphaTexString(song.artist)}"`,
    `\\tempo ${Math.max(20, Math.round(song.tempo || 92))}`,
    `\\instrument 25`,
    `\\tuning ${formatTuningForAlphaTex(effectiveTuning)}`,
    `\\capo ${Math.max(0, Math.round(effectiveCapo))}`,
    ...(writtenPitch ? pitchLines.filter((l) => !l.startsWith('\\ks')) : []),
    '.',
  ];

  let isFirstMeasure = true;
  let lastActiveChord = '';
  // A shape picked for one chord holds until the next chord name, not for a single beat.
  let chordStart = { bar: 0, beat: 0 };

  for (const section of song.sections) {
    section.measures.forEach((measure, measureIdxInSection) => {
      const tokens: string[] = [];

      if (isFirstMeasure) {
        tokens.push(`\\ts ${song.timeSignature.numerator} ${song.timeSignature.denominator}`);
        if (writtenPitch) tokens.push(...pitchLines.filter((l) => l.startsWith('\\ks')));
        isFirstMeasure = false;
      }

      if (measureIdxInSection === 0 && section.name) {
        tokens.push(`\\section "${escapeAlphaTexString(section.name)}"`);
      }

      let measureChord = openingChord(measure, lastActiveChord);
      const opensNewChord = measureChord !== lastActiveChord && !measure.beats.some((b) => b.chord === measureChord);
      if (measureChord !== lastActiveChord) {
        chordStart = { bar: measure.index, beat: 0 };
        lastActiveChord = measureChord;
      }

      measure.beats.forEach((beat: Beat, beatIndex: number) => {
        if (beat.chord) {
          measureChord = beat.chord;
          lastActiveChord = beat.chord;
          chordStart = { bar: measure.index, beat: beatIndex };
        }

        const effects: string[] = [];
        if (beat.dotted) {
          effects.push('d');
        }
        if (beat.triplet) {
          effects.push('tu 3');
        }

        const allowChord = !hideAllChords && (!hideMidBarChords || beatIndex === 0);
        const newChord = beat.chord ?? (beatIndex === 0 && opensNewChord ? measureChord : undefined);
        const displayChord =
          allowChord && newChord ? (showConcertChords ? concertChordName(song, newChord, concertShift) : newChord) : undefined;

        if (stage === 1) {
          if (displayChord) {
            effects.push(`ch "${escapeAlphaTexString(displayChord)}"`);
          }
          if (beat.lyric && !hideLyrics) {
            effects.push(`txt "${escapeAlphaTexString(beat.lyric)}"`);
          }
          const noteToken = formatNotesToken(beat.notes, beat.duration);
          tokens.push(`${noteToken}${formatBeatEffects(effects)}`);
        } else if (stage === 2) {
          if (displayChord) {
            effects.push(`ch "${escapeAlphaTexString(displayChord)}"`);
          }
          if (beat.lyric && !hideLyrics) {
            effects.push(`txt "${escapeAlphaTexString(beat.lyric)}"`);
          }
          const noteToken = formatNotesToken(beat.notes, beat.duration);
          tokens.push(`${noteToken}${formatBeatEffects(effects)}`);
        } else {
          // Stage 3: Voiced Full Chord-Tab + Strum Lane
          const activeChord = beat.chord ?? measureChord;
          if (displayChord) {
            effects.push(`ch "${escapeAlphaTexString(displayChord)}"`);
          }

          if (beat.strum === 'D') {
            effects.push('ad');
          } else if (beat.strum === 'U') {
            effects.push('au');
          }

          if (beat.lyric && !hideLyrics) {
            effects.push(`txt "${escapeAlphaTexString(beat.lyric)}"`);
          }

          let voicedNotes: Array<{ string: number; fret: number }> = beat.notes;
          if (activeChord) {
            const voicing = resolveVoicingForBeat(
              song,
              section.id,
              chordStart,
              activeChord,
              effectiveTuning,
            );
            if (voicing) {
              voicedNotes = [];
              for (let i = 0; i < voicing.frets.length; i++) {
                const fret = voicing.frets[i];
                if (fret >= 0) {
                  voicedNotes.push({ string: 6 - i, fret });
                }
              }
            }
          }

          const noteToken = formatNotesToken(voicedNotes, beat.duration);
          tokens.push(`${noteToken}${formatBeatEffects(effects)}`);
        }
      });

      if (measure.beats.length === 0) {
        tokens.push('r.1');
      }

      tokens.push('|');
      lines.push(tokens.join(' '));
    });
  }

  return lines.join('\n');
}
