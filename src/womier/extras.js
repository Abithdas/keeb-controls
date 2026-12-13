// Battery, knob, gestures and live lighting. Everything here is off until the person switches it on.
import { ask } from '../platform.js';
import { decodeConfig } from './protocol.js';
import { openSound, musicSource } from './music.js';
import { pictureSource, withStatus, startLive, STATUS } from './live.js';
import { TRIGGERS, readGestures, gestureList, programOf, openProgram } from '../gestures.js';
import { hexToRgb } from '../color.js';

const STORE = 'womier.extras';
const BATTERY_EVERY = 5 * 60 * 1000;
const ALERT_LEVELS = [10, 20, 30];
const MUSIC = ['bars', 'pulse'];
const ONLY_WINDOWS = ['screen', 'mine', 'dark']; // the last two are only useful under the status values
const SHOWS = [...MUSIC, 'screen', 'fire', 'rain', 'waves', 'mine', 'dark'];

function readOptions() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch { /* a damaged entry counts as everything off */ }
  const { live } = saved;
  return {
    battery: saved.battery === true,
    alert: ALERT_LEVELS.includes(saved.alert) ? saved.alert : 0,
    gestures: readGestures(saved.gestures),
    live: {
      show: SHOWS.includes(live?.show) ? live.show : MUSIC.includes(saved.style) ? saved.style : 'bars',
      status: STATUS.filter(s => live?.status?.includes?.(s)),
      auto: live?.auto === true,
    },
    colour: /^#[0-9a-f]{6}$/i.test(saved.colour) ? saved.colour : '',
  };
}

// `host` gives the connected keyboard, the settings and the page's own error handling.
export function createExtrasTab({ $, host }) {
  const core = window.__TAURI__?.core;
  const windowsApp = Boolean(core) && navigator.userAgent.includes('Windows');
  const invoke = (name, args) => core.invoke(name, args);
  const options = readOptions();
  const keep = () => localStorage.setItem(STORE, JSON.stringify(options));

  // Battery
  let level = null;
  let asking = false;
  let warned = false;
  async function readBattery() {
    const womier = host.womier();
    if (!(options.battery || options.alert) || !womier?.wireless || asking) return;
    asking = true;
    const now = await womier.battery().catch(() => null); // a sleeping keyboard does not answer; the last value stays
    asking = false;
    if (now !== null) {
      level = now;
      warnWhenLow();
    }
    render();
  }
  function warnWhenLow() {
    if (!options.alert || !windowsApp) return;
    if (level > options.alert + 5) warned = false; // charged again
    if (level > options.alert || warned) return;
    warned = true; // once per charge, not every five minutes
    invoke('notify', { title: 'Womier L65 battery is low', message: `${level}% left. Plug in the cable to charge it.` }).catch(() => {});
  }
  setInterval(readBattery, BATTERY_EVERY);
  $('battery-on').onchange = () => { options.battery = $('battery-on').checked; keep(); render(); readBattery(); };
  $('battery-alert').onchange = () => { options.alert = Number($('battery-alert').value); warned = false; keep(); render(); readBattery(); };

  // Knob
  for (const [id, lighting] of [['knob-volume', false], ['knob-lighting', true]]) $(id).onclick = () => host.editSettings(c => { c.knobLighting = lighting; });

  // Knob gestures, done by the Windows app itself
  const picks = TRIGGERS.map(({ id, label, actions }) => {
    const select = document.createElement('select');
    select.append(...actions.map(([value, text]) => new Option(text, value)));
    select.disabled = !windowsApp;
    select.onchange = () => host.run(async () => {
      let action = select.value;
      try {
        if (action === 'open') {
          const path = await invoke('pick_program');
          if (!path) return;
          action = openProgram(path);
        }
        const next = { ...options.gestures, [id]: action };
        await invoke('knob_set', { gestures: gestureList(next) });
        options.gestures = next;
        keep();
      } catch (message) {
        throw new RangeError(String(message));
      }
    });
    const row = Object.assign(document.createElement('label'), { className: 'setting' });
    const control = Object.assign(document.createElement('div'), { className: 'control' });
    control.append(select);
    row.append(Object.assign(document.createElement('b'), { textContent: label }), control);
    return { id, select, row };
  });
  $('gestures').append(...picks.map(p => p.row));
  function renderGestures() {
    for (const { id, select } of picks) {
      const action = options.gestures[id];
      const program = programOf(action);
      const open = [...select.options].find(o => o.value === 'open');
      if (open) open.textContent = program ? `Open ${program.split('\\').pop()}` : 'Open a program…';
      select.value = program ? 'open' : action;
    }
  }

  // Live lighting
  let stopLive = null;
  let starting = false;
  async function startNow() {
    const womier = host.womier();
    if (starting || stopLive || !womier || womier.wireless) return;
    starting = true;
    const { live } = options;
    try {
      let source;
      if (MUSIC.includes(live.show)) {
        const sound = await openSound().catch(error => { throw error instanceof Error ? error : new RangeError(String(error)); });
        source = musicSource(sound, () => ({ style: live.show, colour: options.colour ? hexToRgb(options.colour) : null }));
      } else {
        source = pictureSource({ show: live.show, painted: () => host.state().perkey, invoke });
      }
      if (windowsApp) withStatus(source, { status: () => live.status, invoke });
      if (host.womier() !== womier) { await source.stop(); return; } // unplugged meanwhile
      stopLive = startLive({
        womier, source,
        onEnd: error => { stopLive = null; if (error) host.run(() => { throw error; }); else render(); },
      });
    } finally {
      starting = false;
    }
  }
  $('live-toggle').onclick = () => host.run(() => (stopLive ? stopLive() : startNow()));
  for (const show of SHOWS) {
    $(`live-${show}`).onclick = () => host.run(async () => {
      options.live.show = show;
      keep();
      if (stopLive) { await stopLive(); await startNow(); }
    });
  }
  for (const name of STATUS) {
    $(`status-${name}`).onchange = () => {
      options.live.status = STATUS.filter(s => $(`status-${s}`).checked);
      keep();
    };
  }
  $('live-auto').onchange = () => { options.live.auto = $('live-auto').checked; keep(); };
  $('music-rainbow').onclick = () => { options.colour = ''; keep(); render(); };
  $('music-colour').onchange = () => { options.colour = $('music-colour').value; keep(); render(); };
  window.addEventListener('pagehide', () => stopLive?.());

  function renderLive(womier) {
    const { live } = options;
    const music = MUSIC.includes(live.show);
    const possible = !womier.wireless && (windowsApp || !(ONLY_WINDOWS.includes(live.show) || (music && core)));
    $('live-toggle').disabled = !possible && !stopLive;
    $('live-toggle').textContent = stopLive ? 'Stop live lighting' : 'Start live lighting';
    for (const show of SHOWS) {
      $(`live-${show}`).setAttribute('aria-pressed', live.show === show);
      $(`live-${show}`).hidden = !windowsApp && ONLY_WINDOWS.includes(show);
    }
    $('music-colours').hidden = !music;
    $('music-rainbow').setAttribute('aria-pressed', !options.colour);
    if (options.colour) $('music-colour').value = options.colour;
    $('live-status').hidden = !windowsApp;
    for (const name of STATUS) $(`status-${name}`).checked = live.status.includes(name);
    $('live-auto').checked = live.auto;
    $('live-auto-row').hidden = !core;
    $('live-note').textContent = womier.wireless ? 'Needs the USB cable: the keyboard ignores live colours over 2.4G.'
      : music && core && !windowsApp ? 'In the app, music lighting works only on Windows. Open this page in Chrome to use it here.'
      : music && !core ? 'Chrome asks what to share: pick the whole screen or a tab and switch on its audio. Nothing is recorded or saved.'
      : 'Nothing is saved on the keyboard, and stopping brings your own lighting back.';
  }

  // Lighting reset
  $('lighting-factory').onclick = async () => {
    if (await ask('Put the effect, its colours and the side light back to the factory default? Your painted key colours, keys and macros stay. You can undo this.', 'Reset lighting')) host.resetLighting();
  };

  function render() {
    const womier = host.womier();
    const state = host.state();
    $('battery').hidden = !(options.battery && womier?.wireless);
    $('battery').textContent = level === null ? 'Battery …' : `Battery ${level}%`;
    if (!womier || !state) return;
    $('battery-on').checked = options.battery;
    $('battery-alert').value = options.alert;
    $('battery-alert').disabled = !windowsApp;
    $('battery-note').textContent = womier.wireless ? 'In the side menu, read every 5 minutes.' : 'The keyboard does not report it by cable.';
    const { knobLighting } = decodeConfig(state.config);
    $('knob-volume').setAttribute('aria-pressed', !knobLighting);
    $('knob-lighting').setAttribute('aria-pressed', knobLighting);
    renderGestures();
    $('gesture-note').textContent = windowsApp ? 'Works while this app is running, with the knob set to Volume. It reacts to the volume keys of any keyboard. With a press gesture, pressing once still mutes.' : 'Only in the Windows app.';
    renderLive(womier);
  }

  return {
    render,
    connected() {
      level = null;
      readBattery();
      if (core && options.live.auto) host.run(startNow, { quiet: true });
    },
    disconnected() { stopLive?.(); },
    beforeReconnect: async () => { await stopLive?.(); },
  };
}
