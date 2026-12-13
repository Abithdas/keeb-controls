import test from 'node:test';
import assert from 'node:assert/strict';
import { BANDS, spectrum, createLevels, musicFrame, musicSource } from '../src/womier/music.js';
import { startLive, pictureSource, drawStatus, createScreenFrame, paintFrame } from '../src/womier/live.js';
import { KEYS } from '../src/womier/keyboard.js';
import { createWomier } from '../src/womier/device.js';
import { createFakeWomier } from '../spike/fake-womier.js';

const tone = (hz, volume = 1) => Float32Array.from({ length: 2048 }, (_, i) => volume * Math.sin((2 * Math.PI * hz * i) / 48000));
const top = list => list.indexOf(Math.max(...list));

test('a low tone lights the left side, a high tone the right side', () => {
  assert.ok(top(spectrum(tone(100), 48000)) < 4);
  assert.ok(top(spectrum(tone(8000), 48000)) > 12);
  const peak = Math.max(...spectrum(tone(1000), 48000));
  assert.ok(peak > 0.7 && peak < 1.1, `${peak}`);
});

test('levels follow quiet music too, and silence goes dark', () => {
  const level = createLevels();
  assert.ok(Math.max(...level(spectrum(tone(1000, 0.05), 48000))) > 0.99);
  let now;
  for (let i = 0; i < 20; i++) now = level(Array(BANDS).fill(0));
  assert.deepEqual(now, Array(BANDS).fill(0));
  assert.deepEqual(createLevels()(Array(BANDS).fill(0)), Array(BANDS).fill(0));
});

test('bars fill a column from the bottom row up', () => {
  const levels = Array(BANDS).fill(0);
  levels[0] = 0.4; // two of five rows
  const frame = musicFrame(levels, { style: 'bars', colour: [10, 20, 30] });
  const key = slot => [...frame.slice(slot * 3, slot * 3 + 3)];
  assert.deepEqual([key(5), key(1), key(95)], [[10, 20, 30], [0, 0, 0], [0, 0, 0]]);
});

test('music sends live frames, never a saved block, and ends them when stopped', async () => {
  const raw = createFakeWomier();
  let tick;
  let closed = false;
  let ended = 0;
  const stop = startLive({
    womier: createWomier(raw, { delay: async () => {} }),
    source: musicSource({ rate: 48000, read: async () => tone(100), stop: async () => { closed = true; } }, () => ({ style: 'pulse', colour: null })),
    onEnd: () => { ended++; },
    ticker: onTick => { tick = onTick; return () => {}; },
  });
  await tick();
  await tick();
  await stop();
  await stop();
  assert.equal(raw.frames.length, 3);
  assert.deepEqual([...raw.frames[0].slice(0, 7)], [8, 0, 0, 1, 0, 378 & 255, 1]);
  assert.ok(raw.frames[0].slice(7).some(Boolean));
  assert.deepEqual([...raw.frames[2]], [8, 2, 0, 1, 0, 3, 0, 0, 0, 0]);
  assert.deepEqual([raw.writes, closed, ended], [[], true, 1]);
});

const slot = label => KEYS.find(k => k.label === label).slot;
const colour = (frame, label) => [...frame.slice(slot(label) * 3, slot(label) * 3 + 3)];

test('every effect gives a full, changing frame', async () => {
  for (const show of ['fire', 'rain', 'waves']) {
    let seed = 1;
    const source = pictureSource({ show, random: () => (seed = (seed * 16807) % 2147483647) / 2147483647 });
    const frames = [];
    for (let i = 0; i < 100; i++) frames.push((await source.frame()).join());
    assert.equal(frames[0].split(',').length, 378);
    assert.ok(new Set(frames).size > 50, show);
  }
});

test('screen colours reach the key at the same place', () => {
  const screen = createScreenFrame();
  const colours = Array(240).fill(0);
  colours[0] = 255; // top left
  colours[(4 * 16 + 15) * 3 + 2] = 255; // bottom right
  let frame;
  for (let i = 0; i < 40; i++) frame = screen(colours);
  assert.deepEqual([colour(frame, 'Esc'), colour(frame, '→'), colour(frame, 'H')], [[255, 0, 0], [0, 0, 255], [0, 0, 0]]);
});

test('status shows only what was chosen, and leaves out what Windows does not know', () => {
  const status = { caps: true, mic_muted: true, volume: 0.25, muted: false, cpu: 1, gpu: null };
  const all = drawStatus(paintFrame(() => [9, 9, 9]), status, ['caps', 'mic', 'volume', 'cpu', 'gpu']);
  assert.deepEqual([colour(all, 'Caps'), colour(all, 'M')], [[255, 255, 255], [255, 0, 0]]);
  assert.deepEqual(['1', '2', '3', '4'].map(l => colour(all, l)), [[0, 180, 255], [0, 180, 255], [0, 90, 128], [0, 0, 0]]);
  assert.deepEqual([colour(all, 'Q'), colour(all, 'P')], [[0, 220, 60], [255, 0, 0]]);
  assert.deepEqual(colour(all, 'A'), [9, 9, 9]);
  assert.deepEqual(colour(drawStatus(paintFrame(() => [9, 9, 9]), status, ['cpu']), 'Caps'), [9, 9, 9]);
  assert.deepEqual([...drawStatus(new Uint8Array(378), {}, ['caps', 'volume', 'cpu', 'gpu'])], Array(378).fill(0));
});
