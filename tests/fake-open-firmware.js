// A stand-in for the Womier L65 running the open firmware: VIA protocol 12, lights on channel 3.
// It answers the way the firmware does: the request comes back with the value in byte 3, or 0xFF in byte 0.
export function createFakeOpenFirmware({ values = { 1: 2, 2: 1, 3: 2, 4: 0 }, silent = false } = {}) {
  const max = { 1: 4, 2: 4, 3: 4, 4: 2 };
  const device = Object.assign(new EventTarget(), {
    vendorId: 0x258a, productId: 0x010c, collections: [{ usagePage: 0xff60, usage: 0x61 }],
    opened: false, values, sent: [], saves: 0,
    async open() { this.opened = true; },
    async sendReport(id, data) {
      if (id !== 0 || data.length !== 32) throw new Error('not a VIA report');
      const out = Uint8Array.from(data);
      this.sent.push([...data.slice(0, 4)]);
      if (out[0] === 0x01) { out[1] = 0; out[2] = 0x0c; }
      else if (out[0] === 0x07 && out[1] === 3 && max[out[2]] !== undefined) values[out[2]] = Math.min(out[3], max[out[2]]);
      else if (out[0] === 0x08 && out[1] === 3 && max[out[2]] !== undefined) out[3] = values[out[2]];
      else if (out[0] === 0x09 && out[1] === 3) this.saves += 1;
      else out[0] = 0xff;
      if (silent) return;
      queueMicrotask(() => {
        const event = new Event('inputreport');
        event.data = new DataView(out.buffer);
        this.oninputreport?.(event);
        this.dispatchEvent(event);
      });
    },
  });
  return device;
}
