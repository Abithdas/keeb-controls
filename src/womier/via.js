// The Womier L65 running the open firmware (SMK with VIA). Only its lights are changed here, through VIA's
// custom values on channel 3: brightness 1, effect 2, speed 3, edge light 4. Nothing else is ever sent:
// no bootloader jump (0x0B), no reset (0x0A), no key map writes.
import { VENDOR, PRODUCT } from './protocol.js';

export const VIA_USAGE_PAGE = 0xff60;
export const VIA_USAGE = 0x61;
export const VIA_FILTER = { vendorId: VENDOR, productId: PRODUCT, usagePage: VIA_USAGE_PAGE, usage: VIA_USAGE };

const SIZE = 32;
const GET_PROTOCOL = 0x01;
const SET_VALUE = 0x07;
const GET_VALUE = 0x08;
const SAVE = 0x09;
const UNHANDLED = 0xff;
const CHANNEL = 3;

export const LIGHT = { brightness: 1, effect: 2, speed: 3, edge: 4 };
export const LIGHT_MAX = { brightness: 4, effect: 4, speed: 4, edge: 2 };
export const OPEN_EFFECTS = ['Radial wave', 'Horizontal wave', 'Vertical wave', 'White', 'Off'];
export const EDGE_MODES = ['All', 'Sides only', 'Off'];

export const isOpenFirmware = d => d.vendorId === VENDOR && d.productId === PRODUCT
  && d.collections.some(c => c.usagePage === VIA_USAGE_PAGE && c.usage === VIA_USAGE);

export function packet(...bytes) {
  const out = new Uint8Array(SIZE);
  out.set(bytes);
  return out;
}

// One request at a time; the answer is the next input report that starts with the same command.
export function createOpenFirmware(raw, { timeout = 1000 } = {}) {
  let queue = Promise.resolve();
  const enqueue = job => {
    const result = queue.then(job);
    queue = result.catch(() => {});
    return result;
  };

  const request = (...bytes) => enqueue(() => new Promise((resolve, reject) => {
    const done = (fn, value) => { clearTimeout(timer); raw.removeEventListener('inputreport', listen); fn(value); };
    const listen = event => {
      const data = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
      if (data[0] === UNHANDLED) done(reject, new Error('The keyboard did not accept that setting'));
      else if (data[0] === bytes[0]) done(resolve, data);
    };
    const timer = setTimeout(() => done(reject, new Error('The keyboard did not answer')), timeout);
    raw.addEventListener('inputreport', listen);
    raw.sendReport(0, packet(...bytes)).catch(error => done(reject, error));
  }));

  const check = (name, value) => {
    if (!(name in LIGHT)) throw new RangeError(`Unknown light setting ${name}`);
    if (!Number.isInteger(value) || value < 0 || value > LIGHT_MAX[name]) throw new RangeError(`The ${name} must be 0 to ${LIGHT_MAX[name]}`);
  };

  return {
    async protocol() {
      const data = await request(GET_PROTOCOL);
      return data[1] << 8 | data[2];
    },
    async readLights() {
      const lights = {};
      for (const name of Object.keys(LIGHT)) lights[name] = (await request(GET_VALUE, CHANNEL, LIGHT[name]))[3];
      return lights;
    },
    // Changes show at once; save() keeps them after the keyboard is unplugged.
    async setLight(name, value) {
      check(name, value);
      await request(SET_VALUE, CHANNEL, LIGHT[name], value);
    },
    save: () => request(SAVE, CHANNEL),
  };
}
