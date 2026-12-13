import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeWomier, createFakeReceiver } from '../spike/fake-womier.js';
import { createWomier, openWomier } from '../src/womier/device.js';
import { createHistory } from '../src/history.js';
import * as app from '../src/womier/app.js';
import { decodeConfig, factoryLighting, setPaletteColour } from '../src/womier/protocol.js';
import { MACRO_BYTES, decodeMacros, encodeMacros, macroUsedBytes } from '../src/womier/macros.js';
import { packet } from '../src/womier/wireless.js';
import { KEYS, FN_SLOT, FACTORY_LAYERS } from '../src/womier/keyboard.js';
import { catalog, describe, isSpecial } from '../src/womier/keys.js';

const quick = { delay: async () => {}, waits: { first: 30, gap: 15, giveUp: 200 } };
async function connected() {
  const raw = createFakeWomier();
  const womier = createWomier(raw, quick);
  const history = createHistory(await app.readState(womier));
  return { raw, womier, history, controller: app.createWomierController({ womier, history }) };
}
const key = code => [{ type: 2, code, down: true, delay: 20 }, { type: 2, code, down: false, delay: 70000 }];

test('the factory layers are what the real keyboard reported', async () => {
  const { history } = await connected();
  assert.deepEqual(history.current.layers, FACTORY_LAYERS);
  assert.equal(new Set(KEYS.map(k => k.slot)).size, 67);
});

test('a change writes only its own block, then the settings block, and undo puts every byte back', async () => {
  const { raw, controller, history } = await connected();
  const start = raw.dump();
  await controller.apply(s => { s.layers[0][7] = [0, 1, 0, 6]; });
  assert.deepEqual(raw.writes, ['3:0', '4:0']);
  assert.notDeepEqual(raw.dump(), start);
  await controller.undo();
  assert.deepEqual(raw.dump(), start);
  assert.equal(history.canRedo, true);
});

test('a settings change made on the keyboard itself is kept and can be undone', async () => {
  const { raw, controller, history } = await connected();
  raw.store['84:0'][0x18] = 9;
  await controller.apply(s => app.editConfig(s, c => { c.effect = 1; }));
  assert.equal(decodeConfig(history.current.config).sleepHalfMinutes, 9);
  await controller.undo();
  assert.equal(raw.store['84:0'][0x18], 9);
});

test('the Fn key is protected and a failed write is retried in full', async () => {
  const { raw, controller, history } = await connected();
  await assert.rejects(controller.apply(s => { s.layers[0][FN_SLOT] = [0, 0, 0, 4]; }), /Fn key/);
  assert.equal(raw.writes.length, 0);
  raw.lose = true;
  await assert.rejects(controller.apply(s => app.editConfig(s, c => { c.effect = 2; })), /saved something different/);
  assert.equal(history.canUndo, false);
  raw.lose = false;
  await controller.apply(s => app.editConfig(s, c => { c.effect = 2; }));
  assert.equal(raw.writes.filter(w => w.startsWith('3:')).length, 4);
  assert.equal(raw.store['84:0'][0x0a], 2);
});

test('edits made while the keyboard is busy are saved with one write and undone one by one', async () => {
  const { raw, controller, history } = await connected();
  const start = raw.dump();
  const effect = id => controller.apply(s => app.editConfig(s, c => { c.effect = id; }));
  const first = effect(1);
  await new Promise(r => setTimeout(r, 0));
  const rest = [effect(2), effect(3), effect(4)];
  assert.equal(decodeConfig(controller.shown.current.config).effect, 4);
  await Promise.all([first, ...rest]);
  assert.ok(raw.writes.length <= 2, raw.writes.join());
  assert.equal(raw.store['84:0'][0x0a], 4);
  await controller.undo();
  assert.equal(decodeConfig(history.current.config).effect, 3);
  await Promise.all([controller.undo(), controller.undo(), controller.undo()]);
  assert.deepEqual(raw.dump(), start);
});

test('macros use the official layout: table, name, 4-byte events', () => {
  const macros = decodeMacros(new Uint8Array(MACRO_BYTES));
  macros[1].events = [{ type: 2, code: 225, down: true, delay: 0 }, ...key(4), { type: 1, code: 2, down: false, delay: 1 }, { type: 3, code: 255, down: false, delay: 0 }];
  const bytes = encodeMacros(macros);
  assert.deepEqual([...bytes.slice(0, 8)], [8, 0, 5, 0, 13, 0, 25, 0]);
  assert.deepEqual([...bytes.slice(13, 18)], [4, 77, 0, 49, 0]);
  assert.deepEqual([...bytes.slice(18, 38)], [0x10, 0, 0, 225, 0, 0, 20, 4, 0x81, 0x11, 0x70, 4, 0xa0, 0, 1, 2, 0x50, 0, 0, 255]);
  assert.equal(macroUsedBytes(macros), 38);
  assert.deepEqual(decodeMacros(bytes), macros);
  macros[0].events = Array.from({ length: 600 }, () => key(4)[0]);
  assert.throws(() => encodeMacros(macros), /too big/);
  assert.throws(() => decodeMacros(new Uint8Array(MACRO_BYTES).fill(7)), RangeError);
});

test('macros can be saved, and one a key still runs cannot be cleared', async () => {
  const { raw, controller, history } = await connected();
  await controller.apply(s => { s.macros[0].events = key(4); s.layers[0][7] = [3, 1, 1, 0]; });
  assert.deepEqual(raw.writes, ['3:0', '5:0', '4:0']);
  await assert.rejects(controller.apply(s => { s.macros[0].events = []; }), /still runs macro 0/);
  await controller.undo();
  assert.ok(raw.store['85:0'].every(b => b === 0));
  assert.equal(history.current.macros[0].events.length, 0);
});

test('macro memory in an unknown form is left alone', async () => {
  const raw = createFakeWomier();
  raw.store['85:0'].fill(7);
  assert.equal((await app.readState(createWomier(raw, quick))).macros, null);
});

test('a backup restores known settings only and bad files are refused', async () => {
  const { raw, controller, history } = await connected();
  const start = history.current;
  const saved = app.parseBackup(JSON.stringify(app.createBackup(start)));
  await controller.apply(s => app.editConfig(s, c => { c.effect = 3; c.sleepHalfMinutes = 60; }));
  saved.state.config[0x10] = 99; // a byte this app does not understand
  await controller.apply(s => app.withBackup(s, saved.state));
  assert.equal(raw.store['84:0'][0x10], start.config[0x10]);
  assert.equal(decodeConfig(history.current.config).effect, decodeConfig(start.config).effect);
  assert.throws(() => app.parseBackup('{"app":"rogue65-backup"}'), /not a Womier/);
  const bad = app.createBackup(start);
  bad.state.palette[0] = 300;
  assert.throws(() => app.parseBackup(JSON.stringify(bad)), /damaged/);
});

test('a lighting profile never carries keys, sleep or macros', async () => {
  const { history } = await connected();
  const items = {};
  const store = { getItem: k => items[k] ?? null, setItem: (k, v) => { items[k] = v; } };
  const lit = history.current;
  app.editConfig(lit, c => { c.effect = 1; c.sleepHalfMinutes = 100; });
  lit.palette = [...setPaletteColour(lit.palette, 1, 0, [1, 2, 3])];
  app.saveProfile(store, 'A', lit);
  const next = app.withProfile(history.current, app.loadProfiles(store).A);
  assert.equal(decodeConfig(next.config).effect, 1);
  assert.equal(decodeConfig(next.config).sleepHalfMinutes, decodeConfig(history.current.config).sleepHalfMinutes);
  const file = items['womier-l65-profiles'];
  app.importProfiles(store, file, history.current);
  assert.deepEqual(Object.keys(app.loadProfiles(store)), ['A']);
  assert.throws(() => app.importProfiles(store, '{"app":"womier-l65-profiles","profiles":{"B":{}}}', history.current), /damaged/);
  app.deleteProfile(store, 'A');
  assert.deepEqual(app.loadProfiles(store), {});
});

test('every offered key action is storable and has a name', () => {
  const macros = [{ events: key(4) }];
  const items = catalog(macros).flatMap(g => g.items);
  assert.ok(items.length > 150);
  for (const { name, entry } of items) {
    assert.ok(name && entry.length === 4 && entry.every(b => b >= 0 && b <= 255), name);
    assert.ok(describe(entry), name);
  }
  assert.equal(describe([0, 1, 4, 6]), 'Ctrl + A + C');
  assert.equal(isSpecial([13, 0, 0, 0]), true);
  assert.deepEqual(catalog(macros, 'volume').map(g => g.label), ['Media']);
});

test('connecting picks the settings channel and never the bootloader one', async () => {
  const boot = { vendorId: 0x258a, productId: 0x010c, opened: false, collections: [{ featureReports: [{ reportId: 5 }] }], open: () => assert.fail('opened the bootloader channel') };
  const right = createFakeWomier();
  assert.equal(await openWomier({ getDevices: async () => [boot, right] }, { ask: false }), right);
  assert.equal(await openWomier({ getDevices: async () => [boot] }, { ask: false }), null);
  await assert.rejects(openWomier({ getDevices: async () => [], requestDevice: async () => [boot] }, { ask: true }), /settings channel/);
});

test('over 2.4G the same state is read and written, even when one packet in five is lost', async () => {
  const cable = await connected();
  const raw = createFakeReceiver({ drop: n => n % 5 === 3 });
  const womier = createWomier(raw, quick);
  assert.equal(womier.wireless, true);
  const history = createHistory(await app.readState(womier));
  assert.deepEqual(history.current, cable.history.current);
  const controller = app.createWomierController({ womier, history });
  const start = raw.keyboard.dump();
  await controller.apply(s => {
    s.layers[1][7] = [0, 0, 0, 5];
    s.macros[0].events = key(4);
    s.perkey = s.perkey.map(() => 9);
    s.palette = [...setPaletteColour(s.palette, 1, 0, [1, 2, 3])];
  });
  // A lost answer makes the last packet go out, and the block be stored, again.
  assert.deepEqual(raw.keyboard.writes.filter((w, i, all) => w !== all[i - 1]), ['1:1', '2:0', '9:0', '3:0', '4:0']);
  assert.deepEqual([...raw.keyboard.store['83:0']], [...start['83:0']]);
  assert.deepEqual([...raw.keyboard.store['83:1'].slice(28, 32)], [0, 0, 0, 5]);
  await controller.undo();
  start['8a:0'].set([0, 0], 0x1fa); // the end marker of the colour table is not sent over 2.4G
  assert.deepEqual(raw.keyboard.dump(), start);
});

test('over 2.4G only the packets that changed are sent again', async () => {
  const raw = createFakeReceiver();
  const womier = createWomier(raw, quick);
  const write = async change => {
    const data = await womier.read('config');
    change(data);
    raw.packets = 0;
    await womier.write('config', data);
    assert.deepEqual(await womier.read('config'), data);
    return raw.packets;
  };
  assert.equal(await write(d => { d[0x18] = 9; }), 10); // the buffer is not known yet
  assert.equal(await write(d => { d[0x18] = 10; }), 2); // the changed packet, and the last one, which stores the block
  const colours = await womier.read('perkey');
  await womier.write('perkey', colours);
  assert.ok(await write(d => { d[0x18] = 11; }) > 2); // the buffer held the key colours
});

test('when the keyboard forgot the earlier packets, the whole block is sent again', async () => {
  const raw = createFakeReceiver();
  const womier = createWomier(raw, quick);
  const data = await womier.read('config');
  await womier.write('config', data);
  raw.buffer.fill(0);
  data[0x18] = 9;
  await womier.write('config', data);
  assert.deepEqual(raw.keyboard.store['84:0'], data);
  raw.keyboard.lose = true;
  data[0x18] = 12;
  await assert.rejects(womier.write('config', data), /something different for the settings/);
});

test('2.4G packets match what the real keyboard accepted', () => {
  assert.deepEqual([...packet(0x44, 0)], [0x44, 1, 0, 0, ...Array(14).fill(0xff), 0x4a]);
  assert.deepEqual([...packet(4, 0, [0x5a, 0xa5], 10, 9)].slice(0, 6), [4, 10, 9, 2, 0x5a, 0xa5]);
});

test('a sleeping keyboard is reported instead of waiting forever', async () => {
  const raw = createFakeReceiver();
  raw.asleep = true;
  await assert.rejects(createWomier(raw, quick).read('config'), /press a key to wake it/);
});

test('the cable is preferred over the receiver, and what the user picked wins', async () => {
  const cable = createFakeWomier();
  const receiver = createFakeReceiver();
  assert.equal(await openWomier({ getDevices: async () => [receiver, cable] }, { ask: false }), cable);
  assert.equal(await openWomier({ getDevices: async () => [receiver] }, { ask: false }), receiver);
  assert.equal(await openWomier({ getDevices: async () => [cable], requestDevice: async () => [receiver] }, { ask: true }), receiver);
});

test('effect colours saved over 2.4G lose their end marker, and lighting can still be changed by cable', async () => {
  const keyboard = createFakeWomier();
  const radio = createWomier(createFakeReceiver({ keyboard }), quick);
  await radio.write('palette', setPaletteColour(await radio.read('palette'), 1, 0, [1, 2, 3]));
  assert.deepEqual([...keyboard.store['8a:0'].slice(0x1fa, 0x1fc)], [0, 0]);

  const womier = createWomier(keyboard, quick);
  const history = createHistory(await app.readState(womier));
  const controller = app.createWomierController({ womier, history });
  app.parseBackup(JSON.stringify(app.createBackup(history.current)));
  await controller.apply(s => app.editConfig(s, c => { c.effect = 2; }));
  assert.equal(keyboard.store['84:0'][0x0a], 2);
  assert.deepEqual([...keyboard.store['8a:0'].slice(0x1fa, 0x1fc)], [0x5a, 0xa5]);
  await controller.undo();
  assert.deepEqual([...keyboard.store['8a:0'].slice(21, 24)], [1, 2, 3]);
  assert.deepEqual([...keyboard.store['8a:0'].slice(0x1fa, 0x1fc)], [0x5a, 0xa5]);
});

test('the factory lighting reset changes lighting only and can be undone', async () => {
  const { raw, controller, history } = await connected();
  const start = raw.dump();
  await controller.apply(s => app.editConfig(s, c => { s.palette = [...factoryLighting(c, s.palette)]; }));
  const config = decodeConfig(history.current.config);
  assert.deepEqual([config.effect, config.effects[1], config.side.mode], [11, { brightness: 4, speed: 3, colour: 7 }, 1]);
  assert.equal(config.debounce, decodeConfig(start['84:0']).debounce);
  assert.deepEqual([...raw.store['8a:0'].slice(21, 27)], [255, 0, 0, 0, 255, 0]);
  assert.deepEqual(raw.store['86:0'], start['86:0']);
  await controller.undo();
  assert.deepEqual(raw.dump(), start);
});

test('the knob mode is one byte', async () => {
  const { raw, controller } = await connected();
  const start = raw.store['84:0'];
  await controller.apply(s => app.editConfig(s, c => { c.knobLighting = true; }));
  assert.deepEqual([...raw.store['84:0']].flatMap((b, i) => (b === start[i] ? [] : [[i, b]])), [[0x1a, 1]]);
});

test('the battery level is read over 2.4G', async () => {
  assert.equal(await createWomier(createFakeReceiver(), quick).battery(), 87);
});
