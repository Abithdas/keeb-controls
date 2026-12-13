import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planRemap, FN_SLOT, filterCatalog, withEntry } from '../src/ui-remap.js';
import { fakeKeyboard, entry } from './helpers.js';
import { readFullState } from '../src/backup.js';

const stateOf = () => readFullState(fakeKeyboard().device);

test('a normal remap has no warnings', async () => {
  assert.deepEqual(planRemap(await stateOf(), 0, 20, entry(32, 0, 5)).warnings, []);
});

test('changing the Fn key warns, on either layer', async () => {
  const s = await stateOf();
  for (const layer of [0, 1]) {
    const { warnings } = planRemap(s, layer, FN_SLOT, entry(32, 0, 4));
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /Fn/);
  }
});

test('changing a protected entry warns and names the slot', async () => {
  const s = await stateOf();
  s.keymap[1][63] = entry(19, 0, 0);
  assert.match(planRemap(s, 1, 63, entry(32, 0, 4)).warnings[0], /63/);
});

test('removing the last standard key from layer 0 warns', async () => {
  const s = await stateOf();
  s.keymap[0] = s.keymap[0].map((e, i) => (i === 0 ? e : entry(48, 205, 0)));
  s.keymap[0][0] = entry(32, 0, 4);
  assert.match(planRemap(s, 0, 0, entry(48, 205, 0)).warnings.join(' '), /standard key/);
});

test('withEntry copies the state and changes one slot', async () => {
  const s = await stateOf();
  const n = withEntry(s, 1, 14, entry(48, 205, 0));
  assert.deepEqual(n.keymap[1][14], entry(48, 205, 0));
  assert.notDeepEqual(s.keymap[1][14], n.keymap[1][14]);
});

test('the picker search matches names, ignores case and never offers type 19', () => {
  const all = filterCatalog('');
  assert.ok(all.every(g => g.keycodes.every(k => k.type !== 19)));
  const names = all.flatMap(g => g.keycodes.map(k => k.name));
  assert.ok(names.every(name => name.trim()));
  assert.equal(names.filter(name => name === 'No key').length, 1);
  const hits = filterCatalog('play').flatMap(g => g.keycodes);
  assert.ok(hits.length > 0 && hits.every(k => k.name.toLowerCase().includes('play')));
});

import { withLayer, changedSlots } from '../src/ui-remap.js';
test('resetting a layer restores only that layer to the backup', () => {
  const e = (v) => ({ type: 32, value1: 0, value2: v, value3: 0 });
  const saved = { keymap: [[e(1), e(2), e(3)], [e(4), e(5), e(6)]] };
  const now = { keymap: [[e(1), e(9), e(9)], [e(4), e(8), e(6)]] };
  assert.deepEqual(changedSlots(now, saved, 0), [1, 2]);
  assert.deepEqual(changedSlots(now, saved, 1), [1]);
  assert.deepEqual(changedSlots(now, null, 0), []);
  const next = withLayer(now, saved, 0);
  assert.deepEqual(next.keymap[0], saved.keymap[0]);
  assert.deepEqual(next.keymap[1], now.keymap[1]);
  assert.notEqual(next, now);
});

import { FACTORY_KEYMAP } from '../src/factory-keymap.js';
import { validateStoredEntry } from '../src/keymap.js';
test('the factory key map is two full layers of valid entries with Fn on slot 71', () => {
  assert.equal(FACTORY_KEYMAP.length, 2);
  for (const layer of FACTORY_KEYMAP) { assert.equal(layer.length, 75); layer.forEach(validateStoredEntry); }
  assert.deepEqual(FACTORY_KEYMAP[0][71], { type: 32, value1: 0, value2: 255, value3: 0 });
  const edited = structuredClone({ keymap: FACTORY_KEYMAP });
  edited.keymap[1][5] = { type: 48, value1: 205, value2: 0, value3: 0 };
  assert.deepEqual(changedSlots(edited, { keymap: FACTORY_KEYMAP }, 1), [5]);
  assert.deepEqual(withLayer(edited, { keymap: FACTORY_KEYMAP }, 1).keymap[1], FACTORY_KEYMAP[1]);
});
