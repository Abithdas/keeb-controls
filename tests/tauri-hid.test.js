import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFakeWomier, createFakeReceiver } from '../spike/fake-womier.js';
import { openWomier, createWomier } from '../src/womier/device.js';

// Runs the desktop bridge with stand-in Rust commands backed by the fake keyboard.
function bridge({ rogue = false, womier = true, receiver = false } = {}) {
  const fake = createFakeWomier();
  const radio = createFakeReceiver({ keyboard: fake });
  const listeners = {};
  radio.addEventListener('inputreport', e => listeners['hid-input-1']({ payload: [...new Uint8Array(e.data.buffer)] }));
  const commands = {
    hid_present: ({ n }) => (n === 0 ? rogue : receiver),
    hid_open: () => {},
    hid_write: ({ n, data }) => { assert.equal(n, 1); return radio.sendReport(0x13, Uint8Array.from(data)); },
    womier_present: () => womier,
    womier_open: () => {},
    womier_send: ({ data }) => fake.sendFeatureReport(6, Uint8Array.from(data)),
    womier_receive: async () => [...new Uint8Array((await fake.receiveFeatureReport()).buffer)],
  };
  const window = { __TAURI__: { core: { invoke: async (name, args) => commands[name](args) }, event: { listen: (name, f) => { listeners[name] = f; } } } };
  const navigator = {};
  new Function('window', 'navigator', 'setInterval', readFileSync(new URL('../src/tauri-hid.js', import.meta.url), 'utf8'))(window, navigator, () => {});
  return { hid: navigator.hid, fake };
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
