// Reads and writes whole blocks on a WebHID-like device. Every write is read back and compared.
import { VENDOR, PRODUCT, REPORT_ID, BLOCKS, readRequest, writeRequest, parseReply } from './protocol.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// The settings channel is the only one with feature report 6. Report 5, next to it, is the bootloader and is never used.
const hasSettingsReport = device => {
  const reports = c => [...(c.featureReports ?? []), ...(c.children ?? []).flatMap(reports)];
  return device.vendorId === VENDOR && device.productId === PRODUCT && device.collections.some(c => reports(c).some(r => r.reportId === REPORT_ID));
};

// ask: false uses only a keyboard the browser already approved, so there is no picker. Returns null when there is none.
export async function openWomier(hid, { ask }) {
  const found = ask
    ? await hid.requestDevice({ filters: [{ vendorId: VENDOR, productId: PRODUCT, usagePage: 0xff00, usage: 1 }] })
    : await hid.getDevices();
  const device = [...found, ...(ask ? await hid.getDevices() : [])].find(hasSettingsReport);
  if (!device) {
    if (ask && found.length) throw new Error('That keyboard does not offer its settings channel. Use the USB cable and wired mode');
    return null;
  }
  if (!device.opened) await device.open();
  return device;
}

export function createWomier(raw, { delay = sleep } = {}) {
  let queue = Promise.resolve();
  const enqueue = job => {
    const result = queue.then(job);
    queue = result.catch(() => {});
    return result;
  };

  async function readNow(name, index) {
    await raw.sendFeatureReport(REPORT_ID, readRequest(name, index));
    await delay(60);
    const view = await raw.receiveFeatureReport(REPORT_ID);
    return parseReply(new Uint8Array(view.buffer, view.byteOffset, view.byteLength), name, index);
  }

  // All steps are written before any is checked, because a settings write is what applies the others.
  const writeBlocks = steps => enqueue(async () => {
    const requests = steps.map(s => writeRequest(s.name, s.data, s.index ?? 0)); // a bad block stops everything before the first write
    for (const request of requests) {
      await raw.sendFeatureReport(REPORT_ID, request);
      await delay(120);
    }
    for (const { name, data, index = 0 } of steps) {
      const now = await readNow(name, index);
      if (now.some((b, i) => b !== data[i])) throw new Error(`The keyboard saved something different for the ${name} settings`);
    }
  });

  return {
    read: (name, index = 0) => enqueue(() => readNow(name, index)),
    write: (name, data, index = 0) => writeBlocks([{ name, data, index }]),
    writeBlocks,
    async readAll() {
      const all = {};
      for (const [name, { indexes }] of Object.entries(BLOCKS)) {
        all[name] = [];
        for (let i = 0; i < indexes; i++) all[name].push(await this.read(name, i));
      }
      return all;
    },
    close: () => raw.close?.(),
  };
}
