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
    vendorId: 0x258a, productId: 0x010c, opened: true, lose: false, store, writes: [],
    collections: [{ featureReports: [{ reportId: 6 }] }],
    dump: () => structuredClone(store),
    async open() { this.opened = true; },
    async close() { this.opened = false; },
    async sendFeatureReport(id, data) {
      if (id !== 6 || data.length !== 519) throw new Error('Wrong report');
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
