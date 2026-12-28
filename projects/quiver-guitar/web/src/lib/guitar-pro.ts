import * as alphaTab from '@coderline/alphatab';
import { TUNINGS } from './music-text.ts';
import type { Beat, Measure, Note, NoteTechnique, Section, SongAST } from '@music-core';

const DURATIONS = [1, 2, 4, 8, 16];
const { model } = alphaTab;

function techniqueOf(note: alphaTab.model.Note): NoteTechnique | undefined {
  if (note.isDead) return 'x';
  if (note.isHammerPullOrigin) {
    return (note.hammerPullDestination?.fret ?? note.fret) < note.fret ? 'p' : 'h';
  }
  if (note.slideOutType !== model.SlideOutType.None) return 's';
  if (note.bendType !== model.BendType.None) return 'b';
  if (note.harmonicType === model.HarmonicType.Natural) return 'nh';
  if (note.isPalmMute) return 'pm';
  if (note.isLetRing) return 'lr';
  return undefined;
}

function toBeat(beat: alphaTab.model.Beat): Beat {
  const notes = beat.notes.map<Note>((n) => ({
    // alphaTab counts strings from the lowest up.
    string: 7 - n.string,
    fret: n.fret,
    technique: techniqueOf(n),
    ...(n.isTieDestination ? { tie: true } : {}),
  }));
  const duration = Number(beat.duration);
  return {
    duration: duration > 0 ? (DURATIONS.includes(duration) ? duration : 16) : 1,
    ...(beat.dots > 0 ? { dotted: true } : {}),
    ...(beat.tupletNumerator === 3 ? { triplet: true } : {}),
    ...(beat.chord?.name ? { chord: beat.chord.name } : {}),
    ...(beat.lyrics?.[0] ? { lyric: beat.lyrics[0] } : {}),
    notes,
  };
}

function pickTrack(score: alphaTab.model.Score): alphaTab.model.Staff {
  const staves = score.tracks.flatMap((t) => t.staves).filter((s) => s.tuning.length === 6);
  if (staves.length === 0) throw new Error('This file has no six-string guitar part.');
  return staves[0];
}

/** Reads the first six-string guitar part of a Guitar Pro file. */
export async function readGuitarPro(file: File): Promise<SongAST> {
  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(await file.arrayBuffer()), new alphaTab.Settings());
  const staff = pickTrack(score);
  const strings = [...staff.tuning].reverse();
  const tuning = TUNINGS.find((t) => t.strings.join() === strings.join()) ?? {
    id: 'custom',
    name: staff.tuningName || 'Custom tuning',
    strings,
  };
  const sections: Section[] = [];
  staff.bars.forEach((bar, index) => {
    const marker = bar.masterBar.section;
    if (marker || sections.length === 0) {
      sections.push({ id: `part-${sections.length + 1}`, name: marker?.text || marker?.marker || (index === 0 ? 'Start' : ''), measures: [] });
    }
    const measure: Measure = { index, beats: bar.voices[0].beats.filter((b) => b.graceType === model.GraceType.None).map(toBeat) };
    sections[sections.length - 1].measures.push(measure);
  });
  const first = score.masterBars[0];
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    title: score.title.trim() || file.name.replace(/\.[^.]+$/, ''),
    artist: score.artist.trim() || 'Unknown artist',
    tempo: score.tempo,
    timeSignature: { numerator: first.timeSignatureNumerator, denominator: first.timeSignatureDenominator },
    keySignature: keyName(staff.bars[0]),
    tuning,
    capo: staff.capo,
    syncPoints: [],
    voicingOverrides: {},
    sections,
    createdAt: now,
    updatedAt: now,
  };
}

const MAJOR = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
const MINOR = ['Abm', 'Ebm', 'Bbm', 'Fm', 'Cm', 'Gm', 'Dm', 'Am', 'Em', 'Bm', 'F#m', 'C#m', 'G#m', 'D#m', 'A#m'];

function keyName(bar: alphaTab.model.Bar): string {
  const names = bar.keySignatureType === model.KeySignatureType.Minor ? MINOR : MAJOR;
  return names[Number(bar.keySignature) + 7] ?? 'C';
}
