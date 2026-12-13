import { ask, saveFile } from '../platform.js';
import { openWomier, createWomier, isReceiver } from './device.js';
import { readState, createWomierController, createBackup, parseBackup, withBackup, editConfig, loadProfiles, saveProfile, deleteProfile, importProfiles, withProfile, toProfile } from './app.js';
import { EFFECTS, PER_KEY_EFFECT, MULTICOLOUR, COLOUR_SLOTS, SIDE_MODES, SIDE_COLOURS, SIDE_SOLID, SIDE_OFF, LAYER_NAMES, decodeConfig, keyColour, setKeyColour, paletteColour, setPaletteColour, factoryLighting } from './protocol.js';
import { KEYS, FN_SLOT, FACTORY_LAYERS } from './keyboard.js';
import { catalog, describe, isSpecial, PLAIN_KEYS } from './keys.js';
import { MACRO_BYTES, macroUsedBytes } from './macros.js';
import { createMacrosTab } from '../ui-macros.js';
import { createExtrasTab } from './extras.js';
import { createAppTab } from '../app-tab.js';
import { labelCards, showConnection } from '../connections.js';
import { createHistory } from '../history.js';
import { rgbToHex, hexToRgb, keysPercent, scaleKeys } from '../color.js';

const $ = id => document.getElementById(id);
const BACKUP_KEY = 'womier.backup';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const RAINBOW = 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)';
const LAYER_NOTES = [
  'What each key does on its own.',
  'What each key does while you hold Fn.',
  'What each key does while you hold a key set to "Hold for Fn 2".',
  'What each key does when tapped quickly. Needs a tap time above 0 in Settings.',
];

let controller = null;
let keyboard = null; // reads, writes and live colours on the connected keyboard
let history = null; // kept across reconnects, so undo survives a replug
let device = null;
let busy = 0; // actions still talking to the keyboard
let backup = null;
let tab = 'lighting';
let layer = 0;
let painting = null;
let target = null; // key open in the picker

const macrosTab = createMacrosTab({
  $,
  memory: { bytes: MACRO_BYTES, used: macroUsedBytes },
  host: {
    redrawBoard: () => drawBoard(),
    state: () => history?.current,
    save: (slot, events) => run(() => controller.apply(s => { s.macros[slot].events = structuredClone(events); })),
  },
});

async function run(action, { quiet = false } = {}) {
  if (!quiet) $('banner').hidden = true;
  let ok = true;
  document.body.classList.toggle('busy', ++busy > 0);
  try {
    await action();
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
    state: () => history?.current,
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
    lighting: () => toProfile(history.current),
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

function button(label, onClick, pressed) {
  const el = Object.assign(document.createElement('button'), { type: 'button', textContent: label, onclick: onClick });
  if (pressed !== undefined) el.setAttribute('aria-pressed', pressed);
  return el;
}

function setSlider(id, value, text = value) {
  $(id).value = value;
  $(id).nextElementSibling.textContent = text;
}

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
  const state = history?.current;
  for (const [id, name] of [['panel', 'lighting'], ['keys-panel', 'keys'], ['macros-panel', 'macros'], ['settings-panel', 'settings'], ['extras-panel', 'extras'], ['app-panel', 'app']]) $(id).hidden = !connected || tab !== name;
  $('tabs').hidden = $('backup-bar').hidden = !connected;
  $('guide').hidden = connected;
  for (const el of $('tabs').children) el.setAttribute('aria-selected', el.dataset.tab === tab);
  $('backup-note').textContent = backup ? `Backup taken ${new Date(backup.createdAt).toLocaleString()}.` : 'No backup yet.';
  $('backup-restore').disabled = $('backup-export').disabled = !backup;
  $('connect').textContent = connected ? 'Reconnect' : 'Connect keyboard';
  $('undo').disabled = !connected || !history.canUndo;
  $('redo').disabled = !connected || !history.canRedo;
  $('restore').disabled = !connected;
  renderProfiles();
  drawBoard();
  extrasTab.render();
  appTab.render();
  if (!connected) return;
  const config = decodeConfig(state.config);
  renderLighting(state, config);
  renderKeys(state);
  macrosTab.render();
  renderSettings(config);
}

function renderLighting(state, config) {
  const effect = EFFECTS.find(e => e.id === config.effect) ?? { id: config.effect };
  const perKey = effect.id === PER_KEY_EFFECT;
  const values = config.effects[effect.id];
  $('effects').replaceChildren(...EFFECTS.map(e => button(e.name, () => editSettings(c => {
    c.effect = e.id;
    if (e.id === PER_KEY_EFFECT && !c.perKeyBrightness) c.perKeyBrightness = 4;
  }), e.id === effect.id)));
  $('effect-none').hidden = effect.id !== 0;
  $('brightness-row').hidden = !values && !perKey;
  $('speed-row').hidden = !effect.speed;
  $('colour-rows').hidden = !effect.colour;
  $('keys-level-row').hidden = !perKey;
  if (values || perKey) setSlider('brightness', perKey ? config.perKeyBrightness : values.brightness);
  if (effect.speed) setSlider('speed', values.speed);
  if (perKey) { const p = keysPercent(allKeyColours(state)); setSlider('keys-level', p, `${p}%`); }
  if (effect.colour) {
    $('swatches').replaceChildren(...COLOUR_SLOTS.map((name, slot) => {
      const el = button('', () => editSettings(c => { c.effects[effect.id].colour = slot; }), slot === values.colour);
      const label = slot === MULTICOLOUR ? name : `Colour ${slot + 1}`;
      el.title = label;
      el.setAttribute('aria-label', label);
      el.style.setProperty('--swatch', slot === MULTICOLOUR ? RAINBOW : rgbToHex(paletteColour(state.palette, effect.id, slot)));
      return el;
    }));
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
  $('side-modes').replaceChildren(...SIDE_MODES.map(m => button(m.name, () => editSettings(c => { c.side.mode = m.id; }), m === mode)));
  // The colours stay visible in every mode, so nobody has to find the right mode first.
  $('side-swatches').replaceChildren(...SIDE_COLOURS.map(({ id, name, hex }) => {
    const el = button('', () => editSettings(c => {
      c.side.colour = id;
      if (!mode?.colour) c.side.mode = SIDE_SOLID;
    }), Boolean(mode?.colour) && id === side.colour);
    el.title = name;
    el.setAttribute('aria-label', name);
    el.style.setProperty('--swatch', hex);
    return el;
  }));
  $('side-brightness-row').hidden = side.mode === SIDE_OFF;
  $('side-speed-row').hidden = !mode?.speed;
  setSlider('side-brightness', side.brightness);
  setSlider('side-speed', side.speed);
}

const changedIn = (state, l) => KEYS.filter(k => !same(state.layers[l][k.slot], FACTORY_LAYERS[l][k.slot])).length;

function renderKeys(state) {
  $('layers').replaceChildren(...LAYER_NAMES.map((name, i) => button(name, () => { layer = i; render(); }, i === layer)));
  const changed = changedIn(state, layer);
  $('layer-note').textContent = `${LAYER_NOTES[layer]} Click a key to change it.`;
  $('layer-changed').textContent = changed ? `${changed} key${changed === 1 ? ' differs' : 's differ'} from the factory default (marked with a dot).` : 'This layer is at the factory default.';
  $('layer-factory').disabled = same(state.layers[layer], FACTORY_LAYERS[layer]);
  $('keys-factory').disabled = same(state.layers, FACTORY_LAYERS);
}

const minutes = half => (half === 0 ? 'Never' : `${half / 2} minute${half === 2 ? '' : 's'}`);
function renderSettings(config) {
  const choices = [...new Set([0, 1, 2, 4, 6, 10, 20, 30, 40, 60, 120, config.sleepHalfMinutes])].sort((a, b) => a - b);
  $('sleep').replaceChildren(...choices.map(v => new Option(minutes(v), v)));
  $('sleep').value = config.sleepHalfMinutes;
  setSlider('debounce', config.debounce);
  setSlider('tap', config.tapMs, config.tapMs ? `${config.tapMs} ms` : 'Off');
}

// One board for every tab; what it shows depends on the open tab.
function drawBoard() {
  const state = history?.current;
  $('shared-board').hidden = !controller || !state || ['settings', 'extras', 'app'].includes(tab);
  if ($('shared-board').hidden) return;
  const config = decodeConfig(state.config);
  const single = effectColour(state, config);
  for (const el of $('board').children) {
    const key = KEYS.find(k => k.slot === Number(el.dataset.slot));
    let label = key.label;
    let small = '';
    let border = '';
    let classes = [];
    el.title = key.label;
    if (tab === 'lighting') {
      if (config.effect === PER_KEY_EFFECT) border = rgbToHex(keyColour(state.perkey, key.slot));
      else if (single) border = rgbToHex(single);
      else if (config.effect !== 0) border = `hsl(${(key.x / 16) * 330} 90% 60%)`;
    } else if (tab === 'keys') {
      const entry = state.layers[layer][key.slot];
      const nothing = same(entry, [0, 0, 0, 0]);
      label = nothing ? '·' : describe(entry);
      small = key.label;
      el.title = `${key.label}: ${describe(entry)}`;
      classes = [!same(entry, FACTORY_LAYERS[layer][key.slot]) && 'changed', isSpecial(entry) && 'special', nothing && 'dim'];
    } else {
      const l = state.layers.findIndex(entries => entries[key.slot][0] === 3);
      const macro = l < 0 ? null : state.layers[l][key.slot][3];
      label = macro === null ? key.label : `M${macro}`;
      small = macro === null ? '' : key.label;
      if (macro !== null) el.title = `${key.label} runs macro ${macro} (${LAYER_NAMES[l]})`;
      classes = [macro === null && 'dim', macro === macrosTab.slot && 'picked'];
    }
    el.replaceChildren(...[['span', label], ['small', small]].map(([tag, textContent]) => Object.assign(document.createElement(tag), { textContent })));
    el.className = ['key', 'keycap', ...classes].filter(Boolean).join(' ');
    el.style.borderColor = border;
    el.style.boxShadow = border ? `0 0 8px -2px ${border}` : 'none';
  }
  $('preview-note').textContent = tab === 'keys' ? '' : tab === 'macros' ? 'Keys that run a macro are labelled M0, M1 and so on. Click one to open that macro.'
    : config.effect === PER_KEY_EFFECT ? 'Your key colours. Click or drag over keys to paint them.' : 'Colours only. The animation shows on the keyboard.';
}

function buildBoard() {
  $('board').replaceChildren(...KEYS.map(key => {
    const el = button('', async event => {
      if (tab === 'keys') openPicker(key);
      else if (tab === 'lighting') { if (event.detail === 0) paint([key.slot]); } // detail 0: pressed from the keyboard; the pointer paints below
      else {
        const entry = history.current.layers.map(l => l[key.slot]).find(e => e[0] === 3);
        if (!entry || !history.current.macros?.[entry[3]]) return;
        if (macrosTab.dirty && !await ask('Discard the unsaved changes to this macro?')) return;
        macrosTab.select(entry[3]);
      }
    });
    el.className = 'key keycap';
    el.dataset.slot = key.slot;
    Object.assign(el.style, { left: `calc(var(--u) * ${key.x})`, top: `calc(var(--u) * ${key.y})`, width: `calc(var(--u) * ${key.w} - 4px)`, height: 'calc(var(--u) - 4px)' });
    return el;
  }));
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

function markUnderPointer(event) {
  const el = painting && document.elementFromPoint(event.clientX, event.clientY)?.closest('.key');
  if (!el) return;
  painting.add(Number(el.dataset.slot));
  el.style.borderColor = $('paint').value;
}
// A whole drag is one write and one undo step.
$('board').onpointerdown = event => {
  if (event.button !== 0 || tab !== 'lighting') return;
  event.preventDefault();
  painting = new Set();
  markUnderPointer(event);
};
window.addEventListener('pointermove', markUnderPointer);
window.addEventListener('pointerup', () => { if (painting?.size) paint([...painting]); painting = null; });
window.addEventListener('pointercancel', () => { painting = null; render(); });
$('paint-all').onclick = () => paint(KEYS.map(k => k.slot));

// Key picker
function fillPicker() {
  $('picker-list').replaceChildren(...catalog(history.current.macros, $('picker-search').value).flatMap(group => {
    const row = document.createElement('div');
    row.append(...group.items.map(i => button(i.name, () => choose(i.entry))));
    return [Object.assign(document.createElement('h3'), { textContent: group.label }), row];
  }));
}
function openPicker(key) {
  if (layer === 0 && key.slot === FN_SLOT) {
    $('status').textContent = 'The Fn key stays as it is, so the Fn layer can always be reached.';
    return;
  }
  target = key;
  const entry = history.current.layers[layer][key.slot];
  $('picker-title').textContent = `${key.label}, ${LAYER_NAMES[layer]} layer: now ${describe(entry)}`;
  $('picker-search').value = '';
  $('picker-factory').disabled = same(entry, FACTORY_LAYERS[layer][key.slot]);
  for (const box of $('combo-mods').querySelectorAll('input')) box.checked = false;
  $('combo-key').value = $('combo-second').value = 0;
  fillPicker();
  $('picker').showModal();
  $('picker-search').focus();
}
function choose(entry) {
  $('picker').close();
  const [l, { slot }] = [layer, target];
  edit(state => { state.layers[l][slot] = [...entry]; });
}
$('picker-search').oninput = fillPicker;
$('picker-factory').onclick = () => choose(FACTORY_LAYERS[layer][target.slot]);
$('combo-mods').append(...[[1, 'Ctrl'], [2, 'Shift'], [4, 'Alt'], [8, 'Win']].map(([bit, name]) => {
  const label = document.createElement('label');
  label.append(Object.assign(document.createElement('input'), { type: 'checkbox', value: bit }), ` ${name}`);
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
  if (await ask(`Put the ${LAYER_NAMES[l]} layer back to the factory default? You can undo this.`)) edit(state => { state.layers[l] = structuredClone(FACTORY_LAYERS[l]); });
};
$('keys-factory').onclick = async () => {
  if (await ask('Put every key on all four layers back to the factory default? You can undo this.')) edit(state => { state.layers = structuredClone(FACTORY_LAYERS); });
};

// Controls. "change" fires on release, so each adjustment is one write.
function slider(id, apply, show = v => v) {
  $(id).oninput = () => { $(id).nextElementSibling.textContent = show(Number($(id).value)); };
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
$('refresh').onclick = () => run(async () => { await controller.refresh(); $('status').textContent = 'Read from the keyboard again.'; });
for (const el of $('tabs').children) el.onclick = () => { tab = el.dataset.tab; render(); };

// Files
const download = (name, text) => run(async () => { $('status').textContent = await saveFile(name, text); });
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
  $('profile-select').replaceChildren(new Option(names.length ? 'Load a profile…' : 'No profiles yet', ''), ...names.map(n => new Option(n, n)));
  $('profile-select').disabled = !controller || !names.length;
  $('profile-save').disabled = !controller;
  $('profiles').replaceChildren(...names.map(name => {
    const box = Object.assign(document.createElement('span'), { className: 'profile' });
    const remove = button('✕', async () => { if (await ask(`Delete the profile "${name}"?`)) run(() => deleteProfile(localStorage, name)); });
    remove.setAttribute('aria-label', `Delete ${name}`);
    box.append(button(name, () => applyProfile(name)), remove);
    return box;
  }));
}
$('profile-select').onchange = () => { const name = $('profile-select').value; if (name) applyProfile(name); };
$('profile-save').onclick = () => { $('name-input').value = ''; $('name-dialog').showModal(); $('name-input').focus(); };
$('name-dialog').onclose = async () => {
  const name = $('name-input').value.trim();
  if ($('name-dialog').returnValue !== 'ok' || !name) return;
  if (Object.hasOwn(storedProfiles(), name) && !await ask(`Replace the profile "${name}"?`)) return;
  run(() => saveProfile(localStorage, name, history.current));
};
$('export').onclick = () => download('womier-l65-profiles.json', profileFile(storedProfiles()));
onFile('import', text => importProfiles(localStorage, text, history.current));

// Backup
function saveBackup(state) {
  const text = JSON.stringify(createBackup(state));
  const old = localStorage.getItem(BACKUP_KEY);
  if (old) localStorage.setItem(`${BACKUP_KEY}.previous`, old); // a newer backup never replaces the only older one
  localStorage.setItem(BACKUP_KEY, text);
  backup = parseBackup(text);
}
async function restore(saved) {
  if (!await ask('Restore this backup? Lighting, keys, macros and settings change to match it. You can undo this.')) return;
  await controller.apply(state => withBackup(state, saved.state));
}
$('backup-take').onclick = () => run(async () => { await controller.refresh(); saveBackup(history.current); $('status').textContent = 'Backup saved in this browser.'; });
$('backup-export').onclick = () => download('womier-l65-backup.json', localStorage.getItem(BACKUP_KEY));
$('backup-restore').onclick = () => run(() => restore(backup));
onFile('backup-import', text => restore(parseBackup(text)));

// Undo
$('undo').onclick = () => run(() => controller.undo());
$('redo').onclick = () => run(() => controller.redo());
$('restore').onclick = () => run(() => controller.restoreOriginal());
window.addEventListener('keydown', event => {
  if (!controller || !(event.ctrlKey || event.metaKey) || macrosTab.recording || document.querySelector('dialog[open]')) return;
  if (event.target.matches?.('input:not([type=range]):not([type=checkbox]):not([type=color]), textarea, select')) return;
  const key = event.key.toLowerCase();
  if (key !== 'z' && key !== 'y') return;
  event.preventDefault();
  run(() => (key === 'y' || event.shiftKey ? controller.redo() : controller.undo()));
});

// Connection
const showProgress = womier => (done, total) => {
  if (womier.wireless) $('status').textContent = `Reading the keyboard over 2.4G, ${done} of ${total}…`;
};
let connecting = false;
let cableCame = false; // plugged in while a sleeping wireless keyboard was still being waited for
async function connect(ask) {
  if (connecting) return;
  connecting = true;
  try {
    const raw = await openWomier(navigator.hid, { ask });
    if (!raw) {
      if (ask && !controller) $('status').textContent = 'No keyboard was picked. It is listed as "Gaming Keyboard" by cable and "2.4G Wireless Receiver" over 2.4G.';
      return;
    }
    await extrasTab.beforeReconnect();
    $('status').textContent = 'Reading the keyboard…';
    const womier = createWomier(raw);
    const state = await readState(womier, showProgress(womier));
    if (!history) history = createHistory(state);
    else if (!same(state, history.current)) history.commit(state);
    if (!backup) saveBackup(state);
    device = raw;
    keyboard = womier;
    controller = createWomierController({ womier, history });
    $('status').textContent = `Connected ${womier.wireless ? 'over 2.4G. Changes take a few seconds to save' : 'by cable'}. Your settings at first connection are kept as the original while this page stays open.`;
    extrasTab.connected();
  } catch (error) {
    $('status').textContent = 'Not connected.';
    throw error;
  } finally {
    connecting = false;
    if (cableCame) {
      cableCame = false;
      run(() => connect(false), { quiet: true });
    }
  }
}

try { backup = parseBackup(localStorage.getItem(BACKUP_KEY) ?? ''); } catch { backup = null; }
buildBoard();
labelCards();
if (navigator.hid) {
  $('connect').onclick = () => run(() => connect(true));
  navigator.hid.addEventListener('connect', event => {
    // Plugging the cable in takes over from the receiver.
    if (connecting) cableCame = !isReceiver(event.device);
    else if (!controller || (isReceiver(device) && !isReceiver(event.device))) run(() => connect(false), { quiet: true });
  });
  navigator.hid.addEventListener('disconnect', event => {
    if (event.device !== device) return;
    extrasTab.disconnected();
    controller = device = keyboard = null;
    $('status').textContent = 'Keyboard disconnected. Plug in the cable or the 2.4G receiver and connect again.';
    render();
  });
  run(() => connect(false));
} else {
  $('connect').disabled = true;
  $('status').textContent = 'Use Chrome or Edge on a desktop computer.';
  render();
}
