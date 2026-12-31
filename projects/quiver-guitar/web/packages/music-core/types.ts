export interface TimeSignature {
  numerator: number;
  denominator: number;
}

export interface GuitarTuning {
  id: string;
  name: string;
  /** 6 MIDI note numbers ordered String 6 (low E) to String 1 (high E). */
  strings: number[];
  /** Optional human-readable note labels ordered String 6 to String 1 (e.g. ['E2', 'A2', 'D3', 'G3', 'B3', 'E4']). */
  labels?: string[];
}

export interface GuitarProfile {
  id: string;
  name: string;
  tuningId: string;
  tuningName: string;
  /** 6 MIDI note numbers ordered String 6 (low) to String 1 (high). */
  strings: number[];
  defaultCapoMode: 'compensate' | 'pitch-shift' | 'none' | string;
}

export interface SyncPoint {
  barIndex: number;
  beatOffset: number;
  timeMs: number;
}

export type NoteTechnique = 'h' | 'p' | 's' | 'b' | 'nh' | 'pm' | 'lr' | 't' | 'x';

export interface Note {
  /** 1-indexed guitar string (1 = highest/thinnest, 6 = lowest/thickest). */
  string: number;
  /** Fret number relative to capo (0 = open string at capo, -1 = muted/unplayed). */
  fret: number;
  finger?: number;
  technique?: NoteTechnique;
  tie?: boolean;
  hammerOn?: boolean;
  pullOff?: boolean;
  slide?: boolean;
  dead?: boolean;
}

export interface Beat {
  /** alphaTex duration denominator: 1 (whole), 2 (half), 4 (quarter), 8 (eighth), 16 (sixteenth). */
  duration: number;
  dotted?: boolean;
  /** One of three notes in the time of two, so it lasts two thirds as long. */
  triplet?: boolean;
  /** Written (capo-relative) chord symbol (e.g. 'G', 'F#m', 'Bm7', 'A/E'). */
  chord?: string;
  lyric?: string;
  /** The words sung here the second time through, the third, and so on. */
  verses?: string[];
  /** The times through (0 is `lyric`) in which a line of the words begins here. */
  lineStarts?: number[];
  strum?: 'D' | 'U' | 'x' | '' | string;
  notes: Note[];
}

export interface MeasureLyric {
  beatOffset: number;
  text: string;
}

export interface Measure {
  index: number;
  /** Why a transcribed bar needs comparing with the printed page. */
  check?: 'guessed' | 'missing' | 'notes' | 'count';
  /** The printed line it was transcribed from, counted from 1. */
  line?: number;
  chord?: string;
  strumPattern?: string;
  lyrics?: MeasureLyric[];
  beats: Beat[];
}

export interface Section {
  id: string;
  name: string;
  measures: Measure[];
}

export interface VoicingBarre {
  fret: number;
  fromString: number;
  toString: number;
}

export interface Voicing {
  id?: string;
  name: string;
  chord: string;
  /** 6 fret numbers ordered String 6 (low) to String 1 (high). -1 = muted, 0 = open. */
  frets: number[];
  /** Optional 6 finger numbers ordered String 6 to String 1 (0 = open/none, 1-4 = index-pinky). */
  fingers?: number[];
  baseFret: number;
  barre?: VoicingBarre | number;
  tuningId?: string;
  source?: 'builtin' | 'solver' | 'custom';
}

export interface SourceDocument {
  kind: 'pdf' | 'musicxml' | 'gp' | 'json';
  filename: string;
  url: string;
  startPage?: number;
  endPage?: number;
  pageCount?: number;
  bookId?: string;
}

export interface TranscriptionUsage {
  model: string;
  pagesProcessed: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  transcribedAt: string;
}

export interface SongRights {
  license: string;
  sourceUrl?: string;
  credit?: string;
}

export interface SongAST {
  id: string;
  title: string;
  artist: string;
  arranger?: string;
  source?: string;
  sourceDocument?: SourceDocument;
  transcriptionUsage?: TranscriptionUsage;
  tempo: number;
  timeSignature: TimeSignature;
  keySignature: string;
  tuning: GuitarTuning;
  capo: number;
  youtubeVideoId?: string;
  localAudioFile?: string;
  syncPoints: SyncPoint[];
  voicingOverrides: Record<string, Voicing>;
  sections: Section[];
  rights?: SongRights;
  createdAt?: string;
  updatedAt?: string;
}

export interface SongSummary {
  id: string;
  title: string;
  artist: string;
  arranger?: string;
  tempo: number;
  keySignature: string;
  tuningName: string;
  capo: number;
  bars?: number;
  publicDomain?: boolean;
  hasWords?: boolean;
  updatedAt: string;
}

export interface SemanticAnchor {
  sectionId: string;
  barIndex: number;
  beatOffset: number;
  stringIndex?: number;
  lyricTokenIndex?: number;
}

export interface DrillConfig {
  startBar?: number;
  endBar?: number;
  tempoPercent?: number;
  loop?: boolean;
}

export interface Annotation {
  id: string;
  songId: string;
  layer: 'author' | 'personal' | 'comment';
  anchor: SemanticAnchor;
  body: string;
  drillConfig?: DrillConfig;
  createdAt: string;
}

export interface MeasurePatch {
  id: string;
  songId: string;
  barStart: number;
  barEnd: number;
  author: string;
  summary: string;
  beforeJson: string;
  afterJson: string;
  status: 'pending' | 'applied' | 'declined';
  createdAt: string;
}

export type PracticeStage = 1 | 2 | 3 | 4 | 'original';
export type ChordDisplayMode = 'capo' | 'concert';
export type ReplaceScope = 'beat' | 'section' | 'song';

export interface CapoRecommendation {
  capo: number;
  score: number;
  openChordCount: number;
  totalUniqueChords: number;
  transposedChords: string[];
  reason: string;
}

export interface CapoCompensationAdvice {
  deltaSemitones: number;
  compensatedCapo: number | null;
  audioPitchShiftSemitones: number;
  needsCompensation: boolean;
  isUniformShift: boolean;
  perStringDeltas: number[];
  retuneInstructions: string[];
  summary: string;
}
