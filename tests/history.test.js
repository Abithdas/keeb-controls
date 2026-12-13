import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHistory, saveProfile, loadProfiles, exportProfiles, importProfiles } from '../src/history.js';

const memory = () => {
  const m = new Map();
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
};

test('undo and redo walk full states', () => {
  const h = createHistory({ b: 1 });
  h.commit({ b: 2 });
  assert.deepEqual(h.peekUndo(), { b: 1 });
  assert.deepEqual(h.current, { b: 2 });
  h.undo();
  assert.deepEqual(h.current, { b: 1 });
  assert.deepEqual(h.peekRedo(), { b: 2 });
  h.redo();
  assert.deepEqual(h.current, { b: 2 });
});

test('commit after undo drops redo', () => {
  const h = createHistory({ b: 1 });
  h.commit({ b: 2 });
  h.undo();
  h.commit({ b: 3 });
  assert.equal(h.canRedo, false);
  assert.deepEqual(h.original, { b: 1 });
});

test('without read-back the first commit is the baseline', () => {
  const h = createHistory();
  h.commit({ b: 2 });
  assert.equal(h.canUndo, false);
  assert.equal(h.original, null);
});

test('states are copied, not shared', () => {
  const s = { keys: [1] };
  const h = createHistory(s);
  s.keys[0] = 9;
  h.current.keys[0] = 8;
  assert.deepEqual(h.current, { keys: [1] });
});

test('profiles round-trip through export and import', () => {
  const a = memory();
  saveProfile(a, 'night', { b: 1 });
  const b = memory();
  importProfiles(b, exportProfiles(a));
  assert.deepEqual(loadProfiles(b), { night: { b: 1 } });
});

test('bad import throws and keeps profiles', () => {
  const store = memory();
  saveProfile(store, 'a', { b: 1 });
  for (const bad of ['{', '[]', '{"x":5}', 'null']) assert.throws(() => importProfiles(store, bad));
  assert.deepEqual(loadProfiles(store), { a: { b: 1 } });
});

test('import rejects a profile the validator refuses', () => {
  const store = memory();
  const validate = s => { if (s.b !== 1) throw new RangeError('bad b'); };
  assert.throws(() => importProfiles(store, '{"ok":{"b":1},"no":{"b":2}}', validate), /bad b/);
  assert.deepEqual(loadProfiles(store), {});
});

test('damaged storage loads as empty', () => {
  assert.deepEqual(loadProfiles({ getItem: () => '{', setItem() {} }), {});
});

test('damaged storage is never overwritten', () => {
  let raw = '{broken';
  const store = { getItem: () => raw, setItem: (k, v) => { raw = v; } };
  assert.throws(() => saveProfile(store, 'a', { b: 1 }), /damaged/);
  assert.throws(() => importProfiles(store, '{"a":{"b":1}}'), /damaged/);
  assert.equal(raw, '{broken');
});

test('import never replaces an existing profile', () => {
  const store = memory();
  saveProfile(store, 'a', { b: 1 });
  importProfiles(store, '{"a":{"b":2}}');
  importProfiles(store, '{"a":{"b":3}}');
  assert.deepEqual(loadProfiles(store), { a: { b: 1 }, 'a (2)': { b: 2 }, 'a (3)': { b: 3 } });
});

test('re-importing an identical profile adds no copy', () => {
  const store = memory();
  saveProfile(store, 'a', { b: 1 });
  importProfiles(store, exportProfiles(store));
  assert.deepEqual(loadProfiles(store), { a: { b: 1 } });
});

test('imported profiles keep only lighting, never key maps, macros or sleep', () => {
  const store = memory();
  const light = { effect: { mode: 1 }, keys: [[1, 2, 3]] };
  importProfiles(store, JSON.stringify({ shared: { ...light, keymap: [[], []], macros: [], sleep: 5 } }));
  assert.deepEqual(loadProfiles(store).shared, light);
});

test('undo steps are limited, and a fork changes nothing until it is adopted', () => {
  const h = createHistory({ n: 0 });
  for (let n = 1; n <= 250; n++) h.commit({ n });
  const fork = h.fork();
  for (let i = 0; i < 300; i++) fork.undo();
  assert.deepEqual(fork.current, { n: 50 });
  assert.deepEqual(h.current, { n: 250 });
  h.adopt(fork);
  assert.deepEqual(h.current, { n: 50 });
  assert.deepEqual(h.peekRedo(), { n: 51 });
});
