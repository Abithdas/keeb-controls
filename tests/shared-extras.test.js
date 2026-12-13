import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAutomation, isNight, readOptions } from '../src/automation.js';
import { readGestures, gestureList } from '../src/gestures.js';
import { textEvents } from '../src/text-macro.js';
import { toCode, fromCode } from '../src/share.js';
import { isNewer, newerVersion } from '../src/update.js';
import { THEMES } from '../src/themes.js';
import { KEYS } from '../src/womier/keyboard.js';
import { encodeMacros, decodeMacros } from '../src/womier/macros.js';
import { encodeMacros as encodeRogue } from '../src/macros.js';

function setup({ rules = [], night, stored = {} } = {}) {
  const items = { a: JSON.stringify({ rules, night }), ...stored };
  const store = { getItem: k => items[k] ?? null, setItem: (k, v) => { items[k] = v; }, removeItem: k => { delete items[k]; } };
  const world = { front: 'chrome.exe', time: '12:00', light: 'own', writes: [], ready: true, fail: false };
  const make = () => createAutomation({
    store, name: 'a',
    frontApp: async () => world.front,
    clock: () => new Date(`2026-01-01T${world.time}:00`),
    host: {
      ready: () => world.ready,
      profiles: () => ({ Game: 'game-light', Work: 'work-light' }),
      lighting: () => world.light,
      apply: async light => { if (world.fail) throw new Error('asleep'); world.light = light; world.writes.push(light); },
      night: (light, mode) => `${light}+${mode}`,
    },
  });
  const ticks = async (automation, n) => { for (let i = 0; i < n; i++) await automation.tick(); };
  return { world, items, make, ticks };
}

test('without rules nothing is ever written', async () => {
  const { world, make, ticks } = setup();
  await ticks(make(), 10);
  assert.deepEqual(world.writes, []);
});

test('an app switches the lighting once, and leaving it brings the own lighting back', async () => {
  const { world, items, make, ticks } = setup({ rules: [{ app: 'game.exe', profile: 'Game' }] });
  const automation = make();
  await ticks(automation, 5);
  world.front = 'game.exe';
  await ticks(automation, 1);
  assert.deepEqual(world.writes, []); // only passing over a window
  await ticks(automation, 20);
  assert.deepEqual(world.writes, ['game-light']);
  world.front = 'keeb-controls.exe'; // looking at this app keeps the game's lighting
  await ticks(automation, 5);
  world.front = 'chrome.exe';
  await ticks(automation, 5);
  assert.deepEqual(world.writes, ['game-light', 'own']);
  assert.equal(items['a.active'], undefined);
});

test('the own lighting survives closing the app in the middle of a game', async () => {
  const { world, make, ticks } = setup({ rules: [{ app: 'game.exe', profile: 'Game' }] });
  world.front = 'game.exe';
  await ticks(make(), 3);
  world.front = 'chrome.exe';
  await ticks(make(), 3);
  assert.deepEqual(world.writes, ['game-light', 'own']);
});

test('night wins over an app and starts from the own lighting', async () => {
  const { world, make, ticks } = setup({ rules: [{ app: 'game.exe', profile: 'Game' }], night: { mode: 'dim', from: '22:00', to: '07:00' } });
  const automation = make();
  world.front = 'game.exe';
  await ticks(automation, 3);
  world.time = '23:30';
  await ticks(automation, 3);
  world.time = '07:00';
  await ticks(automation, 3);
  assert.deepEqual(world.writes, ['game-light', 'own+dim', 'game-light']);
});

test('a keyboard that does not answer is tried again later, not every second', async () => {
  const { world, make, ticks } = setup({ rules: [{ app: 'game.exe', profile: 'Game' }] });
  const automation = make();
  world.front = 'game.exe';
  world.fail = true;
  await ticks(automation, 2);
  world.fail = false;
  await ticks(automation, 20);
  assert.deepEqual(world.writes, []);
  await ticks(automation, 20);
  assert.deepEqual(world.writes, ['game-light']);
});

test('a rule for a deleted profile and damaged settings do nothing', async () => {
  const { world, make, ticks } = setup({ rules: [{ app: 'chrome.exe', profile: 'Gone' }, 5, null], night: { mode: 'x', from: '99:00' } });
  await ticks(make(), 5);
  assert.deepEqual(world.writes, []);
  assert.deepEqual(readOptions(null), { rules: [], night: { mode: '', from: '22:00', to: '07:00' } });
});

test('night may cross midnight or not', () => {
  const over = { from: '22:00', to: '07:00' };
  assert.deepEqual([21 * 60, 22 * 60, 0, 419, 420].map(m => isNight(over, m)), [false, true, true, true, false]);
  const inside = { from: '01:00', to: '05:00' };
  assert.deepEqual([0, 60, 299, 300].map(m => isNight(inside, m)), [false, true, true, false]);
});

test('gestures from version 1.0.0 keep working, unknown ones are dropped', () => {
  assert.deepEqual(gestureList(readGestures(['seek', 'taps'])), ['shift=seek', 'double=next', 'triple=previous']);
  assert.deepEqual(gestureList(readGestures({ ctrl: 'zoom', double: 'open:C:\\a.exe', triple: 'open:C:\\a.bat', shift: 'next' })), ['ctrl=zoom', 'double=open:C:\\a.exe']);
  assert.deepEqual(gestureList(readGestures(null)), []);
});

test('text becomes key presses, holding Shift only while it is needed', () => {
  const keys = textEvents('aBC!\n').map(e => `${e.down ? '+' : '-'}${e.code}`);
  assert.deepEqual(keys, ['+4', '-4', '+225', '+5', '-5', '+6', '-6', '+30', '-30', '-225', '+40', '-40']);
  assert.throws(() => textEvents('é'), RangeError);
  assert.deepEqual(textEvents(''), []);
  const all = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');
  assert.ok(textEvents(all).every(e => Number.isInteger(e.code)));
});

test('both keyboards can store typed text', () => {
  const events = textEvents('me@example.com');
  const womier = Array.from({ length: 16 }, (_, n) => ({ name: `M${n}`, events: n ? [] : events }));
  assert.deepEqual(decodeMacros(encodeMacros(womier))[0].events, events);
  assert.ok(encodeRogue(womier.map(({ events: e }) => ({ events: e }))));
});

test('a lighting code comes back the same, and bad codes are refused', async () => {
  const text = JSON.stringify({ name: 'Ocean ✨', list: Array(300).fill(7) });
  const code = await toCode('womier-l65', text);
  assert.ok(code.length < 120, `${code.length}`);
  assert.equal(await fromCode('womier-l65', ` ${code.slice(0, 30)}\n${code.slice(30)} `), text);
  await assert.rejects(fromCode('rogue65', code), /other keyboard/);
  await assert.rejects(fromCode('womier-l65', 'hello'), /not a lighting code/);
  await assert.rejects(fromCode('womier-l65', code.slice(0, -6)), /damaged/);
  await assert.rejects(fromCode('womier-l65', await toCode('womier-l65', 'x'.repeat(300_000))), /damaged/); // a tiny code that unpacks to something huge
});

test('only a higher version counts as new', async () => {
  assert.deepEqual(['v1.1.0', 'v1.0.1', 'v2.0.0', 'v1.0.0', 'v0.9.9', 'nightly', undefined].map(v => isNewer(v, '1.0.0')), [true, true, true, false, false, false, false]);
  const reply = tag => async () => ({ ok: true, json: async () => ({ tag_name: tag }) });
  assert.equal(await newerVersion('1.0.0', reply('v1.2.0')), 'v1.2.0');
  assert.equal(await newerVersion('1.2.0', reply('v1.2.0')), null);
  await assert.rejects(newerVersion('1.0.0', async () => ({ ok: false })));
});

test('every theme gives every key a valid colour', () => {
  for (const theme of THEMES) {
    for (const key of KEYS) {
      const rgb = theme.colour(key);
      assert.ok(rgb.length === 3 && rgb.every(c => Number.isInteger(c) && c >= 0 && c <= 255), `${theme.name} ${key.label}`);
    }
  }
});
