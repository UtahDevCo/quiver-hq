import type { Beat, GuitarTuning, Measure, Note, Section, SongAST } from './types.ts';
import { getConcertMidi, mod12, noteNameToPitchClass, TUNING_PRESETS } from './tuning.ts';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(value: string): string {
  return value
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

const STEP_ALTS: Array<{ step: string; alter: number }> = [
  { step: 'C', alter: 0 },
  { step: 'C', alter: 1 },
  { step: 'D', alter: 0 },
  { step: 'E', alter: -1 },
  { step: 'E', alter: 0 },
  { step: 'F', alter: 0 },
  { step: 'F', alter: 1 },
  { step: 'G', alter: 0 },
  { step: 'A', alter: -1 },
  { step: 'A', alter: 0 },
  { step: 'B', alter: -1 },
  { step: 'B', alter: 0 },
];

function midiToStepAlterOctave(midi: number): { step: string; alter: number; octave: number } {
  const rounded = Math.round(midi);
  const pc = mod12(rounded);
  const octave = Math.floor(rounded / 12) - 1;
  const { step, alter } = STEP_ALTS[pc];
  return { step, alter, octave };
}

function stepAlterOctaveToMidi(step: string, alter: number, octave: number): number {
  const basePc = noteNameToPitchClass(step);
  return (octave + 1) * 12 + basePc + alter;
}

const KEY_TO_FIFTHS: Record<string, number> = {
  C: 0, Am: 0,
  G: 1, Em: 1,
  D: 2, Bm: 2,
  A: 3, 'F#m': 3,
  E: 4, 'C#m': 4,
  B: 5, 'G#m': 5,
  'F#': 6, 'D#m': 6,
  F: -1, Dm: -1,
  Bb: -2, Gm: -2,
  Eb: -3, Cm: -3,
  Ab: -4, Fm: -4,
  Db: -5, Bbm: -5,
  Gb: -6, Ebm: -6,
};

const FIFTHS_TO_KEY: Record<number, string> = {
  0: 'C',
  1: 'G',
  2: 'D',
  3: 'A',
  4: 'E',
  5: 'B',
  6: 'F#',
  [-1]: 'F',
  [-2]: 'Bb',
  [-3]: 'Eb',
  [-4]: 'Ab',
  [-5]: 'Db',
  [-6]: 'Gb',
};

const TRIPLET = '        <time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>';

function durationToMusicXml({ duration, dotted, triplet }: Beat): { ticks: number; type: string } {
  // 12 to a quarter note divides evenly into triplet sixteenths.
  const map: Record<number, { ticks: number; type: string }> = {
    1: { ticks: 48, type: 'whole' },
    2: { ticks: 24, type: 'half' },
    4: { ticks: 12, type: 'quarter' },
    8: { ticks: 6, type: 'eighth' },
    16: { ticks: 3, type: '16th' },
  };
  const base = map[duration] ?? { ticks: 12, type: 'quarter' };
  return {
    ticks: Math.round(base.ticks * (dotted ? 1.5 : 1) * (triplet ? 2 / 3 : 1)),
    type: base.type,
  };
}

function musicXmlTypeToDuration(type: string, ticks: number, divisions: number): number {
  switch (type.trim().toLowerCase()) {
    case 'whole':
      return 1;
    case 'half':
      return 2;
    case 'quarter':
      return 4;
    case 'eighth':
      return 8;
    case '16th':
      return 16;
    default: {
      if (divisions > 0 && ticks > 0) {
        const quarters = ticks / divisions;
        if (quarters >= 3.5) return 1;
        if (quarters >= 1.75) return 2;
        if (quarters >= 0.85) return 4;
        if (quarters >= 0.4) return 8;
        return 16;
      }
      return 4;
    }
  }
}

function chordQualityToMusicXmlKind(quality: string): string {
  const q = quality.trim();
  const ql = q.toLowerCase();
  if (q === '' || ql === 'maj') return 'major';
  if (q === 'm' || ql === 'min') return 'minor';
  if (ql === '7') return 'dominant';
  if (ql === 'maj7' || q === 'M7') return 'major-seventh';
  if (ql === 'm7' || ql === 'min7') return 'minor-seventh';
  if (ql === 'sus4') return 'suspended-fourth';
  if (ql === 'sus2') return 'suspended-second';
  if (ql === 'dim') return 'diminished';
  if (ql === 'dim7') return 'diminished-seventh';
  if (ql === 'aug') return 'augmented';
  if (ql === '6') return 'major-sixth';
  if (ql === 'm6') return 'minor-sixth';
  if (ql === '9') return 'dominant-ninth';
  if (ql === 'm9') return 'minor-ninth';
  if (ql === 'maj9') return 'major-ninth';
  return 'other';
}

function musicXmlKindToQuality(kind: string, textAttr?: string): string {
  if (textAttr !== undefined) return textAttr;
  switch (kind.trim().toLowerCase()) {
    case 'major':
      return '';
    case 'minor':
      return 'm';
    case 'dominant':
      return '7';
    case 'major-seventh':
      return 'maj7';
    case 'minor-seventh':
      return 'm7';
    case 'suspended-fourth':
      return 'sus4';
    case 'suspended-second':
      return 'sus2';
    case 'diminished':
      return 'dim';
    case 'diminished-seventh':
      return 'dim7';
    case 'augmented':
      return 'aug';
    case 'major-sixth':
      return '6';
    case 'minor-sixth':
      return 'm6';
    case 'dominant-ninth':
      return '9';
    case 'minor-ninth':
      return 'm9';
    case 'major-ninth':
      return 'maj9';
    default:
      return '';
  }
}

function formatHarmonyXml(chordSymbol: string): string {
  const match = /^([A-Ga-g])([#b]?)([^/]*)(?:\/([A-Ga-g])([#b]?))?$/.exec(chordSymbol.trim());
  if (!match) return '';

  const [, rootStep, rootAcc, quality, bassStep, bassAcc] = match;
  const rootAlter = rootAcc === '#' ? 1 : rootAcc === 'b' ? -1 : 0;
  const kind = chordQualityToMusicXmlKind(quality);

  const lines: string[] = [
    '      <harmony>',
    '        <root>',
    `          <root-step>${rootStep.toUpperCase()}</root-step>`,
  ];
  if (rootAlter !== 0) {
    lines.push(`          <root-alter>${rootAlter}</root-alter>`);
  }
  lines.push('        </root>');
  lines.push(`        <kind text="${escapeXml(quality)}">${kind}</kind>`);

  if (bassStep) {
    const bassAlter = bassAcc === '#' ? 1 : bassAcc === 'b' ? -1 : 0;
    lines.push('        <bass>');
    lines.push(`          <bass-step>${bassStep.toUpperCase()}</bass-step>`);
    if (bassAlter !== 0) {
      lines.push(`          <bass-alter>${bassAlter}</bass-alter>`);
    }
    lines.push('        </bass>');
  }

  lines.push('      </harmony>');
  return lines.join('\n');
}

/**
 * Deterministic export of a SongAST to a valid MusicXML 4.0 score-partwise document.
 */
export function exportSongToMusicXML(song: SongAST): string {
  const fifths = KEY_TO_FIFTHS[song.keySignature] ?? 0;
  const out: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<score-partwise version="4.0">',
    '  <work>',
    `    <work-title>${escapeXml(song.title)}</work-title>`,
    '  </work>',
    '  <identification>',
    `    <creator type="composer">${escapeXml(song.artist)}</creator>`,
  ];

  if (song.arranger) {
    out.push(`    <creator type="arranger">${escapeXml(song.arranger)}</creator>`);
  }

  out.push(
    '  </identification>',
    '  <part-list>',
    '    <score-part id="P1">',
    '      <part-name>Acoustic Guitar</part-name>',
    '    </score-part>',
    '  </part-list>',
    '  <part id="P1">',
  );

  let measureNumber = 1;

  for (const section of song.sections) {
    section.measures.forEach((measure, idxInSection) => {
      out.push(`    <measure number="${measureNumber}">`);

      if (measureNumber === 1) {
        out.push(
          '      <attributes>',
          '        <divisions>12</divisions>',
          '        <key>',
          `          <fifths>${fifths}</fifths>`,
          '        </key>',
          '        <time>',
          `          <beats>${song.timeSignature.numerator}</beats>`,
          `          <beat-type>${song.timeSignature.denominator}</beat-type>`,
          '        </time>',
          '        <clef>',
          '          <sign>TAB</sign>',
          '          <line>5</line>',
          '        </clef>',
          '        <staff-details>',
          '          <staff-lines>6</staff-lines>',
        );

        // MusicXML line="1" is bottom string (String 6), line="6" is top string (String 1)
        song.tuning.strings.forEach((midi, sIdx) => {
          const { step, alter, octave } = midiToStepAlterOctave(midi);
          out.push(`          <staff-tuning line="${sIdx + 1}">`);
          out.push(`            <tuning-step>${step}</tuning-step>`);
          if (alter !== 0) {
            out.push(`            <tuning-alter>${alter}</tuning-alter>`);
          }
          out.push(`            <tuning-octave>${octave}</tuning-octave>`);
          out.push('          </staff-tuning>');
        });

        if (song.capo > 0) {
          out.push(`          <capo>${song.capo}</capo>`);
        }

        out.push(
          '        </staff-details>',
          '      </attributes>',
          '      <direction placement="above">',
          `        <sound tempo="${Math.round(song.tempo)}"/>`,
          '      </direction>',
        );
      }

      if (idxInSection === 0 && section.name) {
        out.push(
          '      <direction placement="above">',
          '        <direction-type>',
          `          <rehearsal>${escapeXml(section.name)}</rehearsal>`,
          '        </direction-type>',
          '      </direction>',
        );
      }

      for (const beat of measure.beats) {
        if (beat.chord) {
          const harmonyXml = formatHarmonyXml(beat.chord);
          if (harmonyXml) out.push(harmonyXml);
        }

        const { ticks, type } = durationToMusicXml(beat);

        if (beat.notes.length === 0) {
          out.push(
            '      <note>',
            '        <rest/>',
            `        <duration>${ticks}</duration>`,
            `        <type>${type}</type>`,
          );
          if (beat.dotted) out.push('        <dot/>');
          if (beat.triplet) out.push(TRIPLET);
          out.push('      </note>');
        } else {
          beat.notes.forEach((note, noteIdx) => {
            const concertMidi = getConcertMidi(
              song.tuning.strings,
              song.capo,
              note.string,
              note.fret,
            );
            const { step, alter, octave } = midiToStepAlterOctave(concertMidi);

            out.push('      <note>');
            if (noteIdx > 0) {
              out.push('        <chord/>');
            }
            out.push(
              '        <pitch>',
              `          <step>${step}</step>`,
            );
            if (alter !== 0) {
              out.push(`          <alter>${alter}</alter>`);
            }
            out.push(
              `          <octave>${octave}</octave>`,
              '        </pitch>',
              `        <duration>${ticks}</duration>`,
              `        <type>${type}</type>`,
            );
            if (beat.dotted) {
              out.push('        <dot/>');
            }
            if (beat.triplet) out.push(TRIPLET);
            out.push(
              '        <notations>',
              '          <technical>',
              `            <string>${note.string}</string>`,
              `            <fret>${note.fret}</fret>`,
              '          </technical>',
              '        </notations>',
            );
            if (noteIdx === 0 && beat.lyric) {
              out.push(
                '        <lyric number="1">',
                `          <text>${escapeXml(beat.lyric)}</text>`,
                '        </lyric>',
              );
            }
            out.push('      </note>');
          });
        }
      }

      out.push('    </measure>');
      measureNumber++;
    });
  }

  out.push('  </part>', '</score-partwise>');
  return out.join('\n');
}

function extractTagText(xml: string, tagName: string): string | undefined {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = re.exec(xml);
  return m ? unescapeXml(m[1].trim()) : undefined;
}

function parseHarmonyBlock(harmonyXml: string): string | undefined {
  const rootStep = extractTagText(harmonyXml, 'root-step');
  if (!rootStep) return undefined;
  const rootAlterNum = Number(extractTagText(harmonyXml, 'root-alter') ?? '0');
  const rootAcc = rootAlterNum > 0 ? '#' : rootAlterNum < 0 ? 'b' : '';

  const kindMatch = /<kind(?:\s+[^>]*text="([^"]*)")?[^>]*>([\s\S]*?)<\/kind>/i.exec(harmonyXml);
  const textAttr = kindMatch && kindMatch[1] !== undefined ? unescapeXml(kindMatch[1]) : undefined;
  const kindVal = kindMatch ? unescapeXml(kindMatch[2].trim()) : 'major';
  const quality = musicXmlKindToQuality(kindVal, textAttr);

  const bassStep = extractTagText(harmonyXml, 'bass-step');
  let bassPart = '';
  if (bassStep) {
    const bassAlterNum = Number(extractTagText(harmonyXml, 'bass-alter') ?? '0');
    const bassAcc = bassAlterNum > 0 ? '#' : bassAlterNum < 0 ? 'b' : '';
    bassPart = `/${bassStep.toUpperCase()}${bassAcc}`;
  }

  return `${rootStep.toUpperCase()}${rootAcc}${quality}${bassPart}`;
}

function matchTuningPreset(strings: number[]): GuitarTuning {
  for (const preset of Object.values(TUNING_PRESETS)) {
    if (
      preset.strings.length === strings.length &&
      preset.strings.every((m, idx) => m === strings[idx])
    ) {
      return { ...preset, strings: [...preset.strings] };
    }
  }
  return {
    id: 'custom',
    name: 'Custom Tuning',
    strings,
  };
}

/**
 * Dependency-free MusicXML 4.0 parser (works in Node & Browser without DOMParser).
 * Converts a MusicXML score-partwise document into a canonical SongAST.
 */
export function importMusicXMLToSong(xml: string, filename?: string): SongAST {
  const fallbackTitle = filename
    ? filename.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim()
    : 'Untitled Song';

  const title =
    extractTagText(xml, 'work-title') ||
    extractTagText(xml, 'movement-title') ||
    fallbackTitle;

  const composerMatch = /<creator\s+type="composer"[^>]*>([\s\S]*?)<\/creator>/i.exec(xml);
  const arrangerMatch = /<creator\s+type="arranger"[^>]*>([\s\S]*?)<\/creator>/i.exec(xml);
  const artist = composerMatch ? unescapeXml(composerMatch[1].trim()) : 'Unknown Artist';
  const arranger = arrangerMatch ? unescapeXml(arrangerMatch[1].trim()) : undefined;

  const tempoMatch = /<sound[^>]*tempo="([0-9.]+)"/i.exec(xml);
  const tempo = tempoMatch ? Math.round(Number(tempoMatch[1])) : 100;

  const divisions = Number(extractTagText(xml, 'divisions') ?? '4') || 4;
  const beatsNum = Number(extractTagText(xml, 'beats') ?? '4') || 4;
  const beatType = Number(extractTagText(xml, 'beat-type') ?? '4') || 4;
  const fifths = Number(extractTagText(xml, 'fifths') ?? '0') || 0;
  const keySignature = FIFTHS_TO_KEY[fifths] ?? 'C';

  // Parse staff-tuning lines
  const tuningStrings = [...TUNING_PRESETS['e-standard'].strings];
  const tuningRe = /<staff-tuning\s+line="(\d+)"[^>]*>([\s\S]*?)<\/staff-tuning>/gi;
  let tm: RegExpExecArray | null;
  while ((tm = tuningRe.exec(xml)) !== null) {
    const line = Number(tm[1]);
    const body = tm[2];
    const step = extractTagText(body, 'tuning-step');
    const alter = Number(extractTagText(body, 'tuning-alter') ?? '0') || 0;
    const octave = Number(extractTagText(body, 'tuning-octave') ?? '4');
    if (step && line >= 1 && line <= 6) {
      tuningStrings[line - 1] = stepAlterOctaveToMidi(step, alter, octave);
    }
  }
  const tuning = matchTuningPreset(tuningStrings);

  const capo = Number(extractTagText(xml, 'capo') ?? '0') || 0;

  // Extract measures
  const sections: Section[] = [];
  let currentSection: Section = { id: 'section-1', name: 'Main', measures: [] };
  let measureIdx = 0;

  const measureRe = /<measure\b[^>]*>([\s\S]*?)<\/measure>/gi;
  let mm: RegExpExecArray | null;
  while ((mm = measureRe.exec(xml)) !== null) {
    const measureXml = mm[1];

    // Check for rehearsal / section marker
    const rehearsal = extractTagText(measureXml, 'rehearsal');
    if (rehearsal) {
      if (currentSection.measures.length > 0) {
        sections.push(currentSection);
      }
      const secId = rehearsal
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || `section-${sections.length + 1}`;
      currentSection = { id: secId, name: rehearsal, measures: [] };
    }

    // Walk <harmony> and <note> elements in document order
    const itemRe = /<(harmony|note)\b[^>]*>([\s\S]*?)<\/\1>/gi;
    const beats: Beat[] = [];
    let pendingChord: string | undefined;
    let measureChord: string | undefined;

    let im: RegExpExecArray | null;
    while ((im = itemRe.exec(measureXml)) !== null) {
      const tag = im[1].toLowerCase();
      const body = im[2];

      if (tag === 'harmony') {
        const chord = parseHarmonyBlock(body);
        if (chord) {
          pendingChord = chord;
          if (!measureChord) measureChord = chord;
        }
        continue;
      }

      // <note>
      const isChordContinuation = /<chord\s*\/>/i.test(body);
      const isRest = /<rest\b[^>]*\/?>/i.test(body);
      const ticks = Number(extractTagText(body, 'duration') ?? String(divisions)) || divisions;
      const typeStr = extractTagText(body, 'type') ?? '';
      const dotted = /<dot\s*\/>/i.test(body);
      const triplet = extractTagText(body, 'actual-notes') === '3';
      const duration = musicXmlTypeToDuration(typeStr, ticks, divisions);

      const lyricBlockMatch = /<lyric\b[^>]*>([\s\S]*?)<\/lyric>/i.exec(body);
      const lyricText = lyricBlockMatch ? extractTagText(lyricBlockMatch[1], 'text') : undefined;

      let noteObj: Note | undefined;
      if (!isRest) {
        const stringNumStr = extractTagText(body, 'string');
        const fretNumStr = extractTagText(body, 'fret');
        if (stringNumStr !== undefined && fretNumStr !== undefined) {
          noteObj = {
            string: Number(stringNumStr),
            fret: Number(fretNumStr),
          };
        } else {
          // Derive string/fret from <pitch> if TAB technical tags are absent
          const step = extractTagText(body, 'step');
          const alter = Number(extractTagText(body, 'alter') ?? '0') || 0;
          const octave = Number(extractTagText(body, 'octave') ?? '3');
          if (step) {
            const midi = stepAlterOctaveToMidi(step, alter, octave);
            // Pick highest-numbered string where fret >= 0 and <= 15
            for (let s = 6; s >= 1; s--) {
              const fret = midi - (tuning.strings[6 - s] + capo);
              if (fret >= 0 && fret <= 15) {
                noteObj = { string: s, fret };
                break;
              }
            }
          }
        }
      }

      if (isChordContinuation && beats.length > 0) {
        if (noteObj) {
          beats[beats.length - 1].notes.push(noteObj);
        }
      } else {
        const beat: Beat = {
          duration,
          dotted: dotted || undefined,
          ...(triplet ? { triplet } : {}),
          chord: pendingChord,
          lyric: lyricText || undefined,
          notes: noteObj ? [noteObj] : [],
        };
        pendingChord = undefined;
        beats.push(beat);
      }
    }

    const measure: Measure = {
      index: measureIdx,
      chord: measureChord,
      beats,
    };
    currentSection.measures.push(measure);
    measureIdx++;
  }

  if (currentSection.measures.length > 0 || sections.length === 0) {
    sections.push(currentSection);
  }

  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'imported-song';

  return {
    id: slug,
    title,
    artist,
    arranger,
    source: filename ? `musicxml:${filename}` : 'musicxml',
    tempo,
    timeSignature: { numerator: beatsNum, denominator: beatType },
    keySignature,
    tuning,
    capo,
    syncPoints: [{ barIndex: 0, beatOffset: 0, timeMs: 0 }],
    voicingOverrides: {},
    sections,
  };
}
