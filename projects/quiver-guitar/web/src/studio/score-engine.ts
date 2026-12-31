import * as alphaTab from '@coderline/alphatab';
import { barHeard } from '@/lib/fix-bars.ts';

export type ScoreProfile = 'score' | 'tab';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BeatRef {
  bar: number;
  beat: number;
}

export interface EngineEvents {
  onReady: () => void;
  onPlaying: (playing: boolean) => void;
  onBeat: (at: BeatRef) => void;
  /** The loop came round, or the song reached its end while repeating. */
  onPass: () => void;
  onLayout: () => void;
}

export interface RenderOptions {
  tex: string;
  profile: ScoreProfile;
  barsPerRow: number;
  hideNumbers: boolean;
}

const color = (hex: string) => alphaTab.model.Color.fromJson(hex)!;
const NAVY = '#14243E';
const FONT = 'Archivo Variable';
const font = (size: number, weight = alphaTab.model.FontWeight.Regular) =>
  new alphaTab.model.Font(FONT, size, alphaTab.model.FontStyle.Plain, weight);

const TICKS_PER_QUARTER = 960;
const MAX_GUESS_MS = 400;

const HIDDEN_ELEMENTS = [
  alphaTab.NotationElement.ScoreTitle,
  alphaTab.NotationElement.ScoreSubTitle,
  alphaTab.NotationElement.ScoreArtist,
  alphaTab.NotationElement.ScoreAlbum,
  alphaTab.NotationElement.ScoreWords,
  alphaTab.NotationElement.ScoreMusic,
  alphaTab.NotationElement.ScoreWordsAndMusic,
  alphaTab.NotationElement.ScoreCopyright,
  alphaTab.NotationElement.GuitarTuning,
  alphaTab.NotationElement.TrackNames,
  alphaTab.NotationElement.ChordDiagrams,
  alphaTab.NotationElement.EffectCapo,
  alphaTab.NotationElement.EffectTempo,
  alphaTab.NotationElement.EffectDynamics,
];

let environmentReady = false;
function prepareEnvironment(): void {
  if (environmentReady) return;
  environmentReady = true;
  // The classic bundle keeps the worker and worklet out of Vite's module graph.
  alphaTab.Environment.initializeMain(
    () => new Worker('/alphatab/alphaTab.min.js'),
    (context) => context.audioWorklet.addModule('/alphatab/alphaTab.min.js'),
  );
}

function buildSettings(): alphaTab.Settings {
  const settings = new alphaTab.Settings();
  settings.core.fontDirectory = '/alphatab/font/';
  settings.core.scriptFile = '/alphatab/alphaTab.min.js';
  settings.core.engine = 'svg';
  settings.core.includeNoteBounds = true;
  settings.core.enableLazyLoading = false;
  settings.display.layoutMode = alphaTab.LayoutMode.Page;
  settings.display.padding = [0, 0];
  settings.display.firstSystemPaddingTop = 0;
  const res = settings.display.resources;
  res.mainGlyphColor = color(NAVY);
  res.secondaryGlyphColor = color(NAVY);
  res.staffLineColor = color('#7C8AA0');
  res.barSeparatorColor = color(NAVY);
  res.barNumberColor = color(NAVY);
  res.scoreInfoColor = color(NAVY);
  res.tablatureFont = font(15, alphaTab.model.FontWeight.Bold);
  res.effectFont = font(15);
  res.elementFonts.set(alphaTab.NotationElement.EffectChordNames, font(21, alphaTab.model.FontWeight.Bold));
  res.elementFonts.set(alphaTab.NotationElement.EffectLyrics, font(15));
  res.elementFonts.set(alphaTab.NotationElement.EffectText, font(15));
  res.elementFonts.set(alphaTab.NotationElement.EffectMarker, font(15, alphaTab.model.FontWeight.Bold));
  for (const element of HIDDEN_ELEMENTS) settings.notation.elements.set(element, false);
  settings.notation.rhythmMode = alphaTab.TabRhythmMode.Hidden;
  settings.player.enablePlayer = true;
  settings.player.playerMode = alphaTab.PlayerMode.EnabledAutomatic;
  settings.player.soundFont = '/alphatab/soundfont/sonivox.sf2';
  // The app draws the playhead and scrolls by whole lines itself.
  settings.player.enableCursor = false;
  settings.player.enableUserInteraction = false;
  settings.player.scrollMode = alphaTab.ScrollMode.Off;
  return settings;
}

const toBox = (b: alphaTab.rendering.Bounds): Box => ({ x: b.x, y: b.y, w: b.w, h: b.h });

export class ScoreEngine {
  private readonly api: alphaTab.AlphaTabApi;
  private range: { from: number; to: number } | null = null;
  private repeating = false;
  private at: BeatRef = { bar: 0, beat: 0 };
  private lastTick = 0;
  private heard = { tick: 0, time: 0 };
  private hideNumbers = false;
  private playedFrom = 0;
  private silenced = false;

  constructor(host: HTMLElement, private readonly events: EngineEvents) {
    prepareEnvironment();
    this.api = new alphaTab.AlphaTabApi(host, buildSettings());
    this.api.playerReady.on(() => {
      this.applyMute();
      this.applyRange();
      this.restorePosition();
      events.onReady();
    });
    this.api.midiLoaded.on(() => {
      this.applyMute();
      this.applyRange();
      this.restorePosition();
    });
    this.api.playerStateChanged.on((e) => events.onPlaying(e.state === alphaTab.synth.PlayerState.Playing));
    this.api.playedBeatChanged.on((beat) => this.moveTo({ bar: beat.voice.bar.index, beat: beat.index }));
    this.api.playerPositionChanged.on((e) => {
      if (!e.isSeek && this.api.isLooping && e.currentTick + 240 < this.lastTick) events.onPass();
      this.lastTick = e.currentTick;
      this.heard = { tick: e.currentTick, time: performance.now() };
    });
    this.api.scoreLoaded.on((score) => this.colorNumbers(score));
    this.api.postRenderFinished.on(() => events.onLayout());
  }

  render({ tex, profile, barsPerRow, hideNumbers }: RenderOptions): void {
    const display = this.api.settings.display;
    display.staveProfile = profile === 'tab' ? alphaTab.StaveProfile.Tab : alphaTab.StaveProfile.ScoreTab;
    // Tab has no brace, so its bar numbers hang off the left edge.
    display.padding = [profile === 'tab' ? 14 : 0, 0];
    display.barsPerRow = barsPerRow;
    this.hideNumbers = hideNumbers;
    this.api.updateSettings();
    this.api.tex(tex);
  }

  play(): void {
    this.playedFrom = this.lastTick;
    this.api.play();
  }

  pause(): void {
    this.api.pause();
  }

  destroy(): void {
    this.api.destroy();
  }

  setSpeed(ratio: number): void {
    this.api.playbackSpeed = ratio;
  }

  setMetronome(on: boolean): void {
    this.api.metronomeVolume = on ? 0.8 : 0;
  }

  /** Silences the notes. The metronome still sounds. */
  setGuitar(on: boolean): void {
    this.silenced = !on;
    this.applyMute();
  }

  setCountIn(on: boolean): void {
    this.api.countInVolume = on ? 1 : 0;
  }

  /** Where the music was at a moment on the page's clock, between the position updates that arrive a few times a beat. */
  tickAt(time: number): number {
    const since = Math.max(-MAX_GUESS_MS, Math.min(MAX_GUESS_MS, time - this.heard.time));
    return this.heard.tick + since * this.ticksPerMs();
  }

  /** The bar someone pressing a button at this moment had just heard. */
  barHeardAt(time: number): number {
    return barHeard(this.beatStarts(), this.tickAt(time), this.ticksPerMs(), this.playedFrom);
  }

  beatStarts(): Array<BeatRef & { tick: number }> {
    const bars = this.api.score?.tracks[0]?.staves[0]?.bars ?? [];
    return bars.flatMap((bar) =>
      bar.voices[0].beats.map((beat) => ({ bar: bar.index, beat: beat.index, tick: beat.absolutePlaybackStart })),
    );
  }

  setVolume(volume: number): void {
    this.api.masterVolume = volume;
  }

  setLoop(range: { from: number; to: number } | null, repeatAll: boolean): void {
    this.range = range;
    this.repeating = repeatAll;
    this.applyRange();
  }

  seek(at: BeatRef): void {
    this.moveTo(at);
    this.restorePosition();
  }

  systemBox(bar: number): Box | null {
    const system = this.api.boundsLookup?.findMasterBarByIndex(bar)?.staffSystemBounds;
    return system ? toBox(system.realBounds) : null;
  }

  barBox(bar: number): (Box & { system: number }) | null {
    const bounds = this.api.boundsLookup?.findMasterBarByIndex(bar);
    if (!bounds) return null;
    return { ...toBox(bounds.visualBounds), system: bounds.staffSystemBounds?.index ?? 0 };
  }

  beatBox(at: BeatRef): Box | null {
    const beat = this.findBeat(at);
    const bounds = beat && this.api.boundsLookup?.findBeat(beat);
    if (!bounds) return null;
    const bar = bounds.barBounds.masterBarBounds.visualBounds;
    return { x: bounds.onNotesX, y: bar.y, w: bounds.visualBounds.w, h: bar.h };
  }

  /** Tab numbers for a beat. The tab is always the last staff in the line. */
  noteBoxes(at: BeatRef): Array<Box & { string: number }> {
    const beat = this.findBeat(at);
    const staves = beat ? this.api.boundsLookup?.findBeats(beat) : null;
    const tab = staves?.[staves.length - 1];
    // alphaTab counts strings from the lowest up.
    return (tab?.notes ?? []).map((n) => ({ ...toBox(n.noteHeadBounds), string: 7 - n.note.string }));
  }

  /** Every notehead and tab number sounding on a beat. */
  playedBoxes(at: BeatRef): Box[] {
    const beat = this.findBeat(at);
    const staves = beat ? this.api.boundsLookup?.findBeats(beat) : null;
    return (staves ?? []).flatMap((s) => (s.notes ?? []).map((n) => toBox(n.noteHeadBounds)));
  }

  hitTest(x: number, y: number): (BeatRef & { string?: number }) | null {
    const lookup = this.api.boundsLookup;
    const beat = lookup?.getBeatAtPos(x, y);
    if (!beat) return null;
    const at: BeatRef = { bar: beat.voice.bar.index, beat: beat.index };
    const near = this.noteBoxes(at).find((n) => Math.abs(y - (n.y + n.h / 2)) < 9);
    return { ...at, string: near?.string };
  }

  private ticksPerMs(): number {
    return ((this.api.score?.tempo ?? 120) * TICKS_PER_QUARTER * this.api.playbackSpeed) / 60000;
  }

  private moveTo(at: BeatRef): void {
    this.at = at;
    this.events.onBeat(at);
  }

  private findBeat(at: BeatRef): alphaTab.model.Beat | null {
    const bar = this.api.score?.tracks[0]?.staves[0]?.bars[at.bar];
    const beats = bar?.voices[0]?.beats;
    return beats?.[Math.min(at.beat, beats.length - 1)] ?? null;
  }

  private restorePosition(): void {
    const beat = this.findBeat(this.at);
    if (!beat) return;
    this.lastTick = beat.absolutePlaybackStart;
    this.playedFrom = this.lastTick;
    this.heard = { tick: this.lastTick, time: performance.now() };
    this.api.tickPosition = beat.absolutePlaybackStart;
  }

  private applyMute(): void {
    const tracks = this.api.score?.tracks;
    if (tracks) this.api.changeTrackMute(tracks, this.silenced);
  }

  private applyRange(): void {
    this.api.isLooping = this.repeating || this.range !== null;
    const bars = this.api.score?.masterBars;
    if (!this.range || !bars?.length) {
      this.api.playbackRange = null;
      return;
    }
    const first = bars[Math.min(this.range.from, bars.length - 1)];
    const last = bars[Math.min(this.range.to, bars.length - 1)];
    this.api.playbackRange = { startTick: first.start, endTick: last.start + last.calculateDuration() };
  }

  private colorNumbers(score: alphaTab.model.Score): void {
    if (!this.hideNumbers) return;
    const clear = new alphaTab.model.Color(0, 0, 0, 0);
    for (const bar of score.tracks[0].staves[0].bars) {
      for (const beat of bar.voices[0].beats) {
        for (const note of beat.notes) {
          note.style = new alphaTab.model.NoteStyle();
          note.style.colors.set(alphaTab.model.NoteSubElement.GuitarTabFretNumber, clear);
        }
      }
    }
  }
}
