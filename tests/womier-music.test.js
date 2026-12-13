import test from 'node:test';
import assert from 'node:assert/strict';
import { BANDS, spectrum, createLevels, musicFrame, startMusic } from '../src/womier/music.js';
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
  const stop = startMusic({
    womier: createWomier(raw, { delay: async () => {} }),
    sound: { rate: 48000, read: async () => tone(100), stop: async () => { closed = true; } },
    options: () => ({ style: 'pulse', colour: null }),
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
