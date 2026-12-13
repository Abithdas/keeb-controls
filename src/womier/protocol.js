// Womier L65 settings protocol (wired, 258A:010C), feature report 6.
// Source: github.com/deepan-alve/womier-l65-linux (MIT), read commands checked on a real keyboard.
// Report 5 is the bootloader channel. Nothing here ever uses it.
export const VENDOR = 0x258a;
export const PRODUCT = 0x010c;
export const REPORT_ID = 6;
export const PAYLOAD = 519; // the 520-byte report without its ID byte
const HEADER = 7;

export const BLOCKS = {
  config: { read: 0x84, write: 0x04, size: 128, indexes: 1 },
  layer: { read: 0x83, write: 0x03, size: 504, indexes: 4 },
  perkey: { read: 0x86, write: 0x06, size: 378, indexes: 1 },
  palette: { read: 0x8a, write: 0x0a, size: 512, indexes: 1 },
  macro: { read: 0x85, write: 0x05, size: 512, indexes: 4, paged: true }, // index = 512-byte page of one area
};
export const LAYER_NAMES = ['Normal', 'Fn', 'Fn 2', 'Tap'];

function block(name, index) {
  const b = BLOCKS[name];
  if (!b || !Number.isInteger(index) || index < 0 || index >= b.indexes) throw new RangeError(`Unknown block ${name} ${index}`);
  return b;
}

function request(cmd, b, index, data = []) {
  const out = new Uint8Array(PAYLOAD);
  out.set([cmd, b.paged ? 0 : index, 0, b.paged ? b.indexes : 1, b.paged ? index : 0, b.size & 255, b.size >> 8]);
  out.set(data, HEADER);
  return out;
}

export function readRequest(name, index = 0) {
  const b = block(name, index);
  return request(b.read, b, index);
}

// Live colours, by cable only and never saved: 126 times red, green, blue. An index of 2 with one black colour ends them.
export const LIVE_SIZE = 378;
function liveRequest(index, data) {
  const out = new Uint8Array(PAYLOAD);
  out.set([0x08, index, 0, 1, 0, data.length & 255, data.length >> 8]);
  out.set(data, HEADER);
  return out;
}
export function liveFrame(colours) {
  if (colours.length !== LIVE_SIZE) throw new RangeError(`A live frame is ${LIVE_SIZE} bytes`);
  return liveRequest(0, colours);
}
export const liveStop = () => liveRequest(2, [0, 0, 0]);

const hasEndMarker = config => config[0x7e] === 0x5a && config[0x7f] === 0xa5;
const hasPaletteMarker = palette => palette[0x1fa] === 0x5a && palette[0x1fb] === 0xa5;
// Over 2.4G the end marker cannot be saved, and the keyboard then holds zeros there. Colours saved so are still good.
export function withPaletteMarker(palette) {
  const out = [...palette];
  [out[0x1fa], out[0x1fb]] = [0x5a, 0xa5];
  return out;
}

export function writeRequest(name, data, index = 0) {
  const b = block(name, index);
  if (data.length !== b.size) throw new RangeError(`The ${name} block is ${b.size} bytes`);
  if (name === 'config' && !hasEndMarker(data)) throw new RangeError('That is not a keyboard settings block');
  if (name === 'palette' && !hasPaletteMarker(data)) throw new RangeError('That is not a colour table');
  return request(b.write, b, index, data);
}

// `reply` is the whole feature report, report ID first.
export function parseReply(reply, name, index = 0) {
  const b = block(name, index);
  if (reply.length < 8 + b.size || reply[0] !== REPORT_ID || reply[1] !== b.read || reply[b.paged ? 5 : 2] !== index) {
    throw new Error('The keyboard sent an unexpected reply');
  }
  return reply.slice(8, 8 + b.size);
}

// Which effects have a speed and a colour comes from the official app's definition.
export const EFFECTS = [
  [0, 'Off', ''], [1, 'Static', 'c'], [2, 'Breathing', 'sc'], [3, 'Rainbow', 's'], [4, 'Flash away', 'sc'], [5, 'Raindrops', 'sc'],
  [6, 'Rainbow wheel', 'sc'], [7, 'Ripples', 'sc'], [8, 'Twinkle', 'sc'], [9, 'Shadow', 'sc'], [10, 'Snake', 'sc'], [11, 'Neon stream', 'sc'],
  [12, 'Reactive', 'sc'], [13, 'Sine wave', 'sc'], [14, 'Scanning', 'sc'], [15, 'Windmill', 's'], [16, 'Waterfall', 's'],
  [17, 'Blossoming', 's'], [18, 'Storm', 'sc'], [21, 'Per-key colours', ''],
].map(([id, name, has]) => ({ id, name, speed: has.includes('s'), colour: has.includes('c') }));
export const PER_KEY_EFFECT = 21;
export const MULTICOLOUR = 7;
export const COLOUR_SLOTS = ['Red', 'Green', 'Blue', 'Yellow', 'Pink', 'Cyan', 'White', 'Multicolour'];
// The side light uses seven colours fixed in the firmware, not the colour table. Number 7 is black there, not multicolour.
export const SIDE_COLOURS = [['Red', '#ff0000'], ['Green', '#00ff00'], ['Blue', '#0000ff'], ['Yellow', '#ffff00'], ['Pink', '#ff00ff'], ['Cyan', '#00ffff'], ['White', '#ffffff']]
  .map(([name, hex], id) => ({ id, name, hex }));
export const SIDE_MODES = [[1, 'Rainbow wave'], [2, 'Colour cycle'], [3, 'Solid'], [4, 'Breathing'], [5, 'Off']]
  .map(([id, name]) => ({ id, name, colour: id === 3 || id === 4, speed: id === 1 || id === 2 || id === 4 }));
export const SIDE_SOLID = 3;
export const SIDE_OFF = 5;

const inRange = (value, max, what, min = 0) => {
  if (!Number.isInteger(value) || value < min || value > max) throw new RangeError(`${what} must be a whole number from ${min} to ${max}`);
  return value;
};

export function decodeConfig(raw) {
  if (raw.length !== BLOCKS.config.size || !hasEndMarker(raw)) throw new RangeError('That is not a keyboard settings block');
  const effects = {};
  for (let n = 1; n <= 18; n++) effects[n] = { brightness: raw[0x38 + 2 * n], speed: raw[0x39 + 2 * n] >> 4, colour: raw[0x39 + 2 * n] & 15 };
  return {
    effect: raw[0x0a],
    effects,
    side: { mode: raw[0x12], colour: raw[0x13], brightness: raw[0x14], speed: raw[0x15] },
    debounce: raw[0x03] + 1,
    tapMs: raw[0x16],
    sleepHalfMinutes: raw[0x18],
    knobLighting: raw[0x1a] !== 0,
    perKeyBrightness: raw[0x75],
  };
}

// Only fields that differ from `raw` are checked and written, so bytes this app does not understand stay as they are.
export function encodeConfig(raw, next) {
  const now = decodeConfig(raw);
  const out = Uint8Array.from(raw);
  const set = (offset, value, before, max, what, min = 0) => { if (value !== before) out[offset] = inRange(value, max, what, min); };
  if (next.effect !== now.effect) {
    if (!EFFECTS.some(e => e.id === next.effect)) throw new RangeError('Unknown effect');
    out[0x0a] = next.effect;
    out[0x09] = next.effect === PER_KEY_EFFECT ? 1 : 0;
  }
  for (const [key, e] of Object.entries(next.effects)) {
    const n = Number(key);
    const before = now.effects[n];
    set(0x38 + 2 * n, e.brightness, before.brightness, 4, 'Brightness');
    if (e.speed !== before.speed || e.colour !== before.colour) {
      out[0x39 + 2 * n] = (inRange(e.speed, 4, 'Speed') << 4) | inRange(e.colour, 7, 'Colour');
    }
  }
  set(0x12, next.side.mode, now.side.mode, 5, 'Side light mode', 1);
  set(0x13, next.side.colour, now.side.colour, 6, 'Side light colour');
  set(0x14, next.side.brightness, now.side.brightness, 4, 'Side light brightness');
  set(0x15, next.side.speed, now.side.speed, 4, 'Side light speed');
  if (next.debounce !== now.debounce) out[0x03] = inRange(next.debounce, 8, 'Debounce', 1) - 1;
  set(0x16, next.tapMs, now.tapMs, 127, 'Tap time');
  set(0x18, next.sleepHalfMinutes, now.sleepHalfMinutes, 255, 'Sleep time');
  if (next.knobLighting !== now.knobLighting) out[0x1a] = next.knobLighting ? 1 : 0;
  set(0x75, next.perKeyBrightness, now.perKeyBrightness, 4, 'Per-key brightness');
  return out;
}

export const decodeLayer = raw => Array.from({ length: 126 }, (_, i) => [...raw.slice(4 * i, 4 * i + 4)]);
export function encodeLayer(entries) {
  const valid = entries.length === 126 && entries.every(e => e.length === 4 && e.every(b => Number.isInteger(b) && b >= 0 && b <= 255));
  if (!valid) throw new RangeError('A key layer is 126 entries of 4 bytes');
  return Uint8Array.from(entries.flat());
}

const PLANE = 126;
export const keyColour = (planes, slot) => [planes[slot], planes[PLANE + slot], planes[2 * PLANE + slot]];
export function setKeyColour(planes, slot, rgb) {
  const out = Uint8Array.from(planes);
  rgb.forEach((v, plane) => { out[plane * PLANE + slot] = inRange(v, 255, 'Colour'); });
  return out;
}

const COLOUR_ROW = 21;
export const paletteColour = (palette, effect, slot) => [...palette.slice(effect * COLOUR_ROW + slot * 3, effect * COLOUR_ROW + slot * 3 + 3)];
export function setPaletteColour(palette, effect, slot, rgb) {
  const out = Uint8Array.from(palette);
  rgb.forEach((v, i) => { out[effect * COLOUR_ROW + slot * 3 + i] = inRange(v, 255, 'Colour'); });
  return out;
}

// Matrix slot of each physical key (column * 6 + row).
export const SLOT = {
  esc: 1, tab: 2, caps: 3, lshift: 4, lctrl: 5, 1: 7, q: 8, a: 9, z: 10, lwin: 11, 2: 13, w: 14, s: 15, x: 16, lalt: 17,
  3: 19, e: 20, d: 21, c: 22, 4: 25, r: 26, f: 27, v: 28, 5: 31, t: 32, g: 33, b: 34, space: 35, 6: 37, y: 38, h: 39, n: 40,
  7: 43, u: 44, j: 45, m: 46, 8: 49, i: 50, k: 51, comma: 52, ralt: 53, 9: 55, o: 56, l: 57, period: 58, fn: 59,
  0: 61, p: 62, semicolon: 63, slash: 64, minus: 67, lbracket: 68, quote: 69, equal: 73, rbracket: 74,
  backspace: 79, backslash: 80, enter: 81, rshift: 82, left: 83, up: 88, down: 89, knob: 91, delete: 92, pgup: 93, pgdn: 94, right: 95,
};

// The lighting in the firmware's factory template. Painted key colours are not part of it.
export function factoryLighting(config, palette) {
  Object.assign(config, {
    effect: 11,
    effects: Object.fromEntries(Object.keys(config.effects).map(n => [n, { brightness: 4, speed: 3, colour: MULTICOLOUR }])),
    side: { mode: 1, colour: 0, brightness: 4, speed: 2 },
    perKeyBrightness: 4,
  });
  const standard = [255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0, 255, 0, 255, 0, 255, 255, 255, 255, 255];
  return palette.map((byte, i) => (i < 23 * 21 ? standard[i % 21] : byte));
}
