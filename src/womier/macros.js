// Macro memory of the Womier L65, in the official app's format: a table of [address, size] pairs, then for each
// macro a name (length byte, UTF-16 text) and 4-byte events: kind and flags, a 20-bit wait after it in ms, code.
export const MACRO_BYTES = 2048;
export const MACRO_COUNT = 16;
const RELEASE = 0x80;
const KEY = 0, MODIFIER = 1, MOUSE = 2, WHEEL = 5;
const MOUSE_CODES = [1, 2, 4]; // left, right, middle
const MAX_WAIT = 0xfffff;

const empty = n => ({ name: `M${n}`, events: [] });
const lastUsed = macros => macros.findLastIndex(m => m.events.length);

export function macroUsedBytes(macros) {
  return macros.slice(0, lastUsed(macros) + 1).reduce((n, m) => n + 4 + 1 + 2 * m.name.length + 4 * m.events.length, 0);
}

function encodeEvent(e) {
  if (!Number.isInteger(e.delay) || e.delay < 0 || e.delay > MAX_WAIT || !Number.isInteger(e.code) || e.code < 1 || e.code > 255) throw new RangeError('Not a valid macro event');
  let kind;
  if (e.type === 2) kind = e.code >= 224 && e.code <= 231 ? MODIFIER : KEY;
  else if (e.type === 1 && MOUSE_CODES.includes(e.code)) kind = MOUSE;
  else if (e.type === 3) kind = WHEEL;
  else throw new RangeError('This keyboard\'s macros can hold keys, left, right and middle clicks, and up and down scrolling');
  const flag = kind !== WHEEL && !e.down ? RELEASE : 0;
  return [(kind << 4) | flag | (e.delay >> 16), (e.delay >> 8) & 255, e.delay & 255, e.code];
}

export function encodeMacros(macros) {
  if (!Array.isArray(macros) || macros.length !== MACRO_COUNT) throw new RangeError(`There must be ${MACRO_COUNT} macros`);
  if (macroUsedBytes(macros) > MACRO_BYTES) throw new RangeError('Macros are too big for the keyboard');
  const out = new Uint8Array(MACRO_BYTES);
  const used = macros.slice(0, lastUsed(macros) + 1);
  let at = used.length * 4;
  used.forEach(({ name, events }, n) => {
    const text = [...Array(name.length).keys()].flatMap(i => [name.charCodeAt(i) & 255, name.charCodeAt(i) >> 8]);
    const body = [text.length, ...text, ...events.flatMap(encodeEvent)];
    out.set([at & 255, at >> 8, body.length & 255, body.length >> 8], 4 * n);
    out.set(body, at);
    at += body.length;
  });
  return out;
}

function decodeEvent([head, mid, low, code]) {
  const kind = (head >> 4) & 7;
  const delay = ((head & 15) << 16) | (mid << 8) | low;
  const down = !(head & RELEASE);
  if (kind === KEY || kind === MODIFIER) return { type: 2, code, down, delay };
  if (kind === MOUSE) return { type: 1, code, down, delay };
  if (kind === WHEEL) return { type: 3, code, down: false, delay };
  throw new RangeError('A macro holds an event this app does not know');
}

export function decodeMacros(bytes) {
  if (bytes.length !== MACRO_BYTES) throw new RangeError('The macro area has the wrong size');
  const word = at => bytes[at] | (bytes[at + 1] << 8);
  const first = word(0);
  const blank = bytes.every(b => b === 0) || bytes.every(b => b === 255);
  const count = blank ? 0 : first / 4;
  if (!Number.isInteger(count) || count > MACRO_COUNT || (!blank && count < 1)) throw new RangeError('The macro table is not in a known form');
  return Array.from({ length: MACRO_COUNT }, (_, n) => {
    if (n >= count) return empty(n);
    const [at, size] = [word(4 * n), word(4 * n + 2)];
    const start = at + 1 + bytes[at];
    const end = at + size;
    if (at < count * 4 || end > MACRO_BYTES || start > end || bytes[at] % 2 || (end - start) % 4) throw new RangeError('The macro table points outside the macro area');
    const name = String.fromCharCode(...Array.from({ length: bytes[at] / 2 }, (_, i) => word(at + 1 + 2 * i)));
    const events = [];
    for (let p = start; p < end; p += 4) events.push(decodeEvent(bytes.slice(p, p + 4)));
    return { name, events };
  });
}
