// The Extras tab. Everything here is off until the person switches it on.
import { ask } from '../platform.js';
import { decodeConfig } from './protocol.js';
import { openSound, startMusic } from './music.js';
import { hexToRgb } from '../color.js';

const STORE = 'womier.extras';
const BATTERY_EVERY = 5 * 60 * 1000;
const GESTURES = ['seek', 'brightness', 'taps'];

// `host` gives the connected keyboard, the settings and the page's own error handling.
export function createExtrasTab({ $, host }) {
  const core = window.__TAURI__?.core;
  const windowsApp = Boolean(core) && navigator.userAgent.includes('Windows');
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch { /* a damaged entry counts as everything off */ }
  const options = { battery: saved.battery === true, gestures: GESTURES.filter(g => saved.gestures?.includes(g)), style: saved.style === 'pulse' ? 'pulse' : 'bars', colour: saved.colour ?? '' };
  const keep = () => localStorage.setItem(STORE, JSON.stringify(options));

  // Battery
  let level = null;
  let asking = false;
  async function readBattery() {
    const womier = host.womier();
    if (!options.battery || !womier?.wireless || asking) return;
    asking = true;
    const now = await womier.battery().catch(() => null); // a sleeping keyboard does not answer; the last value stays
    asking = false;
    if (now !== null) level = now;
    render();
  }
  setInterval(readBattery, BATTERY_EVERY);
  $('battery-on').onchange = () => { options.battery = $('battery-on').checked; keep(); render(); readBattery(); };

  // Knob
  for (const [id, lighting] of [['knob-volume', false], ['knob-lighting', true]]) $(id).onclick = () => host.editSettings(c => { c.knobLighting = lighting; });

  // Knob gestures, done by the Windows app itself
  const boxes = GESTURES.map(name => $(`gesture-${name}`));
  boxes.forEach((box, i) => {
    box.onchange = () => host.run(async () => {
      const next = GESTURES.filter((_, n) => boxes[n].checked);
      try {
        await core.invoke('knob_set', { gestures: next });
        options.gestures = next;
        keep();
      } catch (message) {
        throw new RangeError(String(message));
      }
    });
    box.dataset.name = GESTURES[i];
  });

  // Music
  let stopMusic = null;
  let starting = false;
  async function toggleMusic() {
    if (stopMusic) return stopMusic();
    if (starting) return;
    starting = true;
    try {
      const sound = await openSound().catch(error => { throw error instanceof Error ? error : new RangeError(String(error)); });
      const womier = host.womier();
      if (!womier || womier.wireless) { await sound.stop(); return; }
      stopMusic = startMusic({
        womier, sound,
        options: () => ({ style: options.style, colour: options.colour ? hexToRgb(options.colour) : null }),
        onEnd: error => { stopMusic = null; if (error) host.run(() => { throw error; }); else render(); },
      });
    } finally {
      starting = false;
    }
  }
  $('music-toggle').onclick = () => host.run(toggleMusic);
  for (const style of ['bars', 'pulse']) $(`music-${style}`).onclick = () => { options.style = style; keep(); render(); };
  $('music-rainbow').onclick = () => { options.colour = ''; keep(); render(); };
  $('music-colour').onchange = () => { options.colour = $('music-colour').value; keep(); render(); };
  window.addEventListener('pagehide', () => stopMusic?.());

  // Lighting reset
  $('lighting-factory').onclick = async () => {
    if (await ask('Put the effect, its colours and the side light back to the factory default? Your painted key colours, keys and macros stay. You can undo this.')) host.resetLighting();
  };

  function render() {
    const womier = host.womier();
    const state = host.state();
    $('battery').hidden = !(options.battery && womier?.wireless);
    $('battery').textContent = level === null ? 'Battery: …' : `Battery: ${level}%`;
    if (!womier || !state) return;
    $('battery-on').checked = options.battery;
    $('battery-note').textContent = womier.wireless ? 'Shown at the top of the page and read every 5 minutes. A sleeping keyboard keeps showing the last value.' : 'The keyboard only reports its battery over 2.4G. By cable nothing is shown.';
    const { knobLighting } = decodeConfig(state.config);
    $('knob-volume').setAttribute('aria-pressed', !knobLighting);
    $('knob-lighting').setAttribute('aria-pressed', knobLighting);
    for (const box of boxes) {
      box.disabled = !windowsApp;
      box.checked = options.gestures.includes(box.dataset.name);
    }
    $('gesture-note').textContent = windowsApp ? 'Works while this app is open, also when minimised, with the knob set to Volume. It reacts to the volume keys of any keyboard.' : 'Only in the Windows app.';
    $('music-toggle').disabled = (womier.wireless || (core && !windowsApp)) && !stopMusic;
    $('music-toggle').textContent = stopMusic ? 'Stop music lighting' : 'Start music lighting';
    $('music-note').textContent = womier.wireless ? 'Needs the USB cable: the keyboard ignores live colours over 2.4G.'
      : core && !windowsApp ? 'In the app this works only on Windows. Open this page in Chrome to use it here.'
      : core ? 'Follows whatever Windows is playing. Nothing is recorded or saved, and stopping brings your own lighting back.' : 'Chrome asks what to share: pick the whole screen or a tab and switch on its audio. Nothing is recorded or saved, and stopping brings your own lighting back.';
    for (const style of ['bars', 'pulse']) $(`music-${style}`).setAttribute('aria-pressed', options.style === style);
    $('music-rainbow').setAttribute('aria-pressed', !options.colour);
    if (options.colour) $('music-colour').value = options.colour;
  }

  return {
    render,
    connected() { level = null; readBattery(); },
    disconnected() { stopMusic?.(); },
    beforeReconnect: async () => { await stopMusic?.(); },
  };
}
