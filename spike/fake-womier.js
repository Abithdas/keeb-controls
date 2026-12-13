// A stand-in Womier L65 holding the real keyboard's first read, for tests and for trying the page without hardware.
import { FACTORY_LAYERS } from '../src/womier/keyboard.js';
import { PERKEY, PALETTE, CONFIG } from './fake-womier-data.js';

const hex = cmd => cmd.toString(16);
export function createFakeWomier() {
  const store = { '84:0': Uint8Array.from(CONFIG), '86:0': Uint8Array.from(PERKEY), '8a:0': Uint8Array.from(PALETTE) };
  FACTORY_LAYERS.forEach((layer, i) => { store[`83:${i}`] = Uint8Array.from(layer.flat()); });
  for (let i = 0; i < 4; i++) store[`85:${i}`] = new Uint8Array(512);
  let asked = null;
  return {
    vendorId: 0x258a, productId: 0x010c, opened: true, lose: false, store, writes: [], frames: [],
    collections: [{ featureReports: [{ reportId: 6 }] }],
    dump: () => structuredClone(store),
    async open() { this.opened = true; },
    async close() { this.opened = false; },
    async sendFeatureReport(id, data) {
      if (id !== 6 || data.length !== 519) throw new Error('Wrong report');
      if (data[0] === 0x08) { this.frames.push(data.slice(0, 7 + data[5] + 256 * data[6])); return; }
      const cmd = data[0] | 0x80;
      const index = cmd === 0x85 ? data[4] : data[1];
      const at = `${hex(cmd)}:${index}`;
      if (!store[at]) throw new Error(`Unknown block ${at}`);
      asked = { at, head: [...data.slice(1, 7)], cmd };
      if (data[0] & 0x80) return;
      this.writes.push(`${hex(data[0])}:${index}`);
      if (!this.lose) store[at] = data.slice(7, 7 + (data[5] | (data[6] << 8)));
    },
    async receiveFeatureReport() {
      const out = new Uint8Array(8 + store[asked.at].length); // the real keyboard sends no padding
      out.set([6, asked.cmd, ...asked.head]);
      out.set(store[asked.at], 8);
      return new DataView(out.buffer);
    },
  };
}

// The same keyboard behind its 2.4G receiver. Like the real one it collects writes in one buffer, shared by all blocks,
// and stores the block when its last packet arrives, whatever the buffer holds then. The end of the colour table, which
// no packet carries, so becomes zeros.
// `drop(count)` says whether the count-th packet in either direction is lost.
export function createFakeReceiver({ drop = () => false, keyboard = createFakeWomier() } = {}) {
  const names = { 1: '83', 2: '86', 3: '85', 4: '84', 9: '8a' };
  const sum = bytes => (0x13 + bytes.slice(0, 18).reduce((a, b) => a + b, 0)) & 255;
  let count = 0;
  const raw = Object.assign(new EventTarget(), {
    vendorId: 0x3554, productId: 0xfa09, opened: true, keyboard, asleep: false, packets: 0, buffer: new Uint8Array(512),
    collections: [{ usagePage: 0xff02, usage: 2, outputReports: [{ reportId: 0x13 }], inputReports: [{ reportId: 0x13 }] }],
    async open() { this.opened = true; },
    async close() { this.opened = false; },
    async sendReport(id, out) {
      if (id !== 0x13 || out.length !== 19 || out[18] !== sum(out)) throw new Error('Wrong packet');
      if (this.asleep || drop(count++)) return;
      const [cmd, packets, number, head] = out;
      if (cmd === 0x4a) {
        const bytes = Uint8Array.from([0x4a, 1, 0, 2, 87, 1, ...Array(13).fill(0)]);
        bytes[18] = sum(bytes);
        const event = Object.assign(new Event('inputreport'), { reportId: 0x13, data: new DataView(bytes.buffer) });
        setTimeout(() => raw.dispatchEvent(event), 0);
        return;
      }
      const at = `${names[cmd & 0x3f]}:${head >> 4}`;
      const store = keyboard.store[at];
      const size = at === '8a:0' ? 490 : store.length;
      const reply = (n, length, data) => {
        const bytes = new Uint8Array(19);
        bytes.set([cmd, Math.ceil(size / 14), n, (head & 0xf0) | length, ...data]);
        bytes[18] = sum(bytes);
        if (drop(count++)) return;
        const event = new Event('inputreport');
        Object.assign(event, { reportId: 0x13, data: new DataView(bytes.buffer) });
        setTimeout(() => raw.dispatchEvent(event), 0);
      };
      if (cmd & 0x40) {
        for (let n = 0; n * 14 < size; n++) { const data = store.slice(n * 14, Math.min(size, (n + 1) * 14)); reply(n, data.length, data); }
        return;
      }
      const data = out.slice(4, 4 + (head & 15));
      raw.packets++;
      raw.buffer.set(data, number * 14);
      if (number === packets - 1) {
        const next = Uint8Array.from(store);
        next.set(raw.buffer.slice(0, store.length));
        if (!keyboard.lose) keyboard.store[at] = next;
        keyboard.writes.push(`${cmd.toString(16)}:${head >> 4}`);
      }
      reply(number, data.length, data);
    },
  });
  return raw;
}
