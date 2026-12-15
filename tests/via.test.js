import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOpenFirmware, isOpenFirmware, packet } from '../src/womier/via.js';
import { openWomier } from '../src/womier/device.js';
import { createFakeOpenFirmware } from './fake-open-firmware.js';

test('the open firmware is told apart from the stock cable and the receiver', () => {
  assert.ok(isOpenFirmware(createFakeOpenFirmware()));
  assert.ok(!isOpenFirmware({ vendorId: 0x258a, productId: 0x010c, collections: [{ usagePage: 0xff00, usage: 1 }] }));
  assert.ok(!isOpenFirmware({ vendorId: 0x3554, productId: 0xfa09, collections: [{ usagePage: 0xff60, usage: 0x61 }] }));
});

test('the picker offers the open firmware and it is opened', async () => {
  const kb = createFakeOpenFirmware();
  let filters;
  const raw = await openWomier({ requestDevice: async o => { filters = o.filters; return [kb]; } }, { ask: true });
  assert.equal(raw, kb);
  assert.ok(kb.opened);
  assert.ok(filters.some(f => f.usagePage === 0xff60 && f.usage === 0x61));
});

test('reads every light value and changes the edge light', async () => {
  const kb = createFakeOpenFirmware();
  const lights = createOpenFirmware(kb);
  assert.equal(await lights.protocol(), 12);
  assert.deepEqual(await lights.readLights(), { brightness: 2, effect: 1, speed: 2, edge: 0 });
  await lights.setLight('edge', 1);
  await lights.save();
  assert.equal(kb.values[4], 1);
  assert.equal(kb.saves, 1);
});

test('only light commands are ever sent', async () => {
  const kb = createFakeOpenFirmware();
  const lights = createOpenFirmware(kb);
  await lights.protocol();
  await lights.readLights();
  for (const [name, value] of [['effect', 4], ['brightness', 0], ['speed', 4], ['edge', 2]]) await lights.setLight(name, value);
  await lights.save();
  assert.deepEqual([...new Set(kb.sent.map(p => p[0]))].sort(), [0x01, 0x07, 0x08, 0x09]);
  assert.ok(kb.sent.filter(p => p[0] !== 0x01).every(p => p[1] === 3), 'channel 3 only');
});

test('values outside a setting\'s range are refused before anything is sent', async () => {
  const kb = createFakeOpenFirmware();
  const lights = createOpenFirmware(kb);
  await assert.rejects(lights.setLight('edge', 3), RangeError);
  await assert.rejects(lights.setLight('brightness', -1), RangeError);
  await assert.rejects(lights.setLight('keys', 0), RangeError);
  assert.deepEqual(kb.sent, []);
});

test('a keyboard that does not answer gives an error instead of waiting for ever', async () => {
  const lights = createOpenFirmware(createFakeOpenFirmware({ silent: true }), { timeout: 20 });
  await assert.rejects(lights.protocol(), /did not answer/);
});

test('packets are 32 bytes', () => {
  assert.deepEqual([...packet(8, 3, 4)], [8, 3, 4, ...new Array(29).fill(0)]);
});
