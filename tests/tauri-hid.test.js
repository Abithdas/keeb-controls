import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFakeWomier, createFakeReceiver } from '../spike/fake-womier.js';
import { openWomier, createWomier } from '../src/womier/device.js';
import { isOpenFirmware, createOpenFirmware } from '../src/womier/via.js';
import { createFakeOpenFirmware } from './fake-open-firmware.js';

// Runs the desktop bridge with stand-in Rust commands backed by the fake keyboard.
function bridge({ rogue = false, womier = true, receiver = false, open = false } = {}) {
  const fake = createFakeWomier();
  const radio = createFakeReceiver({ keyboard: fake });
  const listeners = {};
  radio.addEventListener('inputreport', e => listeners['hid-input-1']({ payload: [...new Uint8Array(e.data.buffer)] }));
  const via = createFakeOpenFirmware();
  via.addEventListener('inputreport', e => listeners['hid-input-2']({ payload: [...new Uint8Array(e.data.buffer)] }));
  const commands = {
    hid_present: ({ n }) => [rogue, receiver, open][n],
    hid_open: () => {},
    hid_write: ({ n, data }) => (n === 2 ? via.sendReport(0, Uint8Array.from(data)) : (assert.equal(n, 1), radio.sendReport(0x13, Uint8Array.from(data)))),
    womier_present: () => womier,
    womier_open: () => {},
    womier_send: ({ data }) => fake.sendFeatureReport(6, Uint8Array.from(data)),
    womier_receive: async () => [...new Uint8Array((await fake.receiveFeatureReport()).buffer)],
  };
  const window = Object.assign(new EventTarget(), { __TAURI__: { core: { invoke: async (name, args) => commands[name](args) }, event: { listen: async (name, f) => { listeners[name] = f; return () => { delete listeners[name]; }; } } } });
  const navigator = {};
  new Function('window', 'navigator', 'setInterval', readFileSync(new URL('../src/tauri-hid.js', import.meta.url), 'utf8'))(window, navigator, () => {});
  return { hid: navigator.hid, fake, via, window, listeners };
}

test('the desktop bridge reads and writes the Womier', async () => {
  const { hid, fake } = bridge();
  const womier = createWomier(await openWomier(hid, { ask: true }), { delay: async () => {} });
  const config = await womier.read('config');
  config[0x0a] = 1;
  await womier.write('config', config);
  assert.equal(fake.store['84:0'][0x0a], 1);
});

test('the desktop bridge reaches the Womier through its receiver when there is no cable', async () => {
  const { hid, fake } = bridge({ womier: false, receiver: true });
  const raw = await openWomier(hid, { ask: true });
  assert.equal(raw.productId, 0xfa09);
  const womier = createWomier(raw, { delay: async () => {} });
  const config = await womier.read('config');
  config[0x0a] = 2;
  await womier.write('config', config);
  assert.equal(fake.store['84:0'][0x0a], 2);
});

test('the desktop bridge offers only the keyboard a page asked for', async () => {
  const { hid } = bridge({ rogue: true });
  assert.equal((await hid.getDevices()).length, 2);
  assert.deepEqual((await hid.requestDevice({ filters: [{ vendorId: 0x35ae }] })).map(d => d.productId), [0x02a4]);
});

test('a page that closes takes its listeners away, so they are not called for every packet', async () => {
  const { window, listeners } = bridge();
  assert.equal(Object.keys(listeners).length, 6);
  window.dispatchEvent(new Event('pagehide'));
  await new Promise(resolve => setTimeout(resolve));
  assert.deepEqual(Object.keys(listeners), []);
});

test('the desktop bridge reaches the open firmware on VIA\'s channel and changes the edge light', async () => {
  const { hid, via } = bridge({ womier: false, open: true });
  const raw = await openWomier(hid, { ask: true });
  assert.ok(isOpenFirmware(raw));
  await raw.open();
  const lights = createOpenFirmware(raw);
  assert.equal(await lights.protocol(), 0x000c);
  await lights.setLight('edge', 1);
  assert.equal(via.values[4], 1);
});
