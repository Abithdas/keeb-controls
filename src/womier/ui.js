import { ask, saveFile } from '../platform.js';
import { openWomier, createWomier, isReceiver } from './device.js';
import { isOpenFirmware } from './via.js';
import { createOpenFirmwarePanel } from './open-firmware-ui.js';
import { readState, createWomierController, createBackup, parseBackup, withBackup, editConfig, loadProfiles, saveProfile, deleteProfile, importProfiles, withProfile, toProfile } from './app.js';
import { EFFECTS, PER_KEY_EFFECT, MULTICOLOUR, COLOUR_SLOTS, SIDE_MODES, SIDE_COLOURS, SIDE_SOLID, SIDE_OFF, LAYER_NAMES, decodeConfig, keyColour, setKeyColour, paletteColour, setPaletteColour, factoryLighting } from './protocol.js';
import { KEYS, FN_SLOT, FACTORY_LAYERS } from './keyboard.js';
import { catalog, describe, isSpecial, PLAIN_KEYS } from './keys.js';
import { MACRO_BYTES, macroUsedBytes } from './macros.js';
import { createMacrosTab } from '../ui-macros.js';
import { createExtrasTab } from './extras.js';
import { createAppTab } from '../app-tab.js';
import { labelGroups, showConnection } from '../connections.js';
import { createHistory } from '../history.js';
import { choices, fillSelect, buildKeys, drawKey, paintByDragging, setRange, profileList, paintColours } from '../dom.js';
import { createMenu, createViews, toast, undoShortcuts, connectionStatus } from '../shell.js';
import { createPicker } from '../ui-picker.js';
import { rgbToHex, hexToRgb, keysPercent, scaleKeys } from '../color.js';

const $ = id => document.getElementById(id);
const BACKUP_KEY = 'womier.backup';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const RAINBOW = 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)';
const LAYER_NOTES = [
  'What each key does on its own.',
  'What each key does while you hold Fn.',
  'What each key does while you hold a key set to “Hold for Fn 2”.',
  'What each key does when tapped quickly. Needs a tap time in Settings.',
];

let controller = null;
let keyboard = null; // reads, writes and live colours on the connected keyboard
let history = null; // kept across reconnects, so undo survives a replug
let device = null;
let busy = 0; // actions still talking to the keyboard
let backup = null;
let tab;
let layer = 0;
let target = null; // the key being changed on the Keys page

const menu = createMenu(() => { tab = menu.tab; render(); });
tab = menu.tab;
const openPanel = createOpenFirmwarePanel({ $, run, onChange: () => render() });
const status = connectionStatus({
  connected: () => (openPanel.active ? 'Open firmware, by cable' : controller && (keyboard.wireless ? 'Connected over 2.4G' : 'Connected by cable')),
  saving: () => controller?.saving,
});
// What the page shows: edits are in it at once, before the keyboard has saved them.
const shown = () => controller?.shown ?? history;
const views = createViews($('lighting-panel'), () => render());

const macrosTab = createMacrosTab({
  $,
  memory: { bytes: MACRO_BYTES, used: macroUsedBytes },
  host: {
    redrawBoard: () => drawBoard(),
    state: () => shown()?.current,
    save: (slot, events) => run(() => controller.apply(s => { s.macros[slot].events = structuredClone(events); })),
  },
});

async function run(action, { quiet = false } = {}) {
  if (!quiet) $('banner').hidden = true;
  let ok = true;
  document.body.classList.toggle('busy', ++busy > 0);
  try {
    const job = action();
    if (controller?.saving) render();
    await job;
  } catch (error) {
    ok = false;
    const text = error.message.replace(/\.$/, '');
    $('banner').textContent = error instanceof RangeError || /Womier app|2\.4G/.test(text) ? `${text}.` : `${text}. If this keeps happening: close the official Womier app, then reconnect.`;
    $('banner').hidden = false;
  }
  document.body.classList.toggle('busy', --busy > 0);
  render();
  return ok;
}

const edit = change => run(() => controller.apply(change));
const editSettings = change => edit(state => editConfig(state, change));

const extrasTab = createExtrasTab({
  $,
  host: {
    run, editSettings,
    womier: () => keyboard,
    state: () => shown()?.current,
    resetLighting: () => edit(state => {
      editConfig(state, config => { state.palette = [...factoryLighting(config, state.palette)]; });
    }),
  },
});

const appTab = createAppTab({
  $,
  host: {
    keyboard: 'womier-l65', run,
    ready: () => Boolean(controller) && !busy,
    profiles: () => storedProfiles(),
    lighting: () => toProfile(shown().current),
    apply: async light => { await controller.apply(state => withProfile(state, light)); render(); },
    night(light, mode) {
      const state = structuredClone(light);
      const lower = item => { if (item) item.brightness = Math.min(item.brightness, 1); };
      editConfig(state, config => {
        if (mode === 'off') {
          config.effect = 0;
          config.side.mode = SIDE_OFF;
          return;
        }
        config.perKeyBrightness = Math.min(config.perKeyBrightness, 1);
        lower(config.side);
        lower(config.effects[config.effect]);
      });
      return state;
    },
    paint: colour => paintKeys(KEYS, colour),
    profileFile: name => profileFile({ [name]: storedProfiles()[name] }),
    importFile: text => importProfiles(localStorage, text, history.current),
  },
});

const setSlider = (id, value, text) => setRange($(id), value, text);

// The colour the chosen effect uses, or null for multicolour and effects without one.
function effectColour(state, config) {
  const { colour } = EFFECTS.find(e => e.id === config.effect) ?? {};
  const slot = config.effects[config.effect]?.colour;
  return colour && slot < MULTICOLOUR ? paletteColour(state.palette, config.effect, slot) : null;
}
const allKeyColours = state => KEYS.map(k => keyColour(state.perkey, k.slot));

function render() {
  const connected = Boolean(controller);
  showConnection(!connected ? '' : keyboard.wireless ? 'wireless' : 'cable');
  const now = shown();
  const state = now?.current;
  menu.show(connected);
  status.render();
  $('backup-note').textContent = backup ? `Taken ${new Date(backup.createdAt).toLocaleString()}.` : 'No backup yet.';
  $('backup-restore').disabled = $('backup-export').disabled = !backup;
  $('connect').textContent = connected ? 'Reconnect' : 'Connect';
  $('undo').disabled = !connected || !now.canUndo;
  $('redo').disabled = !connected || !now.canRedo;
  $('restore').disabled = !connected;
  renderProfiles();
  drawBoard();
  extrasTab.render();
  appTab.render();
  if (!connected) return;
  // Only the open tab is drawn; opening another one draws that.
  if (tab === 'lighting') renderLighting(state, decodeConfig(state.config));
  else if (tab === 'keys') renderKeys(state);
  else if (tab === 'macros') macrosTab.render();
  else if (tab === 'settings') renderSettings(decodeConfig(state.config));
}

function renderLighting(state, config) {
  const effect = EFFECTS.find(e => e.id === config.effect) ?? { id: config.effect };
  const perKey = effect.id === PER_KEY_EFFECT;
  const values = config.effects[effect.id];
  choices($('effects'), EFFECTS.map(e => ({ label: e.name, pressed: e.id === effect.id, press: () => editSettings(c => {
    c.effect = e.id;
    if (e.id === PER_KEY_EFFECT && !c.perKeyBrightness) c.perKeyBrightness = 4;
  }) })));
  $('effect-none').hidden = effect.id !== 0;
  $('brightness-row').hidden = !values && !perKey;
  $('speed-row').hidden = !effect.speed;
  $('colour-rows').hidden = !effect.colour;
  $('keys-level-row').hidden = !perKey;
  if (values || perKey) setSlider('brightness', perKey ? config.perKeyBrightness : values.brightness);
  if (effect.speed) setSlider('speed', values.speed);
  if (perKey) { const p = keysPercent(allKeyColours(state)); setSlider('keys-level', p, `${p}%`); }
  if (effect.colour) {
    choices($('swatches'), COLOUR_SLOTS.map((name, slot) => ({
      label: slot === MULTICOLOUR ? name : `Colour ${slot + 1}`,
      pressed: slot === values.colour,
      press: () => editSettings(c => { c.effects[effect.id].colour = slot; }),
      swatch: slot === MULTICOLOUR ? RAINBOW : rgbToHex(paletteColour(state.palette, effect.id, slot)),
    })));
    const rgb = effectColour(state, config);
    $('colour-row').hidden = $('colour-level-row').hidden = !rgb;
    if (rgb) {
      $('colour').value = rgbToHex(rgb);
      const p = keysPercent([rgb]);
      setSlider('colour-level', p, `${p}%`);
    }
  }
  const { side } = config;
  const mode = SIDE_MODES.find(m => m.id === side.mode);
  choices($('side-modes'), SIDE_MODES.map(m => ({ label: m.name, pressed: m === mode, press: () => editSettings(c => { c.side.mode = m.id; }) })));
  // The colours stay visible in every mode, so nobody has to find the right mode first.
  choices($('side-swatches'), SIDE_COLOURS.map(({ id, name, hex }) => ({
    label: name,
    pressed: Boolean(mode?.colour) && id === side.colour,
    press: () => editSettings(c => {
      c.side.colour = id;
      if (!mode?.colour) c.side.mode = SIDE_SOLID;
    }),
    swatch: hex,
  })));
  $('side-brightness-row').hidden = side.mode === SIDE_OFF;
  $('side-speed-row').hidden = !mode?.speed;
  setSlider('side-brightness', side.brightness);
  setSlider('side-speed', side.speed);
}

const changedIn = (state, l) => KEYS.filter(k => !same(state.layers[l][k.slot], FACTORY_LAYERS[l][k.slot])).length;

function renderKeys(state) {
  choices($('layers'), LAYER_NAMES.map((label, i) => ({ label, pressed: i === layer, press: () => { layer = i; render(); } })));
  const changed = changedIn(state, layer);
  $('layer-note').textContent = `${LAYER_NOTES[layer]}${changed ? ` ${changed} changed.` : ''}`;
  $('layer-factory').disabled = same(state.layers[layer], FACTORY_LAYERS[layer]);
  $('keys-factory').disabled = same(state.layers, FACTORY_LAYERS);
  const entry = target && state.layers[layer][target.slot];
  picker.render(target && {
    name: `${target.label} key`, entry, now: describe(entry), factory: same(entry, FACTORY_LAYERS[layer][target.slot]),
    locked: layer === 0 && target.slot === FN_SLOT && 'This key stays Fn, so the Fn layer can always be reached.',
  });
}

const minutes = half => (half === 0 ? 'Never' : `${half / 2} minute${half === 2 ? '' : 's'}`);
function renderSettings(config) {
  const choices = [...new Set([0, 1, 2, 4, 6, 10, 20, 30, 40, 60, 120, config.sleepHalfMinutes])].sort((a, b) => a - b);
  if (![...$('sleep').options].some(o => Number(o.value) === config.sleepHalfMinutes)) $('sleep').replaceChildren(...choices.map(v => new Option(minutes(v), v)));
  $('sleep').value = config.sleepHalfMinutes;
  setSlider('debounce', config.debounce);
  setSlider('tap', config.tapMs, config.tapMs ? `${config.tapMs} ms` : 'Off');
}

// One board for every tab; what it shows depends on the open tab.
function drawBoard() {
  const state = shown()?.current;
  $('shared-board').hidden = controller ? !['lighting', 'keys', 'macros'].includes(tab) : tab === 'app';
  if ($('shared-board').hidden) return;
  if (!controller || !state) {
    for (const el of $('board').children) drawKey(el, { label: el.key.label });
    $('board').parentElement.style.removeProperty('--side');
    return;
  }
  const config = decodeConfig(state.config);
  const single = effectColour(state, config);
  const { side } = config;
  const bar = tab !== 'lighting' || side.mode === SIDE_OFF || !side.brightness ? 'transparent'
    : SIDE_MODES.find(m => m.id === side.mode)?.colour ? SIDE_COLOURS[side.colour]?.hex : 'linear-gradient(red, yellow, lime, cyan, blue, magenta)';
  $('board').parentElement.style.setProperty('--side', bar);
  for (const el of $('board').children) {
    const { key } = el;
    if (tab === 'lighting') {
      const light = config.effect === PER_KEY_EFFECT ? rgbToHex(keyColour(state.perkey, key.slot))
        : single ? rgbToHex(single)
        : config.effect !== 0 ? `hsl(${(key.x / 16) * 330} 90% 60%)` : '';
      drawKey(el, { label: key.label, light });
    } else if (tab === 'keys') {
      const entry = state.layers[layer][key.slot];
      const nothing = same(entry, [0, 0, 0, 0]);
      const changed = !same(entry, FACTORY_LAYERS[layer][key.slot]);
      const name = describe(entry);
      drawKey(el, {
        label: nothing ? '·' : name, small: layer || changed ? key.label : '', title: `${key.label}: ${name}`,
        classes: [changed && 'changed', isSpecial(entry) && 'special', nothing && 'dim', key === target && 'picked'],
      });
    } else {
      const l = state.layers.findIndex(entries => entries[key.slot][0] === 3);
      const macro = l < 0 ? null : state.layers[l][key.slot][3];
      if (macro === null) drawKey(el, { label: key.label, classes: ['dim'] });
      else drawKey(el, { label: `M${macro}`, small: key.label, title: `${key.label} runs macro ${macro} (${LAYER_NAMES[l]})`, classes: [macro === macrosTab.slot && 'picked'] });
    }
  }
}

function pressKey(key, event) {
  if (!controller) return;
  if (tab === 'keys') { target = key; render(); }
  else if (tab === 'lighting') {
    if (views.current !== 'view-paint') toast('To colour single keys, open Paint keys.');
    else if (event.detail === 0) paint([key.slot]); // detail 0: pressed from the keyboard; the pointer paints below
  } else {
    const state = shown().current;
    const entry = state.layers.map(l => l[key.slot]).find(e => e[0] === 3);
    if (entry && state.macros?.[entry[3]]) macrosTab.open(entry[3]);
  }
}

function paint(slots) {
  const rgb = hexToRgb($('paint').value);
  paintKeys(slots.map(slot => ({ slot })), () => rgb);
}
function paintKeys(keys, colour) {
  edit(state => {
    for (const key of keys) state.perkey = [...setKeyColour(state.perkey, key.slot, colour(key))];
    editConfig(state, c => { c.effect = PER_KEY_EFFECT; if (!c.perKeyBrightness) c.perKeyBrightness = 4; });
  });
}

paintByDragging($('board'), {
  active: () => Boolean(controller) && tab === 'lighting' && views.current === 'view-paint',
  colour: () => $('paint').value,
  done: keys => paint(keys.map(k => k.slot)),
  cancelled: () => render(),
});
paintColours($('paint-swatches'), $('paint'));
$('guide-connect').onclick = () => $('connect').click();
$('paint-all').onclick = () => paint(KEYS.map(k => k.slot));

// What a key does
const picker = createPicker({ $, catalog: search => catalog(shown().current.macros, search), choose });
function choose(entry) {
  const [l, { slot }] = [layer, target];
  edit(state => { state.layers[l][slot] = [...entry]; });
}
$('picker-factory').onclick = () => choose(FACTORY_LAYERS[layer][target.slot]);
$('combo-mods').append(...[[1, 'Ctrl'], [2, 'Shift'], [4, 'Alt'], [8, 'Win']].map(([bit, name]) => {
  const label = document.createElement('label');
  label.append(Object.assign(document.createElement('input'), { type: 'checkbox', value: bit }), name);
  return label;
}));
$('combo-key').append(new Option('Key…', 0), ...PLAIN_KEYS.map(k => new Option(k.name, k.code)));
$('combo-second').append(new Option('No second key', 0), ...PLAIN_KEYS.map(k => new Option(k.name, k.code)));
$('combo-set').onclick = () => {
  const modifiers = [...$('combo-mods').querySelectorAll('input:checked')].reduce((sum, box) => sum + Number(box.value), 0);
  const key = Number($('combo-key').value);
  if (key) choose([0, modifiers, Number($('combo-second').value), key]);
  else $('combo-key').focus();
};
$('layer-factory').onclick = async () => {
  const l = layer;
  if (await ask(`Put the ${LAYER_NAMES[l]} layer back to the factory default? You can undo this.`, 'Reset layer')) edit(state => { state.layers[l] = structuredClone(FACTORY_LAYERS[l]); });
};
$('keys-factory').onclick = async () => {
  if (await ask('Put every key on all four layers back to the factory default? You can undo this.', 'Reset all keys')) edit(state => { state.layers = structuredClone(FACTORY_LAYERS); });
};

// Controls. "change" fires on release, so each adjustment is one write.
function slider(id, apply, show = v => v) {
  $(id).oninput = () => setRange($(id), Number($(id).value), show(Number($(id).value)));
  $(id).onchange = () => apply(Number($(id).value));
}
const percent = p => `${p}%`;
slider('brightness', v => editSettings(c => { if (c.effect === PER_KEY_EFFECT) c.perKeyBrightness = v; else c.effects[c.effect].brightness = v; }));
slider('speed', v => editSettings(c => { c.effects[c.effect].speed = v; }));
slider('side-brightness', v => editSettings(c => { c.side.brightness = v; }));
slider('side-speed', v => editSettings(c => { c.side.speed = v; }));
slider('debounce', v => editSettings(c => { c.debounce = v; }));
slider('tap', v => editSettings(c => { c.tapMs = v; }), v => (v ? `${v} ms` : 'Off'));
slider('keys-level', p => edit(state => {
  const colours = scaleKeys(allKeyColours(state), p);
  KEYS.forEach((k, i) => { state.perkey = [...setKeyColour(state.perkey, k.slot, colours[i])]; });
}), percent);
const changeColour = next => edit(state => {
  const { effect, effects } = decodeConfig(state.config);
  const slot = effects[effect].colour;
  state.palette = [...setPaletteColour(state.palette, effect, slot, next(paletteColour(state.palette, effect, slot)))];
});
$('colour').onchange = () => { const rgb = hexToRgb($('colour').value); changeColour(() => rgb); };
slider('colour-level', p => changeColour(rgb => scaleKeys([rgb], p)[0]), percent);
$('sleep').onchange = () => { const v = Number($('sleep').value); editSettings(c => { c.sleepHalfMinutes = v; }); };
$('refresh').onclick = () => run(async () => { await controller.refresh(); toast('Read from the keyboard again.'); });

// Files
const download = (name, text) => run(async () => { toast(await saveFile(name, text)); });
const onFile = (id, use) => {
  $(id).onchange = () => run(async () => {
    const [file] = $(id).files;
    $(id).value = '';
    if (file) await use(await file.text());
  });
};

// Profiles
const profileFile = profiles => JSON.stringify({ app: 'womier-l65-profiles', profiles });
function storedProfiles() {
  try { return loadProfiles(localStorage); } catch { return {}; }
}
const applyProfile = name => edit(state => withProfile(state, storedProfiles()[name]));
function renderProfiles() {
  const names = Object.keys(storedProfiles());
  fillSelect($('profile-select'), names.length ? 'Load a profile…' : 'No profiles yet', names);
  $('profile-select').value = '';
  $('profile-select').disabled = !controller || !names.length;
  $('profile-save').disabled = !controller;
  $('profiles-none').hidden = names.length > 0;
  profileList($('profiles'), names, {
    use: applyProfile,
    remove: async name => { if (await ask(`Delete the profile “${name}”?`, 'Delete')) run(() => deleteProfile(localStorage, name)); },
  });
}
$('profile-select').onchange = () => { const name = $('profile-select').value; if (name) applyProfile(name); };
$('profile-save').onclick = () => { $('name-input').value = ''; $('name-dialog').showModal(); $('name-input').focus(); };
$('name-dialog').onclose = async () => {
  const name = $('name-input').value.trim();
  if ($('name-dialog').returnValue !== 'ok' || !name) return;
  if (Object.hasOwn(storedProfiles(), name) && !await ask(`Replace the profile “${name}”?`, 'Replace')) return;
  run(() => { saveProfile(localStorage, name, shown().current); toast(`Saved as ${name}.`); });
};
$('export').onclick = () => download('womier-l65-profiles.json', profileFile(storedProfiles()));
onFile('import', text => { importProfiles(localStorage, text, history.current); toast('Profiles added.'); });

// Backup
function saveBackup(state) {
  const text = JSON.stringify(createBackup(state));
  const old = localStorage.getItem(BACKUP_KEY);
  if (old) localStorage.setItem(`${BACKUP_KEY}.previous`, old); // a newer backup never replaces the only older one
  localStorage.setItem(BACKUP_KEY, text);
  backup = parseBackup(text);
}
async function restore(saved) {
  if (!await ask('Restore this backup? Lighting, keys, macros and settings change to match it. You can undo this.', 'Restore')) return;
  await controller.apply(state => withBackup(state, saved.state));
  toast('Backup restored.');
}
$('backup-take').onclick = () => run(async () => { await controller.refresh(); saveBackup(history.current); toast('Backup saved.'); });
$('backup-export').onclick = () => download('womier-l65-backup.json', localStorage.getItem(BACKUP_KEY));
$('backup-restore').onclick = () => run(() => restore(backup));
onFile('backup-import', text => restore(parseBackup(text)));

// Undo
$('undo').onclick = () => run(() => controller.undo());
$('redo').onclick = () => run(() => controller.redo());
$('restore').onclick = () => run(() => controller.restoreOriginal());
undoShortcuts({ ready: () => controller && !macrosTab.recording, undo: () => $('undo').click(), redo: () => $('redo').click() });

// Connection
const showProgress = womier => (done, total) => {
  if (womier.wireless) status.say(`Reading over 2.4G, ${done} of ${total}…`);
};
let connecting = false;
let cableCame = false; // plugged in while a sleeping wireless keyboard was still being waited for
async function connect(ask) {
  if (connecting) return;
  connecting = true;
  try {
    const raw = await openWomier(navigator.hid, { ask });
    if (!raw) {
      if (ask && !controller) toast('No keyboard was picked. It is listed as “Gaming Keyboard” by cable and “2.4G Wireless Receiver” over 2.4G.', { warn: true });
      return;
    }
    if (isOpenFirmware(raw)) {
      if (controller) extrasTab.disconnected();
      controller = keyboard = null;
      device = raw;
      await openPanel.connect(raw);
      return;
    }
    if (openPanel.active) openPanel.disconnected();
    await extrasTab.beforeReconnect();
    status.say('Reading the keyboard…');
    const womier = createWomier(raw);
    const state = await readState(womier, showProgress(womier));
    if (!history) history = createHistory(state);
    else if (!same(state, history.current)) history.commit(state);
    if (!backup) saveBackup(state);
    device = raw;
    keyboard = womier;
    controller = createWomierController({ womier, history });
    extrasTab.connected();
  } finally {
    connecting = false;
    status.say();
    if (cableCame) {
      cableCame = false;
      run(() => connect(false), { quiet: true });
    }
  }
}

try { backup = parseBackup(localStorage.getItem(BACKUP_KEY) ?? ''); } catch { backup = null; }
buildKeys($('board'), KEYS, pressKey);
labelGroups();
if (navigator.hid) {
  $('connect').onclick = () => run(() => connect(true));
  navigator.hid.addEventListener('connect', event => {
    // Plugging the cable in takes over from the receiver.
    if (connecting) cableCame = !isReceiver(event.device);
    else if (!controller || (isReceiver(device) && !isReceiver(event.device))) run(() => connect(false), { quiet: true });
  });
  navigator.hid.addEventListener('disconnect', event => {
    if (event.device !== device) return;
    if (openPanel.active) {
      device = null;
      openPanel.disconnected();
      toast('Keyboard disconnected.', { warn: true });
      return;
    }
    extrasTab.disconnected();
    controller = device = keyboard = null;
    toast('Keyboard disconnected.', { warn: true });
    render();
  });
  run(() => connect(false));
} else {
  $('connect').disabled = $('guide-connect').disabled = true;
  status.say('Use Chrome or Edge on a desktop computer.');
  render();
}
