// Music lighting: turns the sound the PC is playing into live key colours. Nothing is saved on the keyboard.
import { KEYS } from './keyboard.js';

export const BANDS = 16; // one per column of keys
const LOW = 50;
const HIGH = 12000;
const RANGE = 35; // dB from dark to full
const SILENCE = 1e-4;

// The loudest frequency in each of 16 bands, for a power-of-two number of samples from -1 to 1.
export function spectrum(samples, rate) {
  const n = samples.length;
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++) {
    re[j] = samples[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    for (let k = 0; k < half; k++) {
      const cos = Math.cos((2 * Math.PI * k) / size);
      const sin = -Math.sin((2 * Math.PI * k) / size);
      for (let a = k; a < n; a += size) {
        const b = a + half;
        const r = re[b] * cos - im[b] * sin;
        const i = re[b] * sin + im[b] * cos;
        re[b] = re[a] - r; im[b] = im[a] - i;
        re[a] += r; im[a] += i;
      }
    }
  }
  const edge = band => Math.max(1, Math.round((LOW * (HIGH / LOW) ** (band / BANDS) * n) / rate));
  return Array.from({ length: BANDS }, (_, band) => {
    let peak = 0;
    const from = edge(band);
    for (let i = from; i < Math.min(n / 2, Math.max(from + 1, edge(band + 1))); i++) peak = Math.max(peak, Math.hypot(re[i], im[i]));
    return (peak * 4) / n; // a full-volume tone gives about 1
  });
}

// Turns band peaks into levels from 0 to 1 that follow the overall volume, rise at once and fall gently.
export function createLevels() {
  let loudest = 0;
  let levels = Array(BANDS).fill(0);
  return peaks => {
    loudest = Math.max(loudest * 0.995, ...peaks);
    levels = peaks.map((p, i) => {
      const now = loudest < SILENCE || p === 0 ? 0 : 1 + (20 * Math.log10(p / loudest)) / RANGE;
      return Math.max(0, Math.min(1, now), levels[i] - 0.08);
    });
    return levels;
  };
}

const rainbow = column => {
  const part = offset => {
    const k = (offset + (column / BANDS) * 10) % 12;
    return 255 * (0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [part(0), part(8), part(4)];
};

// One live frame: red, green, blue for each of 126 key positions.
export function musicFrame(levels, { style, colour }) {
  const frame = new Uint8Array(126 * 3);
  const bass = Math.max(...levels.slice(0, 4));
  for (const { slot, x, y, w } of KEYS) {
    const column = Math.min(BANDS - 1, Math.floor(x + w / 2));
    const light = style === 'pulse' ? bass ** 2 : Math.max(0, Math.min(1, levels[column] * 5 - (4 - y)));
    frame.set((colour ?? rainbow(column)).map(c => Math.round(c * light)), slot * 3);
  }
  return frame;
}

const SAMPLES = 2048;

// The exe records what Windows is playing.
async function desktopSound({ invoke }) {
  await invoke('audio_start');
  return {
    rate: 48000,
    read: async () => Float32Array.from(await invoke('audio_samples')),
    stop: () => invoke('audio_stop'),
    onend() {},
  };
}

// A browser needs the person to share a screen or tab with its sound.
async function browserSound() {
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 1 }, systemAudio: 'include',
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch {
    throw new RangeError('Music lighting did not start because nothing was shared');
  }
  const stop = () => stream.getTracks().forEach(t => t.stop());
  const [track] = stream.getAudioTracks();
  if (!track) {
    stop();
    throw new RangeError('That share has no sound. Try again and switch on "Also share audio" in the window Chrome shows');
  }
  const context = new AudioContext();
  const analyser = new AnalyserNode(context, { fftSize: SAMPLES });
  context.createMediaStreamSource(new MediaStream([track])).connect(analyser);
  const samples = new Float32Array(SAMPLES);
  const source = {
    rate: context.sampleRate,
    read: async () => { analyser.getFloatTimeDomainData(samples); return samples; },
    stop: async () => { stop(); await context.close(); },
    onend() {},
  };
  track.onended = () => source.onend();
  return source;
}
export const openSound = () => (window.__TAURI__?.core ? desktopSound(window.__TAURI__.core) : browserSound());

// A worker keeps the beat, because timers on the page itself slow down while its window is hidden.
function pageTicker(onTick) {
  const worker = new Worker(new URL('./ticker.js', import.meta.url));
  worker.onmessage = onTick;
  return () => worker.terminate();
}

// Sends frames until stopped. `options()` is read for every frame, so changes show at once.
export function startMusic({ womier, sound, options, onEnd, ticker = pageTicker }) {
  const level = createLevels();
  let sending = false;
  let running = true;
  async function stop(error) {
    if (!running) return;
    running = false;
    stopTicker();
    await Promise.allSettled([sound.stop(), womier.stopLive()]);
    onEnd(error);
  }
  const stopTicker = ticker(async () => {
    if (sending || !running) return; // a slow keyboard drops frames instead of falling behind
    sending = true;
    try {
      const frame = musicFrame(level(spectrum(await sound.read(), sound.rate)), options());
      if (running) await womier.live(frame);
    } catch (error) {
      await stop(error);
    }
    sending = false;
  });
  sound.onend = () => stop();
  return () => stop();
}
