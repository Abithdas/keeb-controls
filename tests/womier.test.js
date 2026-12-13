import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as p from '../src/womier/protocol.js';
import { createWomier } from '../src/womier/device.js';

const raw = JSON.parse(readFileSync(new URL('./fixtures/womier-read.json', import.meta.url)));
const bytes = name => Uint8Array.from(raw[name].split(',').map(Number));

test('read and write requests carry the documented header', () => {
  const read = p.readRequest('layer', 2);
  assert.equal(read.length, 519);
  assert.deepEqual([...read.slice(0, 7)], [0x83, 2, 0, 1, 0, 0xf8, 0x01]);
  const write = p.writeRequest('config', bytes('config'));
  assert.deepEqual([...write.slice(0, 7)], [0x04, 0, 0, 1, 0, 0x80, 0x00]);
  assert.deepEqual([...write.slice(7, 7 + 128)], [...bytes('config')]);
});

test('only known blocks, full sizes and real layers can be sent', () => {
  assert.throws(() => p.readRequest('boot'), RangeError);
  assert.throws(() => p.writeRequest('config', new Uint8Array(12)), RangeError);
  assert.throws(() => p.writeRequest('layer', new Uint8Array(504), 4), RangeError);
  assert.throws(() => p.writeRequest('config', new Uint8Array(128)), RangeError); // no end marker
});

test('the config block decodes and an unchanged config encodes to the same bytes', () => {
  const c = p.decodeConfig(bytes('config'));
  assert.equal(c.effect, 15);
  assert.ok(c.effects[15].brightness <= 4 && c.effects[15].speed <= 4);
  assert.deepEqual([...p.encodeConfig(bytes('config'), c)], [...bytes('config')]);
  c.effect = 1;
  c.effects[1] = { brightness: 4, speed: 2, colour: 0 };
  const out = p.encodeConfig(bytes('config'), c);
  assert.equal(out[0x0a], 1);
  assert.equal(out[0x39 + 2], 0x20);
  c.effects[1].brightness = 5;
  assert.throws(() => p.encodeConfig(bytes('config'), c), RangeError);
});

test('key layers round-trip and Esc is where the keyboard reported it', () => {
  const layer = p.decodeLayer(bytes('layer0'));
  assert.equal(layer.length, 126);
  assert.deepEqual(layer[p.SLOT.esc], [0, 0, 0, 41]);
  assert.deepEqual([...p.encodeLayer(layer)], [...bytes('layer0')]);
});

test('per-key colours are stored as three planes', () => {
  const next = p.setKeyColour(bytes('perkey'), p.SLOT.esc, [10, 20, 30]);
  assert.deepEqual([next[1], next[127], next[253]], [10, 20, 30]);
  assert.deepEqual(p.keyColour(next, p.SLOT.esc), [10, 20, 30]);
});

// A fake keyboard: feature report 6, holding one block per command.
function fake({ lose = false } = {}) {
  const store = { 0x84: bytes('config'), 0x86: bytes('perkey'), 0x8a: bytes('palette') };
  let asked;
  return {
    store,
    async sendFeatureReport(id, data) {
      assert.equal(id, 6);
      const [cmd, index] = data;
      if (cmd & 0x80) { asked = [cmd, index]; return; }
      asked = [cmd | 0x80, index];
      if (!lose) store[cmd | 0x80] = data.slice(7, 7 + (data[5] | (data[6] << 8)));
    },
    async receiveFeatureReport() {
      const [cmd, index] = asked;
      const body = cmd === 0x83 ? bytes(`layer${index}`) : store[cmd];
      const out = new Uint8Array(520);
      out.set([6, cmd, index, 0, 1, 0, body.length & 255, body.length >> 8]);
      out.set(body, 8);
      return new DataView(out.buffer);
    },
  };
}

test('a write is read back and verified', async () => {
  const kb = fake();
  const womier = createWomier(kb, { delay: async () => {} });
  const config = await womier.read('config');
  config[0x0a] = 1;
  await womier.write('config', config);
  assert.equal(kb.store[0x84][0x0a], 1);
});

test('a write the keyboard did not keep is reported', async () => {
  const womier = createWomier(fake({ lose: true }), { delay: async () => {} });
  const config = await womier.read('config');
  config[0x0a] = 1;
  await assert.rejects(womier.write('config', config), /saved something different/);
});

test('the side light takes its seven fixed colours and refuses number 7, which is black', () => {
  const c = p.decodeConfig(bytes('config'));
  Object.assign(c.side, { mode: 3, colour: 5 });
  assert.deepEqual([...p.encodeConfig(bytes('config'), c).slice(0x12, 0x14)], [3, 5]);
  c.side.colour = 7;
  assert.throws(() => p.encodeConfig(bytes('config'), c), RangeError);
});
