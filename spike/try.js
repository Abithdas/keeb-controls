// Opens a page on a simulated keyboard, to look at it without one. In the page's console:
//   (await import('/spike/try.js')).womier()   by cable; womier(true) over 2.4G; rogue() on the Rogue page
import { createFakeWomier, createFakeReceiver } from './fake-womier.js';

const wait = ms => new Promise(done => setTimeout(done, ms));
async function connected() {
  document.getElementById('connect').click();
  for (let i = 0; i < 200 && !document.getElementById('status').textContent.startsWith('Connected'); i++) await wait(100);
  return document.getElementById('status').textContent;
}

export async function womier(wireless = false) {
  const keyboard = createFakeWomier();
  const raw = wireless ? createFakeReceiver({ keyboard }) : keyboard;
  Object.defineProperty(navigator, 'hid', { value: Object.assign(new EventTarget(), { getDevices: async () => [], requestDevice: async () => [raw] }), configurable: true });
  window.fakeKeyboard = keyboard;
  return connected();
}

export async function rogue() {
  (await import('./fake-hid.js')).install();
  return connected();
}
