import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFakeWomier } from '../spike/fake-womier.js';
import { openWomier, createWomier } from '../src/womier/device.js';

// Runs the desktop bridge with stand-in Rust commands backed by the fake keyboard.
function bridge({ rogue = false, womier = true } = {}) {
  const fake = createFakeWomier();
  const commands = {
    hid_present: () => rogue,
    womier_present: () => womier,
    womier_open: () => {},
    womier_send: ({ data }) => fake.sendFeatureReport(6, Uint8Array.from(data)),
    womier_receive: async () => [...new Uint8Array((await fake.receiveFeatureReport()).buffer)],
  };
  const window = { __TAURI__: { core: { invoke: async (name, args) => commands[name](args) }, event: { listen() {} } } };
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

test('the desktop bridge offers only the keyboard a page asked for', async () => {
  const { hid } = bridge({ rogue: true });
  assert.equal((await hid.getDevices()).length, 2);
  assert.deepEqual((await hid.requestDevice({ filters: [{ vendorId: 0x35ae }] })).map(d => d.productId), [0x02a4]);
});
