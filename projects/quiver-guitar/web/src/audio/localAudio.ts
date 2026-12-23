import SignalsmithStretch, { type SignalsmithStretchNode } from 'signalsmith-stretch';

export interface LocalAudioState {
  loaded: boolean;
  playing: boolean;
  currentTimeSec: number;
  durationSec: number;
  playbackRate: number;
  pitchSemitones: number;
  usingStretch: boolean;
}

/**
 * Local MP3/WAV playback engine with independent playback speed (0.25x to 2x)
 * and pitch shifting (up to an octave either way) powered by `signalsmith-stretch` AudioWorklet,
 * with a clean Web Audio `AudioBufferSourceNode` fallback.
 */
export class LocalAudioEngine {
  private ctx: AudioContext | null = null;
  private buffer: AudioBuffer | null = null;
  private stretchNode: SignalsmithStretchNode | null = null;
  private fallbackSource: AudioBufferSourceNode | null = null;

  private playing = false;
  private playbackRate = 1.0;
  private pitchSemitones = 0;
  private offsetSec = 0;
  private fallbackStartCtxTime = 0;
  private usingStretch = false;

  private onStateChange?: (state: LocalAudioState) => void;
  private pollTimer: number | null = null;

  constructor(onStateChange?: (state: LocalAudioState) => void) {
    this.onStateChange = onStateChange;
  }

  private gain: GainNode | null = null;
  private volume = 1;

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.gain) this.gain.gain.value = this.volume;
  }

  private output(ctx: AudioContext): GainNode {
    if (!this.gain || this.gain.context !== ctx) {
      this.gain = ctx.createGain();
      this.gain.gain.value = this.volume;
      this.gain.connect(ctx.destination);
    }
    return this.gain;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    return this.ctx;
  }

  getAudioBuffer(): AudioBuffer | null {
    return this.buffer;
  }

  getState(): LocalAudioState {
    return {
      loaded: this.buffer !== null,
      playing: this.playing,
      currentTimeSec: this.getCurrentTimeSec(),
      durationSec: this.buffer?.duration ?? 0,
      playbackRate: this.playbackRate,
      pitchSemitones: this.pitchSemitones,
      usingStretch: this.usingStretch,
    };
  }

  private emit(): void {
    this.onStateChange?.(this.getState());
  }

  getCurrentTimeSec(): number {
    if (!this.buffer) return 0;
    if (this.usingStretch && this.stretchNode) {
      const t = this.stretchNode.inputTime;
      if (Number.isFinite(t) && t >= 0) {
        return Math.min(this.buffer.duration, t);
      }
    }
    if (this.playing && this.ctx) {
      const elapsed = (this.ctx.currentTime - this.fallbackStartCtxTime) * this.playbackRate;
      return Math.min(this.buffer.duration, this.offsetSec + elapsed);
    }
    return Math.min(this.buffer.duration, this.offsetSec);
  }

  async loadArrayBuffer(arrayBuffer: ArrayBuffer): Promise<AudioBuffer> {
    this.stop();
    const ctx = this.ensureContext();
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    this.buffer = decoded;
    this.offsetSec = 0;

    // Attempt to initialize SignalsmithStretch AudioWorklet
    try {
      if (this.stretchNode) {
        try {
          this.stretchNode.disconnect();
        } catch {
          // ignore
        }
        this.stretchNode = null;
      }
      const channels = Math.min(2, decoded.numberOfChannels);
      const node = await SignalsmithStretch(ctx, {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [channels],
      });
      const channelData: Float32Array[] = [];
      for (let c = 0; c < channels; c++) {
        channelData.push(decoded.getChannelData(c));
      }
      await node.addBuffers(channelData);
      node.connect(this.output(ctx));
      node.setUpdateInterval(0.05);
      this.stretchNode = node;
      this.usingStretch = true;
    } catch {
      this.stretchNode = null;
      this.usingStretch = false;
    }

    this.emit();
    return decoded;
  }

  async play(): Promise<void> {
    if (!this.buffer) return;
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    if (this.offsetSec >= this.buffer.duration - 0.05) {
      this.offsetSec = 0;
    }

    if (this.usingStretch && this.stretchNode) {
      this.stretchNode.schedule({
        active: true,
        input: this.offsetSec,
        rate: this.playbackRate,
        semitones: this.pitchSemitones,
      });
    } else {
      this.stopFallbackSource();
      const src = ctx.createBufferSource();
      src.buffer = this.buffer;
      // Fallback: combine speed and pitch approximation when worklet is unavailable
      src.playbackRate.value = this.playbackRate;
      if ('detune' in src) {
        src.detune.value = this.pitchSemitones * 100;
      }
      src.connect(this.output(ctx));
      src.onended = () => {
        if (this.fallbackSource === src) {
          this.playing = false;
          this.offsetSec = 0;
          this.stopPoll();
          this.emit();
        }
      };
      this.fallbackStartCtxTime = ctx.currentTime;
      src.start(0, this.offsetSec);
      this.fallbackSource = src;
    }

    this.playing = true;
    this.startPoll();
    this.emit();
  }

  pause(): void {
    if (!this.playing) return;
    this.offsetSec = this.getCurrentTimeSec();
    if (this.usingStretch && this.stretchNode) {
      this.stretchNode.schedule({ active: false });
    } else {
      this.stopFallbackSource();
    }
    this.playing = false;
    this.stopPoll();
    this.emit();
  }

  stop(): void {
    if (this.usingStretch && this.stretchNode) {
      this.stretchNode.schedule({ active: false, input: 0 });
    }
    this.stopFallbackSource();
    this.playing = false;
    this.offsetSec = 0;
    this.stopPoll();
    this.emit();
  }

  seek(sec: number): void {
    if (!this.buffer) return;
    const clamped = Math.max(0, Math.min(this.buffer.duration, sec));
    this.offsetSec = clamped;
    if (this.playing) {
      if (this.usingStretch && this.stretchNode) {
        this.stretchNode.schedule({
          active: true,
          input: clamped,
          rate: this.playbackRate,
          semitones: this.pitchSemitones,
        });
      } else {
        void this.play();
      }
    }
    this.emit();
  }

  setPlaybackRate(rate: number): void {
    const clamped = Math.max(0.25, Math.min(2, rate));
    if (this.playing && !this.usingStretch) {
      this.offsetSec = this.getCurrentTimeSec();
    }
    this.playbackRate = clamped;
    if (this.usingStretch && this.stretchNode && this.playing) {
      this.stretchNode.schedule({
        rate: this.playbackRate,
        semitones: this.pitchSemitones,
      });
    } else if (this.fallbackSource && this.ctx) {
      this.fallbackStartCtxTime = this.ctx.currentTime;
      this.fallbackSource.playbackRate.value = this.playbackRate;
    }
    this.emit();
  }

  setPitchSemitones(semitones: number): void {
    const clamped = Math.max(-12, Math.min(12, Math.round(semitones)));
    this.pitchSemitones = clamped;
    if (this.usingStretch && this.stretchNode && this.playing) {
      this.stretchNode.schedule({
        rate: this.playbackRate,
        semitones: this.pitchSemitones,
      });
    } else if (this.fallbackSource && 'detune' in this.fallbackSource) {
      this.fallbackSource.detune.value = this.pitchSemitones * 100;
    }
    this.emit();
  }

  private stopFallbackSource(): void {
    if (this.fallbackSource) {
      this.fallbackSource.onended = null;
      try {
        this.fallbackSource.stop();
      } catch {
        // ignore
      }
      try {
        this.fallbackSource.disconnect();
      } catch {
        // ignore
      }
      this.fallbackSource = null;
    }
  }

  private startPoll(): void {
    this.stopPoll();
    this.pollTimer = window.setInterval(() => {
      if (this.buffer && this.getCurrentTimeSec() >= this.buffer.duration - 0.05) {
        this.stop();
        return;
      }
      this.emit();
    }, 60);
  }

  private stopPoll(): void {
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  dispose(): void {
    this.stop();
    if (this.stretchNode) {
      try {
        this.stretchNode.disconnect();
      } catch {
        // ignore
      }
      this.stretchNode = null;
    }
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}

/**
 * Compute 12-bin L2-normalized chromagram frames from an AudioBuffer using the Goertzel
 * algorithm across guitar-relevant octaves (MIDI 36 C2 to MIDI 83 B5).
 * Output feeds directly into `alignChromaDTW(frames, frameDurationMs, song)`.
 */
export function extractChromaFromAudioBuffer(
  audioBuffer: AudioBuffer,
  frameDurationMs = 200,
): number[][] {
  const sampleRate = audioBuffer.sampleRate;
  const numChannels = audioBuffer.numberOfChannels;
  const length = audioBuffer.length;

  // Mix down to mono
  const mono = new Float32Array(length);
  for (let c = 0; c < numChannels; c++) {
    const ch = audioBuffer.getChannelData(c);
    for (let i = 0; i < length; i++) {
      mono[i] += ch[i] / numChannels;
    }
  }

  // Downsample by factor to speed up Goertzel while preserving frequencies up to ~2kHz
  const targetRate = 4410;
  const stride = Math.max(1, Math.floor(sampleRate / targetRate));
  const effRate = sampleRate / stride;
  const frameSamples = Math.max(64, Math.round((frameDurationMs / 1000) * effRate));

  // Precompute Goertzel coefficients for MIDI 36 (C2) .. 83 (B5)
  const midiStart = 36;
  const midiEnd = 83;
  const coeffs: Array<{ pc: number; coeff: number }> = [];
  for (let midi = midiStart; midi <= midiEnd; midi++) {
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    if (freq >= effRate * 0.48) continue;
    const omega = (2 * Math.PI * freq) / effRate;
    coeffs.push({ pc: midi % 12, coeff: 2 * Math.cos(omega) });
  }

  const downLen = Math.floor(length / stride);
  const numFrames = Math.max(1, Math.floor(downLen / frameSamples));
  const frames: number[][] = [];

  // Hann window
  const hann = new Float32Array(frameSamples);
  for (let i = 0; i < frameSamples; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (frameSamples - 1)));
  }

  const frameBuf = new Float32Array(frameSamples);

  for (let f = 0; f < numFrames; f++) {
    const startIdx = f * frameSamples * stride;
    for (let i = 0; i < frameSamples; i++) {
      const idx = startIdx + i * stride;
      frameBuf[i] = idx < length ? mono[idx] * hann[i] : 0;
    }

    const chroma = new Array<number>(12).fill(0);
    for (let k = 0; k < coeffs.length; k++) {
      const { pc, coeff } = coeffs[k];
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      for (let i = 0; i < frameSamples; i++) {
        s0 = frameBuf[i] + coeff * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
      if (power > 0) {
        chroma[pc] += Math.sqrt(power);
      }
    }

    // L2 normalize
    let normSq = 0;
    for (let i = 0; i < 12; i++) normSq += chroma[i] * chroma[i];
    const norm = Math.sqrt(normSq);
    if (norm > 0) {
      for (let i = 0; i < 12; i++) chroma[i] /= norm;
    }
    frames.push(chroma);
  }

  return frames;
}
