// Reads and writes whole blocks on a WebHID-like device. Every write is read back and compared.
import { REPORT_ID, readRequest, writeRequest, parseReply } from './protocol.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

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

  return {
    read: (name, index = 0) => enqueue(() => readNow(name, index)),
    write: (name, data, index = 0) => enqueue(async () => {
      await raw.sendFeatureReport(REPORT_ID, writeRequest(name, data, index));
      await delay(120);
      const now = await readNow(name, index);
      if (now.some((b, i) => b !== data[i])) throw new Error(`The keyboard saved something different for the ${name} settings`);
    }),
    async readAll() {
      const layers = [];
      for (let l = 0; l < 4; l++) layers.push(await this.read('layer', l));
      return { config: await this.read('config'), layers, perkey: await this.read('perkey'), palette: await this.read('palette') };
    },
  };
}
