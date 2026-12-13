// The Womier L65 through its 2.4G receiver (3554:FA09): 20-byte packets, each with a checksum.
//   0x13  command  packets  packet  index<<4 | length  14 data bytes  sum of the 19 bytes before
// A read is one request that the keyboard answers with every packet. In a write each packet is acknowledged.
// The radio drops packets, so reads are collected over several requests and writes are repeated.
// The keyboard takes one packet at a time: sending the next before the answer loses packets and is slower.
import { BLOCKS } from './protocol.js';

export const RECEIVER_VENDOR = 0x3554;
export const RECEIVER_PRODUCT = 0xfa09;
export const RECEIVER_REPORT = 0x13;
const DATA = 14;
const READ = 0x40;
const COMMANDS = { layer: 1, perkey: 2, macro: 3, config: 4, palette: 9 };
// The receiver leaves out the fixed end of the colour table.
const PALETTE_SENT = 490;
const PALETTE_MARKER = 0x1fa;

const ASLEEP = 'The keyboard did not answer through the 2.4G receiver. Set its switch to 2.4G, press a key to wake it, then try again';
// In ms. An awake keyboard answers in 10 to 45, so an unanswered packet is sent again after `first`, then after twice
// as long each time up to `slowest`, because a sleeping one can stay silent for seconds. It ends when nothing new has
// arrived for `giveUp`. Inside a reply, packets follow each other within about 40 (`gap`).
const WAITS = { first: 70, slowest: 400, gap: 50, giveUp: 15000 };
// The keyboard collects every write in one buffer and stores the block when its last packet arrives. While that buffer
// is known, only the packets that differ from it are sent. It is trusted only this long after a write, because sleep
// or another program can change it.
const BUFFER_TRUSTED = 5000;

// Packets here leave out the report ID, as WebHID does; the checksum includes it.
// Unused bytes of a read are 0xFF: with zeros, 9 in 10 requests for layer 2 never reached the real keyboard.
export function packet(command, index, data = [], packets = 1, number = 0) {
  const out = new Uint8Array(19).fill(command & READ ? 0xff : 0);
  out.set([command, packets, number, (index << 4) | data.length, ...data]);
  out[18] = checksum(out);
  return out;
}
const checksum = bytes => (RECEIVER_REPORT + bytes.slice(0, 18).reduce((a, b) => a + b, 0)) & 255;

export function createWirelessLink(raw, waits = WAITS) {
  let listener = null;
  const { first, slowest = first, gap, giveUp } = waits;
  const longer = wait => Math.min(wait * 2, slowest);
  let buffer = []; // what the keyboard's write buffer holds, as far as known
  let bufferAt = 0;
  raw.addEventListener('inputreport', event => {
    if (event.reportId !== RECEIVER_REPORT) return;
    listener?.(new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength));
  });

  // Sends one packet and hands every reply to `take` until it returns true (done) or nothing comes for a while.
  const exchange = (out, take, patience) => new Promise((resolve, reject) => {
    let timer;
    const finish = (settle, value) => { clearTimeout(timer); listener = null; settle(value); };
    const wait = ms => { clearTimeout(timer); timer = setTimeout(() => finish(resolve, false), ms); };
    listener = bytes => {
      if (bytes.length < 19 || checksum(bytes) !== bytes[18]) return;
      const verdict = take(bytes);
      if (verdict === true) finish(resolve, true);
      else if (verdict !== null) wait(gap);
    };
    wait(patience);
    raw.sendReport(RECEIVER_REPORT, out).catch(error => finish(reject, error));
  });

  async function read(name, index) {
    const command = COMMANDS[name] | READ;
    const size = name === 'palette' ? PALETTE_SENT : BLOCKS[name].size;
    const total = Math.ceil(size / DATA);
    const parts = new Map();
    let progress = Date.now();
    let patience = first;
    while (parts.size < total) {
      const before = parts.size;
      await exchange(packet(command, index), bytes => {
        const [cmd, packets, number, head] = bytes;
        const length = Math.min(DATA, size - number * DATA);
        if (cmd !== command || head >> 4 !== index || packets !== total || number >= total || (head & 15) !== length) return null; // a late reply to something else
        parts.set(number, bytes.slice(4, 4 + length));
        return parts.size === total;
      }, patience);
      patience = parts.size > before ? first : longer(patience);
      if (parts.size > before) progress = Date.now();
      else if (Date.now() - progress > giveUp) throw new Error(parts.size ? 'The 2.4G connection is too weak. Move the receiver closer to the keyboard, then try again' : ASLEEP);
    }
    const out = new Uint8Array(BLOCKS[name].size);
    for (const [number, data] of parts) out.set(data, number * DATA);
    if (name === 'palette') out.set([0x5a, 0xa5], PALETTE_MARKER);
    return out;
  }

  async function write(name, data, index) {
    const command = COMMANDS[name];
    const body = name === 'palette' ? data.slice(0, PALETTE_SENT) : data;
    const total = Math.ceil(body.length / DATA);
    if (Date.now() - bufferAt > BUFFER_TRUSTED) buffer = [];
    for (let number = 0; number < total; number++) {
      const part = [...body.slice(number * DATA, (number + 1) * DATA)];
      const at = number * DATA;
      if (number < total - 1 && part.every((b, i) => b === buffer[at + i])) continue;
      const out = packet(command, index, part, total, number);
      let patience = first;
      let accepted = false;
      const start = Date.now();
      while (!accepted) {
        if (Date.now() - start > giveUp) {
          forget();
          throw new Error(ASLEEP);
        }
        // The top bit of the command in the answer means the packet arrived damaged.
        await exchange(out, ([cmd, , echoed]) => {
          if ((cmd & 0x7f) !== command || echoed !== number) return null;
          accepted = cmd === command;
          return true;
        }, patience);
        patience = longer(patience);
      }
      part.forEach((b, i) => { buffer[at + i] = b; });
      bufferAt = Date.now();
    }
  }
  // The next write sends every packet again.
  const forget = () => { buffer = []; };

  // Percent. The keyboard sends a second byte whose meaning is not certain, so it is not used.
  async function battery() {
    const command = 0x0a | READ;
    let level = null;
    const start = Date.now();
    let patience = first;
    while (level === null) {
      if (Date.now() - start > Math.min(3000, giveUp)) throw new Error(ASLEEP);
      await exchange(packet(command, 0), ([cmd, , , head, value]) => {
        if (cmd !== command || !(head & 15) || value > 100) return null;
        level = value;
        return true;
      }, patience);
      patience = longer(patience);
    }
    return level;
  }

  return { read, write, forget, battery, wireless: true };
}
