// Live lighting: key colours sent many times a second over the cable. Nothing is saved on the keyboard, so it does not wear.
import { KEYS } from './keyboard.js';
import { LIVE_SIZE, keyColour } from './protocol.js';
import { startTicker } from '../ticker.js';

const COLUMNS = 16;
const ROWS = 5;
const columnOf = ({ x, w }) => Math.min(COLUMNS - 1, Math.floor(x + w / 2));

export function paintFrame(colourOf) {
  const frame = new Uint8Array(LIVE_SIZE);
  for (const key of KEYS) frame.set(colourOf(key).map(c => Math.max(0, Math.min(255, Math.round(c)))), key.slot * 3);
  return frame;
}

const mix = (a, b, part) => a.map((c, i) => c + (b[i] - c) * part);
const FLAME = [[0, 0, 0], [160, 10, 0], [255, 70, 0], [255, 190, 40]];
const flame = heat => {
  const p = Math.max(0, Math.min(0.999, heat)) * (FLAME.length - 1);
  return mix(FLAME[Math.floor(p)], FLAME[Math.floor(p) + 1], p % 1);
};

// Each effect is made fresh when it starts and gives one frame per call, about 25 a second.
const EFFECTS = {
  fire(random) {
    const heat = Array(COLUMNS * (ROWS + 1)).fill(0); // one extra row below the keys feeds the fire
    return () => {
      for (let x = 0; x < COLUMNS; x++) {
        const feed = ROWS * COLUMNS + x;
        heat[feed] += (0.55 + 0.45 * random() - heat[feed]) * 0.4;
        for (let y = 0; y < ROWS; y++) {
          const below = heat[(y + 1) * COLUMNS + Math.max(0, Math.min(COLUMNS - 1, x + Math.floor(random() * 3) - 1))];
          heat[y * COLUMNS + x] += (below * (0.72 + 0.26 * random()) - heat[y * COLUMNS + x]) * 0.35;
        }
      }
      return paintFrame(key => flame(heat[key.y * COLUMNS + columnOf(key)]));
    };
  },
  rain(random) {
    const water = Array(COLUMNS * ROWS).fill(0);
    let drops = [];
    return () => {
      if (random() < 0.22) drops.push({ x: Math.floor(random() * COLUMNS), y: 0, speed: 0.15 + 0.15 * random() });
      for (let i = 0; i < water.length; i++) water[i] *= 0.86;
      for (const drop of drops) {
        water[Math.floor(drop.y) * COLUMNS + drop.x] = 1;
        drop.y += drop.speed;
      }
      drops = drops.filter(d => d.y < ROWS);
      return paintFrame(key => mix([0, 2, 14], [60, 170, 255], water[key.y * COLUMNS + columnOf(key)]));
    };
  },
  waves() {
    let t = 0;
    return () => {
      t += 0.04;
      return paintFrame(({ x, y, w }) => {
        const height = (Math.sin((x + w / 2) * 0.55 + t * 2 + y * 0.5) + Math.sin((x + w / 2) * 0.23 - t * 1.3 + y * 0.8)) / 4 + 0.5;
        return mix([0, 10, 90], [0, 255, 190], height ** 2);
      });
    };
  },
};

// Glides towards the newest screen colours, which arrive about ten times a second.
export function createScreenFrame() {
  let now = Array(COLUMNS * ROWS * 3).fill(0);
  return colours => {
    now = now.map((c, i) => c + (colours[i] - c) * 0.3);
    return paintFrame(key => {
      const at = (key.y * COLUMNS + columnOf(key)) * 3;
      return now.slice(at, at + 3);
    });
  };
}

const slotsOf = labels => [...labels].map(label => KEYS.find(k => k.label === label).slot);
const NUMBERS = slotsOf('1234567890');
const TOP = slotsOf('QWERTYUIOP');
const HOME = slotsOf('ASDFGHJKL');
const [M] = slotsOf('M');
const CAPS = KEYS.find(k => k.label === 'Caps').slot;
const COOL = 35; // °C, the temperature bar starts here
const HOT = 90;
const load = part => (part < 0.5 ? mix([0, 220, 60], [255, 190, 0], part * 2) : mix([255, 190, 0], [255, 0, 0], part * 2 - 1));

export const STATUS = ['caps', 'mic', 'volume', 'cpu', 'gpu'];

// Draws the chosen values over a frame. A value Windows does not give is left out.
export function drawStatus(frame, status, shown) {
  const set = (slot, rgb) => frame.set(rgb.map(Math.round), slot * 3);
  const bar = (slots, part, colour) => slots.forEach((slot, i) => set(slot, colour(i / (slots.length - 1)).map(c => c * Math.max(0, Math.min(1, part * slots.length - i)))));
  if (shown.includes('caps') && status.caps) set(CAPS, [255, 255, 255]);
  if (shown.includes('mic') && status.mic_muted) set(M, [255, 0, 0]);
  if (shown.includes('volume') && status.volume != null) bar(NUMBERS, status.volume, () => (status.muted ? [255, 0, 0] : [0, 180, 255]));
  if (shown.includes('cpu') && status.cpu != null) bar(TOP, status.cpu, load);
  if (shown.includes('gpu') && status.gpu != null) bar(HOME, (status.gpu - COOL) / (HOT - COOL), load);
  return frame;
}

// Asks again at most every `every` ms, without holding up the frames, and keeps the last answer when one fails.
function polled(ask, every, start) {
  let value = start;
  let next = 0;
  let asking = false;
  return () => {
    if (!asking && performance.now() >= next) {
      asking = true;
      next = performance.now() + every;
      ask().then(v => { value = v; }, () => {}).finally(() => { asking = false; });
    }
    return value;
  };
}

// `show`: an effect name, "screen", "mine" (the person's painted colours) or "dark". `status` and `painted` are read for every frame.
export function pictureSource({ show, status, painted, invoke, random = Math.random }) {
  let draw;
  if (EFFECTS[show]) draw = EFFECTS[show](random);
  else if (show === 'screen') {
    const screen = createScreenFrame();
    const colours = polled(() => invoke('screen_colours'), 100, Array(COLUMNS * ROWS * 3).fill(0));
    draw = () => screen(colours());
  } else if (show === 'mine') {
    draw = () => {
      const colours = painted(); // a copy each time, so once per frame
      return paintFrame(key => keyColour(colours, key.slot));
    };
  } else draw = () => paintFrame(() => [0, 0, 0]);
  return { frame: async () => draw(), stop: async () => {}, onend() {} };
}

// Adds the status values to any source.
export function withStatus(source, { status, invoke }) {
  const values = polled(() => invoke('pc_status'), 200, {});
  const { frame } = source;
  source.frame = async () => {
    const shown = status();
    const picture = await frame();
    return shown.length ? drawStatus(picture, values(), shown) : picture;
  };
  return source;
}

// Sends frames until stopped. `source`: frame(), stop(), and onend, which it calls when it stops by itself.
export function startLive({ womier, source, onEnd, ticker = startTicker }) {
  let sending = false;
  let running = true;
  async function stop(error) {
    if (!running) return;
    running = false;
    stopTicker();
    await Promise.allSettled([source.stop(), womier.stopLive()]);
    onEnd(error);
  }
  const stopTicker = ticker(async () => {
    if (sending || !running) return; // a slow keyboard drops frames instead of falling behind
    sending = true;
    try {
      const frame = await source.frame();
      if (running) await womier.live(frame);
    } catch (error) {
      await stop(error);
    }
    sending = false;
  });
  source.onend = () => stop();
  return () => stop();
}
