const MIN_LOUDNESS = 0.012;

export function midiToHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

/** Finds a guitar note between 60 and 1100 Hz, or null when it is too quiet or has no clear pitch. */
export function detectPitch(buffer: Float32Array, sampleRate: number): number | null {
  const size = buffer.length;
  let rms = 0;
  for (let i = 0; i < size; i++) {
    const v = buffer[i];
    rms += v * v;
  }
  rms = Math.sqrt(rms / size);
  if (rms < MIN_LOUDNESS) {
    return null;
  }

  // Trim quiet edges to improve correlation clarity
  let r1 = 0;
  let r2 = size - 1;
  const threshold = 0.2;
  for (let i = 0; i < size / 2; i++) {
    if (Math.abs(buffer[i]) < threshold) {
      r1 = i;
      break;
    }
  }
  for (let i = 1; i < size / 2; i++) {
    if (Math.abs(buffer[size - i]) < threshold) {
      r2 = size - i;
      break;
    }
  }

  const trimmed = buffer.subarray(r1, r2);
  const len = trimmed.length;
  if (len < 64) return null;

  const minLag = Math.max(1, Math.floor(sampleRate / 1100));
  const maxLag = Math.min(len - 2, Math.floor(sampleRate / 60));
  if (maxLag <= minLag) return null;

  const corr = new Float32Array(maxLag + 1);
  for (let lag = 0; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i < len - lag; i++) {
      sum += trimmed[i] * trimmed[i + lag];
    }
    corr[lag] = sum;
  }

  // Find first dip after lag 0
  let dipIdx = minLag;
  while (dipIdx < maxLag - 1 && corr[dipIdx] > corr[dipIdx + 1]) {
    dipIdx++;
  }

  let bestLag = -1;
  let bestVal = -Infinity;
  for (let lag = dipIdx; lag <= maxLag; lag++) {
    if (corr[lag] > bestVal) {
      bestVal = corr[lag];
      bestLag = lag;
    }
  }

  if (bestLag <= 0 || corr[0] <= 0 || bestVal / corr[0] < 0.35) {
    return null;
  }

  // Parabolic interpolation around bestLag for sub-sample accuracy
  let refinedLag = bestLag;
  if (bestLag > 1 && bestLag < maxLag) {
    const y1 = corr[bestLag - 1];
    const y2 = corr[bestLag];
    const y3 = corr[bestLag + 1];
    const denom = 2 * y2 - y1 - y3;
    if (Math.abs(denom) > 1e-6) {
      refinedLag = bestLag + (y3 - y1) / (2 * denom);
    }
  }

  const freq = sampleRate / refinedLag;
  if (!Number.isFinite(freq) || freq < 55 || freq > 1150) {
    return null;
  }
  return freq;
}

/** Listens until the returned function is called. Rejects when the microphone is blocked. */
export async function listenForPitch(onPitch: (hz: number) => void): Promise<() => void> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser has no microphone access.');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 4096;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  let smooth: number | null = null;
  let frame = 0;
  const tick = () => {
    analyser.getFloatTimeDomainData(samples);
    const hz = detectPitch(samples, ctx.sampleRate);
    if (hz !== null) {
      smooth = smooth && Math.abs(hz - smooth) / smooth < 0.08 ? smooth * 0.65 + hz * 0.35 : hz;
      onPitch(smooth);
    }
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(frame);
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
  };
}
