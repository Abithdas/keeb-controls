import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createController, readState } from '../src/app.js';
import { createHistory } from '../src/history.js';
import { hexToHsv, hsvToHex } from '../src/color.js';

const state = (brightness, red = 0) => ({
  effect: { type: 1, reserved: 0, mode: 1, brightness, speed: 2, direction: 1, color: 1, colorIndex: 0, h: 0, s: 255, v: 255 },
  keys: Array.from({ length: 75 }, () => [red, 0, 0]),
});

// Stand-in for the hardware edge: records report counts and can be told to fail.
function fakeDevice() {
  const device = {
    sent: [],
    fail: false,
    answer: null,
    async send(reports) {
      await new Promise(r => setTimeout(r, 1));
      if (device.fail) throw new Error('write failed');
      device.sent.push(reports);
      return device.answer ?? reports;
    },
  };
  return device;
}
const setup = (initial = state(1)) => {
  const device = fakeDevice();
  const history = createHistory(initial);
  return { device, history, c: createController({ device, history }) };
};
const brightnessSent = reports => reports.at(-1)[8];

test('a failed write leaves history unchanged', async () => {
  const { device, history, c } = setup();
  await c.apply(state(2));
  device.fail = true;
  await assert.rejects(c.apply(state(3)), /write failed/);
  await assert.rejects(c.undo(), /write failed/);
  assert.equal(history.current.effect.brightness, 2);
  assert.equal(history.canUndo, true);
  assert.equal(history.canRedo, false);
});

test('edits show at once and those made while the keyboard is busy become one write', async () => {
  const { device, history, c } = setup();
  const first = c.apply(state(2));
  await new Promise(r => setTimeout(r, 0)); // the first write is under way
  const rest = [c.apply(state(3)), c.apply(state(4)), c.undo()];
  assert.equal(c.shown.current.effect.brightness, 3);
  assert.equal(c.shown.canRedo, true);
  assert.equal(c.saving, true);
  assert.equal(history.current.effect.brightness, 1); // nothing is accepted yet
  await Promise.all([first, ...rest]);
  assert.deepEqual(device.sent.map(brightnessSent), [2, 3]);
  assert.equal(c.saving, false);
  assert.equal(history.current.effect.brightness, 3);
  await c.undo();
  await c.undo();
  assert.equal(history.current.effect.brightness, 1); // each edit is still its own step
});

test('an edit and its undo made together leave the keyboard alone', async () => {
  const { device, history, c } = setup();
  await Promise.all([c.apply(state(2)), c.undo()]);
  assert.equal(device.sent.length, 0);
  assert.equal(history.canRedo, true);
});

test('one bad edit does not take the others with it, and a failed write shows the truth again', async () => {
  const { device, c } = setup();
  const bad = c.apply(() => { throw new RangeError('no'); });
  const good = c.apply(state(2));
  await assert.rejects(bad, /no/);
  await good;
  assert.equal(c.shown.current.effect.brightness, 2);
  device.fail = true;
  const lost = c.apply(state(4));
  assert.equal(c.shown.current.effect.brightness, 4);
  await assert.rejects(lost, /write failed/);
  assert.equal(c.shown.current.effect.brightness, 2);
});

test('a change function sees the state after earlier writes', async () => {
  const { history, c } = setup();
  const dimmer = s => { s.effect.speed = 4; return s; };
  await Promise.all([c.apply(state(3)), c.apply(dimmer)]);
  assert.equal(history.current.effect.brightness, 3);
  assert.equal(history.current.effect.speed, 4);
});

test('a failed write does not block the next one', async () => {
  const { device, history, c } = setup();
  device.fail = true;
  await assert.rejects(c.apply(state(2)));
  device.fail = false;
  await c.apply(state(3));
  assert.equal(history.current.effect.brightness, 3);
});

test('after a failure every key colour is rewritten', async () => {
  const { device, c } = setup();
  device.fail = true;
  await assert.rejects(c.apply(state(1, 9)));
  device.fail = false;
  await c.apply(state(2));
  assert.equal(device.sent.at(-1).length, 6);
});

test('applying the current state adds no undo step', async () => {
  const { device, history, c } = setup();
  await c.apply(state(1));
  assert.equal(history.canUndo, false);
  assert.equal(device.sent.length, 0);
});

test('restore original is one undoable step', async () => {
  const { history, c } = setup();
  await c.apply(state(2));
  await c.apply(state(3));
  await c.restoreOriginal();
  assert.equal(history.current.effect.brightness, 1);
  await c.undo();
  assert.equal(history.current.effect.brightness, 3);
});

test('restore original rejects without a snapshot', async () => {
  const { c } = setup(null);
  await assert.rejects(c.restoreOriginal(), /no original/i);
});

test('refresh records a change made on the keyboard', async () => {
  const { device, history, c } = setup();
  const light = new Uint8Array(64);
  light.set([0xaa, 10, 11, 0, 0, 1, 0, 2, 4, 2, 1, 1, 0, 0, 255, 255]);
  device.answer = [light, ...Array.from({ length: 5 }, () => new Uint8Array(64))];
  await c.refresh();
  assert.equal(history.current.effect.brightness, 4);
  assert.equal(history.canUndo, true);
});

test('colour conversion matches the keyboard scale', () => {
  assert.deepEqual(hexToHsv('#ff0000'), { h: 0, s: 255, v: 255 });
  assert.deepEqual(hexToHsv('#00ff00'), { h: 85, s: 255, v: 255 });
  assert.deepEqual(hexToHsv('#0000ff'), { h: 170, s: 255, v: 255 });
  assert.deepEqual(hexToHsv('#ffffff'), { h: 0, s: 0, v: 255 });
  assert.equal(hsvToHex({ h: 85, s: 255, v: 255 }), '#00ff00');
  assert.equal(hsvToHex({ h: 0, s: 0, v: 0 }), '#000000');
});

const lightReply = brightness => {
  const r = new Uint8Array(64);
  r.set([0xaa, 10, 11, 0, 0, 1, 0, 1, brightness, 2, 1, 1, 0, 0, 255, 255]);
  return r;
};
const readReply = brightness => [lightReply(brightness), ...Array.from({ length: 5 }, () => new Uint8Array(64))];

test('a profile without key colours keeps the current ones', async () => {
  const { history, c } = setup(state(1, 9));
  await c.apply({ effect: state(3).effect });
  assert.deepEqual(history.current.keys, state(1, 9).keys);
});

test('field order and a missing reserved byte add no undo step or lose redo', async () => {
  const { device, history, c } = setup(state(1));
  const { reserved, ...effect } = state(4).effect;
  await c.apply({ keys: state(1).keys, effect: Object.fromEntries(Object.entries(effect).reverse()) });
  await c.apply(state(2));
  await c.undo();
  device.answer = readReply(4);
  await c.refresh();
  assert.equal(history.canRedo, true);
});

test('reads that disagree are rejected', async () => {
  const device = fakeDevice();
  let n = 0;
  device.send = async () => readReply(n++ % 2);
  await assert.rejects(readState(device), /Close the official Lethal Black app/);
});

import { fakeKeyboard, entry } from './helpers.js';

async function keymapSetup(options) {
  const kb = fakeKeyboard(options);
  const initial = await readState(kb.device, { keymap: true });
  const history = createHistory(initial);
  return { kb, history, c: createController({ device: kb.device, history }) };
}

test('a key change writes one key and reads it back', async () => {
  const { kb, history, c } = await keymapSetup();
  kb.sent.length = 0;
  await c.apply(s => { const n = structuredClone(s); n.keymap[1][14] = entry(48, 205, 0); return n; });
  assert.deepEqual(kb.keymap[1][14], [48, 205, 0, 0]);
  assert.equal(kb.sent.filter(r => r[1] === 0x10).length, 1);
  assert.equal(history.canUndo, true);
});

test('a keyboard that saves something else is reported and history shows the truth', async () => {
  const { kb, history, c } = await keymapSetup({ corruptKeys: true });
  await assert.rejects(
    c.apply(s => { const n = structuredClone(s); n.keymap[1][14] = entry(48, 205, 0); return n; }),
    /saved something different for .* on layer 1/);
  assert.deepEqual(Object.values(history.current.keymap[1][14]), kb.keymap[1][14]);
});

import { readFullState } from '../src/backup.js';

async function macroSetup(options) {
  const kb = fakeKeyboard(options);
  const history = createHistory(await readFullState(kb.device));
  return { kb, history, c: createController({ device: kb.device, history }) };
}
const withMacro = s => {
  const n = structuredClone(s);
  n.macros[2] = { events: [{ type: 2, code: 4, down: true, delay: 0 }, { type: 2, code: 4, down: false, delay: 30 }] };
  return n;
};

test('the full read includes sixteen empty macros from an erased area', async () => {
  const { history } = await macroSetup();
  assert.equal(history.current.macros.length, 16);
  assert.ok(history.current.macros.every(m => m.events.length === 0));
});

test('a macro is written, read back and can be undone', async () => {
  const { kb, history, c } = await macroSetup();
  await c.apply(withMacro);
  assert.deepEqual(kb.macroArea.slice(64, 72), [0, 0, 66, 4, 30, 0, 130, 4]);
  assert.equal(history.current.macros[2].events.length, 2);
  await c.undo();
  assert.deepEqual(history.current.macros[2], { events: [] });
  assert.deepEqual(kb.macroArea.slice(4, 6), [255, 255]); // the table no longer points at the macro
});

test('an unchanged macro set writes nothing', async () => {
  const { kb, c } = await macroSetup();
  await c.apply(withMacro);
  kb.sent.length = 0;
  await c.apply(withMacro);
  assert.equal(kb.sent.length, 0);
});

test('a macro the keyboard saves wrongly is reported and history shows the truth', async () => {
  const { history, c } = await macroSetup({ corruptMacros: 'event' });
  await assert.rejects(c.apply(withMacro), /saved something different in macro 2/);
  assert.equal(history.current.macros[2].events[0].delay, 1); // the byte the keyboard really holds
});

test('a macro table the keyboard saves unreadably is reported', async () => {
  const { c } = await macroSetup({ corruptMacros: 'table' });
  await assert.rejects(c.apply(withMacro), /cannot read/);
});

test('an unreadable macro area leaves macros out without blocking the rest', async () => {
  const kb = fakeKeyboard();
  kb.macroArea[0] = 255; kb.macroArea[1] = 15; // offset 4095 is not on an event boundary
  const state = await readFullState(kb.device);
  assert.equal(state.macros, undefined);
  assert.equal(state.keymap.length, 2);
});

test('the full read includes the sleep time', async () => {
  const kb = fakeKeyboard();
  assert.equal((await readFullState(kb.device)).sleep, 45);
});

test('a sleep change is written, read back and undone', async () => {
  const kb = fakeKeyboard();
  const history = createHistory(await readFullState(kb.device));
  const c = createController({ device: kb.device, history });
  await c.apply(s => ({ ...s, sleep: 300 }));
  assert.equal(kb.sleep, 300);
  await c.undo();
  assert.equal(kb.sleep, 45);
});

test('a sleep time the keyboard stores wrongly is reported', async () => {
  const kb = fakeKeyboard({ corruptSleep: true });
  const history = createHistory(await readFullState(kb.device));
  const c = createController({ device: kb.device, history });
  await assert.rejects(c.apply(s => ({ ...s, sleep: 300 })), /different sleep time \(301 seconds\)/);
  assert.equal(history.current.sleep, 301);
});

test('a sleep value that cannot fit in two bytes is never sent', async () => {
  const kb = fakeKeyboard();
  const history = createHistory(await readFullState(kb.device));
  const c = createController({ device: kb.device, history });
  kb.sent.length = 0;
  await assert.rejects(c.apply(s => ({ ...s, sleep: 70000 })), RangeError);
  assert.equal(kb.sent.length, 0);
});

test('factory reset sends nothing unless RESET is typed and a backup exists', async () => {
  const kb = fakeKeyboard();
  const history = createHistory(await readFullState(kb.device));
  const c = createController({ device: kb.device, history, backupRequired: true });
  await assert.rejects(c.factoryReset('RESET'), /Take a backup first/);
  c.markBackedUp();
  for (const text of ['reset', 'RESET ', '', undefined]) await assert.rejects(c.factoryReset(text), /Type RESET/);
  assert.equal(kb.resets, 0);
  await c.factoryReset('RESET');
  assert.equal(kb.resets, 1);
  assert.deepEqual(kb.sent.filter(r => r[1] === 0x0f).map(r => r[2]), [255]);
});

test('after a factory reset the next change rewrites everything', async () => {
  const kb = fakeKeyboard();
  const history = createHistory(await readFullState(kb.device));
  const c = createController({ device: kb.device, history });
  await c.factoryReset('RESET');
  kb.sent.length = 0;
  await c.apply(s => ({ ...s, sleep: 300 }));
  assert.ok(kb.sent.some(r => r[1] === 0x12)); // key colours were sent again
});

import { valueToPercent, percentToValue } from '../src/color.js';

test('percent brightness maps to the value byte and back', () => {
  assert.equal(percentToValue(100), 255);
  assert.equal(percentToValue(1), 3);
  assert.equal(percentToValue(0), 3); // never fully black from the slider
  assert.equal(valueToPercent(255), 100);
  assert.equal(valueToPercent(0), 1);
  for (let p = 1; p <= 100; p++) assert.equal(valueToPercent(percentToValue(p)), p, `percent ${p}`);
});

import { keysPercent, scaleKeys } from '../src/color.js';
test('custom key brightness scales every key and keeps the colours in proportion', () => {
  const keys = [[255, 0, 0], [0, 128, 0], [0, 0, 0]];
  assert.equal(keysPercent(keys), 100);
  const half = scaleKeys(keys, 50);
  assert.deepEqual(half, [[128, 0, 0], [0, 64, 0], [0, 0, 0]]);
  assert.equal(keysPercent(half), 50);
  assert.deepEqual(scaleKeys(half, 100), [[255, 0, 0], [0, 128, 0], [0, 0, 0]]);
  assert.deepEqual(scaleKeys([[0, 0, 0]], 50), [[0, 0, 0]]); // nothing to scale
  assert.equal(keysPercent([[0, 0, 0]]), 100);
});

test('key brightness ignores slots that are not drawn on the board', () => {
  const keys = [[100, 0, 0], [0, 50, 0], [255, 255, 255]]; // slot 2 is not drawn
  assert.equal(keysPercent(keys, [0, 1]), valueToPercent(100));
  const scaled = scaleKeys(keys, 100, [0, 1]);
  assert.deepEqual(scaled[2], [255, 255, 255]);
  assert.equal(scaled[0][0], 255);
});
