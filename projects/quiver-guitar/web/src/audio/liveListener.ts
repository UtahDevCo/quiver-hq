export interface LiveAudioFrame {
  chroma: number[];
  rms: number;
  onset: boolean;
  timestampMs: number;
}

const MIDI_MIN = 36; // C2 (~65.4 Hz, below Drop C/B guitar range)
const MIDI_MAX = 88; // E6 (~1318.5 Hz, high guitar frets + harmonics)
const NOISE_FLOOR_DB = -85;
const RMS_GATE = 0.008;
const ONSET_RMS_THRESHOLD = 0.014;
const ONSET_RATIO = 1.4;
const ONSET_COOLDOWN_MS = 120;
const FRAME_INTERVAL_MS = 40; // ~25 Hz

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function l2Normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm <= 0) {
    return vec.map(() => 0);
  }
  return vec.map((v) => v / norm);
}

/**
 * Live Browser Microphone Listener for Guitar Practice.
 * Captures raw mic audio without echo cancellation/AGC, computes an 8192-point FFT,
 * and folds magnitude energy across guitar MIDI pitches 36..88 into a 12-bin L2-normalized chromagram at ~25 Hz.
 */
export class LiveGuitarListener {
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private stream: MediaStream | null = null;
  private timerId: number | null = null;
  private running = false;

  private freqDb: Float32Array<ArrayBuffer> | null = null;
  private timeBuf: Float32Array<ArrayBuffer> | null = null;
  private prevRms = 0;
  private lastOnsetMs = 0;

  async start(onFrame: (frame: LiveAudioFrame) => void): Promise<void> {
    this.stop();

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Browser microphone API (getUserMedia) is not available in this context.');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      this.audioCtx = new AudioCtx();
    }
    if (this.audioCtx.state === 'suspended') {
      // Some browsers never settle this promise. Frames start on their own once audio runs.
      void this.audioCtx.resume();
    }

    const analyser = this.audioCtx.createAnalyser();
    analyser.fftSize = 8192;
    analyser.smoothingTimeConstant = 0.45;

    const source = this.audioCtx.createMediaStreamSource(stream);
    source.connect(analyser);

    this.stream = stream;
    this.source = source;
    this.analyser = analyser;
    this.freqDb = new Float32Array(analyser.frequencyBinCount);
    this.timeBuf = new Float32Array(analyser.fftSize);
    this.prevRms = 0;
    this.lastOnsetMs = 0;
    this.running = true;

    const sampleRate = this.audioCtx.sampleRate;
    const fftSize = analyser.fftSize;
    const maxBin = analyser.frequencyBinCount - 1;

    this.timerId = window.setInterval(() => {
      if (!this.running || !this.analyser || !this.freqDb || !this.timeBuf) return;

      this.analyser.getFloatTimeDomainData(this.timeBuf);
      let sumSq = 0;
      for (let i = 0; i < this.timeBuf.length; i++) {
        const s = this.timeBuf[i];
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / this.timeBuf.length);

      const nowMs = performance.now();
      const onset =
        rms >= ONSET_RMS_THRESHOLD &&
        rms > Math.max(this.prevRms * ONSET_RATIO, this.prevRms + 0.006) &&
        nowMs - this.lastOnsetMs >= ONSET_COOLDOWN_MS;
      if (onset) {
        this.lastOnsetMs = nowMs;
      }
      this.prevRms = rms * 0.65 + this.prevRms * 0.35;

      const chroma = new Array<number>(12).fill(0);
      if (rms >= RMS_GATE) {
        this.analyser.getFloatFrequencyData(this.freqDb);

        for (let midi = MIDI_MIN; midi <= MIDI_MAX; midi++) {
          const freq = midiToFreq(midi);
          const centerBin = Math.round((freq * fftSize) / sampleRate);
          if (centerBin < 1 || centerBin > maxBin) continue;

          // Take peak linear magnitude across [centerBin-1, centerBin, centerBin+1]
          let peakMag = 0;
          const bStart = Math.max(1, centerBin - 1);
          const bEnd = Math.min(maxBin, centerBin + 1);
          for (let b = bStart; b <= bEnd; b++) {
            const db = this.freqDb[b];
            if (db > NOISE_FLOOR_DB) {
              const mag = Math.pow(10, db / 20);
              if (mag > peakMag) peakMag = mag;
            }
          }

          if (peakMag > 0) {
            chroma[midi % 12] += peakMag;
          }
        }
      }

      onFrame({
        chroma: l2Normalize(chroma),
        rms,
        onset,
        timestampMs: nowMs,
      });
    }, FRAME_INTERVAL_MS);
  }

  stop(): void {
    this.running = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.source) {
      try {
        this.source.disconnect();
      } catch {
        // ignore disconnect errors
      }
      this.source = null;
    }
    if (this.analyser) {
      try {
        this.analyser.disconnect();
      } catch {
        // ignore disconnect errors
      }
      this.analyser = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    this.freqDb = null;
    this.timeBuf = null;
  }

  isRunning(): boolean {
    return this.running;
  }

  dispose(): void {
    this.stop();
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {
        // ignore close errors
      });
      this.audioCtx = null;
    }
  }
}
