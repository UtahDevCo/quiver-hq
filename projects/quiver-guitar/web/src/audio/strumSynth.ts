import type { Voicing } from '@music-core';

let sharedAudioCtx: AudioContext | null = null;

export function getSharedAudioContext(): AudioContext {
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume();
  }
  return sharedAudioCtx;
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Synthesize a single plucked acoustic guitar string using a filtered saw/triangle blend
 * plus a short woody pluck transient.
 */
function pluckString(ctx: AudioContext, freq: number, startTime: number, velocity = 0.24): void {
  const duration = 2.1;

  // Fundamental + warm harmonic body
  const osc1 = ctx.createOscillator();
  const osc2 = ctx.createOscillator();
  osc1.type = 'triangle';
  osc2.type = 'sawtooth';
  osc1.frequency.setValueAtTime(freq, startTime);
  osc2.frequency.setValueAtTime(freq, startTime);
  osc2.detune.setValueAtTime(2.5, startTime);

  const osc1Gain = ctx.createGain();
  const osc2Gain = ctx.createGain();
  osc1Gain.gain.setValueAtTime(0.7, startTime);
  osc2Gain.gain.setValueAtTime(0.3, startTime);

  // Lowpass filter that decays from bright pick attack to warm nylon/bronze sustain
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(5200, freq * 10), startTime);
  filter.frequency.exponentialRampToValueAtTime(Math.max(420, freq * 2.2), startTime + 0.35);
  filter.frequency.exponentialRampToValueAtTime(Math.max(260, freq * 1.4), startTime + duration);
  filter.Q.setValueAtTime(1.2, startTime);

  // Amplitude envelope
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, startTime);
  env.gain.linearRampToValueAtTime(velocity, startTime + 0.006);
  env.gain.exponentialRampToValueAtTime(velocity * 0.45, startTime + 0.18);
  env.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);

  // Subtle pick noise transient
  const noiseLen = Math.floor(ctx.sampleRate * 0.015);
  const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
  const data = noiseBuf.getChannelData(0);
  for (let i = 0; i < noiseLen; i++) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / noiseLen);
  }
  const noiseSrc = ctx.createBufferSource();
  noiseSrc.buffer = noiseBuf;
  const noiseFilter = ctx.createBiquadFilter();
  noiseFilter.type = 'bandpass';
  noiseFilter.frequency.setValueAtTime(2200, startTime);
  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(velocity * 0.25, startTime);
  noiseGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.015);

  osc1.connect(osc1Gain);
  osc2.connect(osc2Gain);
  osc1Gain.connect(filter);
  osc2Gain.connect(filter);
  filter.connect(env);
  env.connect(ctx.destination);

  noiseSrc.connect(noiseFilter);
  noiseFilter.connect(noiseGain);
  noiseGain.connect(ctx.destination);

  osc1.start(startTime);
  osc2.start(startTime);
  noiseSrc.start(startTime);

  osc1.stop(startTime + duration + 0.05);
  osc2.stop(startTime + duration + 0.05);
}

/**
 * Arpeggiated acoustic guitar strum preview (~26ms between sounded strings).
 * `voicing.frets` and `tuningStrings` are ordered String 6 (low) to String 1 (high).
 */
export function previewVoicingStrum(
  voicing: Voicing,
  tuningStrings: number[],
  capo = 0,
): void {
  try {
    const ctx = getSharedAudioContext();
    const now = ctx.currentTime + 0.02;
    let strumIdx = 0;
    const soundedCount = voicing.frets.filter((f) => f >= 0).length || 1;
    const baseVel = Math.min(0.24, 0.72 / soundedCount);

    for (let i = 0; i < 6; i++) {
      const fret = voicing.frets[i];
      if (fret === undefined || fret < 0) continue;
      const openMidi = tuningStrings[i];
      if (openMidi === undefined) continue;
      const midi = openMidi + capo + fret;
      const freq = midiToFreq(midi);
      pluckString(ctx, freq, now + strumIdx * 0.026, baseVel * (i === 0 ? 1.08 : 1));
      strumIdx++;
    }
  } catch {
    // Ignore audio errors in restricted/headless environments
  }
}

/**
 * Pluck a single reference frequency (Hz) with the acoustic guitar synth.
 * Used by the built-in browser tuner for ear tuning.
 */
export function pluckNoteFreq(freq: number, velocity = 0.28): void {
  try {
    if (!Number.isFinite(freq) || freq <= 20) return;
    const ctx = getSharedAudioContext();
    pluckString(ctx, freq, ctx.currentTime + 0.015, velocity);
  } catch {
    // Ignore audio errors in headless/restricted environments
  }
}
