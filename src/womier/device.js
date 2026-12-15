// Reads and writes whole blocks on a WebHID-like device, by cable or through the 2.4G receiver.
// Every write is read back and compared.
import { VENDOR, PRODUCT, REPORT_ID, BLOCKS, readRequest, writeRequest, parseReply, liveFrame, liveStop } from './protocol.js';
import { RECEIVER_VENDOR, RECEIVER_PRODUCT, RECEIVER_REPORT, createWirelessLink } from './wireless.js';
import { VIA_FILTER, isOpenFirmware } from './via.js';

const BLOCK_NAMES = { config: 'settings', layer: 'keys', perkey: 'painted keys', palette: 'effect colours', macro: 'macros' };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// By cable, the settings channel is the only one with feature report 6. Report 5, next to it, is the bootloader and is never used.
const has = (device, kind, id) => {
  const reports = c => [...(c[kind] ?? []), ...(c.children ?? []).flatMap(reports)];
  return device.collections.some(c => reports(c).some(r => r.reportId === id));
};
const isCable = d => d.vendorId === VENDOR && d.productId === PRODUCT && has(d, 'featureReports', REPORT_ID);
export const isReceiver = d => d.vendorId === RECEIVER_VENDOR && d.productId === RECEIVER_PRODUCT && has(d, 'outputReports', RECEIVER_REPORT);

const FILTERS = [
  { vendorId: VENDOR, productId: PRODUCT, usagePage: 0xff00, usage: 1 },
  { vendorId: RECEIVER_VENDOR, productId: RECEIVER_PRODUCT, usagePage: 0xff02, usage: 2 },
  VIA_FILTER, // the open firmware
];

// ask: false uses only a keyboard the browser already approved, so there is no picker. Returns null when there is none.
// What the user picked wins; otherwise the cable, because the receiver can be plugged in without the keyboard using it.
// A keyboard with the open firmware has no stock settings channel and is opened on VIA's instead.
export async function openWomier(hid, { ask }) {
  const picked = ask ? await hid.requestDevice({ filters: FILTERS }) : [];
  const device = picked.find(isCable) ?? picked.find(isOpenFirmware) ?? picked.find(isReceiver);
  if (picked.length && !device) throw new Error('That keyboard does not offer its settings channel');
  const known = device || ask ? [] : await hid.getDevices();
  const chosen = device ?? known.find(isCable) ?? known.find(isOpenFirmware) ?? known.find(isReceiver);
  if (!chosen) return null;
  if (!chosen.opened) await chosen.open();
  return chosen;
}

function createCableLink(raw, delay) {
  return {
    async read(name, index) {
      await raw.sendFeatureReport(REPORT_ID, readRequest(name, index));
      await delay(60);
      const view = await raw.receiveFeatureReport(REPORT_ID);
      return parseReply(new Uint8Array(view.buffer, view.byteOffset, view.byteLength), name, index);
    },
    async write(name, data, index) {
      await raw.sendFeatureReport(REPORT_ID, writeRequest(name, data, index));
      await delay(120);
    },
    live: frame => raw.sendFeatureReport(REPORT_ID, liveFrame(frame)),
    stopLive: () => raw.sendFeatureReport(REPORT_ID, liveStop()),
    wireless: false,
  };
}

export function createWomier(raw, { delay = sleep, waits } = {}) {
  const link = isReceiver(raw) ? createWirelessLink(raw, waits) : createCableLink(raw, delay);
  let queue = Promise.resolve();
  const enqueue = job => {
    const result = queue.then(job);
    queue = result.catch(() => {});
    return result;
  };

  // All steps are written before any is checked, because a settings write is what applies the others.
  const writeBlocks = steps => enqueue(async () => {
    for (const s of steps) writeRequest(s.name, s.data, s.index ?? 0); // a bad block stops everything before the first write
    const attempt = async () => {
      for (const { name, data, index = 0 } of steps) await link.write(name, data, index);
      for (const { name, data, index = 0 } of steps) {
        const now = await link.read(name, index);
        if (now.some((b, i) => b !== data[i])) return name;
      }
      return null;
    };
    let wrong = await attempt();
    if (wrong && link.wireless) { // only changed packets were sent; now send everything
      link.forget();
      wrong = await attempt();
    }
    if (wrong) throw new Error(`The keyboard saved something different for the ${BLOCK_NAMES[wrong]}`);
  });

  return {
    wireless: link.wireless,
    read: (name, index = 0) => enqueue(() => link.read(name, index)),
    write: (name, data, index = 0) => writeBlocks([{ name, data, index }]),
    writeBlocks,
    // Battery only over 2.4G, live colours only by cable.
    battery: () => enqueue(() => link.battery()),
    live: frame => enqueue(() => link.live(frame)),
    stopLive: () => enqueue(() => link.stopLive()),
    async readAll(progress = () => {}) {
      const all = {};
      const total = Object.values(BLOCKS).reduce((n, b) => n + b.indexes, 0);
      let done = 0;
      for (const [name, { indexes }] of Object.entries(BLOCKS)) {
        all[name] = [];
        for (let i = 0; i < indexes; i++) {
          all[name].push(await this.read(name, i));
          progress(++done, total);
        }
      }
      return all;
    },
  };
}
