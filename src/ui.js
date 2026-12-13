import { ask, saveFile } from './platform.js';
import { connect } from './device.js';
import { createController } from './app.js';
import { createBackup, parseBackup, readFullState, backupWarnings } from './backup.js';
import { readInfo } from './settings.js';
import { withEntry, withLayer } from './ui-remap.js';
import { createKeysTab } from './ui-keys.js';
import { createMacrosTab } from './ui-macros.js';
import { createSettingsTab } from './ui-settings.js';
import { createAppTab } from './app-tab.js';
import { labelCards, showConnection } from './connections.js';
import { createHistory, lightingOnly, saveProfile, loadProfiles, exportProfiles, importProfiles } from './history.js';
import { validateState } from './protocol.js';
import { EFFECTS, effectInfo, KEYS, CUSTOM } from './keyboard.js';
import { rgbToHex, hexToRgb, hexToHsv, hsvToHex, valueToPercent, percentToValue, keysPercent, scaleKeys } from './color.js';

const $ = id => document.getElementById(id);
const CLOSE_HINT = 'Close the official Lethal Black app, then reconnect';

let device = null;
let controller = null;
let history = null; // kept across reconnects so undo and the original survive a replug
let painting = null; // slot indexes under the current drag
let info = null;
let backup = null; // the stored backup, parsed
const BACKUP_KEY = 'rogue65.backup';
let tab = 'lighting';
const KEYS_PER_LAYER = 75;
const NIGHT_PERCENT = 15;
const SHOWN = KEYS.map(k => k.index); // only these slots are drawn and paintable
const keysTab = createKeysTab({
  $,
  host: {
    state: () => history?.current,
    backupState: () => backup?.state,
    redrawBoard: () => drawBoard(),
    resetLayer: (layer, source = backup.state) => run(() => controller.apply(s => withLayer(s, source, layer))),
    change: (layer, slot, entry) => run(() => controller.apply(s => withEntry(s, layer, slot, entry))),
  },
});
const settingsTab = createSettingsTab({
  $,
  host: {
    state: () => history?.current,
    info: () => info,
    fail: error => { showError(error); },
    refreshInfo: () => run(async () => { info = await readInfo(device); }),
    setSleep: seconds => run(() => controller.apply(s => ({ ...s, sleep: seconds }))),
    clearMacros: () => run(() => controller.apply(s => ({ ...s, macros: s.macros.map(() => ({ events: [] })) }))),
    factoryReset: async text => {
      const ok = await run(() => controller.factoryReset(text));
      if (ok) {
        $('status').textContent = 'Reset sent. If the keyboard restarts, plug it in and connect again; your settings before the reset can be restored with Undo.';
        await run(() => controller.refresh());
      }
    },
  },
});
const macrosTab = createMacrosTab({
  $,
  host: {
    redrawBoard: () => drawBoard(),
    state: () => history?.current,
    save: (slot, events) => run(() => controller.apply(s => {
      const next = structuredClone(s);
      next.macros[slot] = { events };
      return next;
    })),
  },
});

const putLighting = light => {
  validateState(light);
  return controller.apply(light);
};
const appTab = createAppTab({
  $,
  host: {
    keyboard: 'rogue65', run,
    ready: () => Boolean(controller),
    profiles: () => Object.fromEntries(Object.entries(loadProfiles(localStorage)).map(([name, state]) => [name, lightingOnly(state)])),
    lighting: () => lightingOnly(history.current),
    apply: async light => { await putLighting(light); render(); },
    night({ effect, keys }, mode) {
      if (mode === 'off') return { effect: { ...effect, mode: 0, color: 0 }, keys };
      return {
        effect: { ...effect, brightness: Math.min(effect.brightness, 1), v: Math.min(effect.v, percentToValue(NIGHT_PERCENT)) },
        keys: keysPercent(keys, SHOWN) > NIGHT_PERCENT ? scaleKeys(keys, NIGHT_PERCENT, SHOWN) : keys,
      };
    },
    paint: colour => edit((effect, state) => {
      for (const key of KEYS) state.keys[key.index] = colour(key);
      effect.mode = CUSTOM;
    }),
    profileFile: name => JSON.stringify({ [name]: lightingOnly(loadProfiles(localStorage)[name]) }),
    importFile: text => importProfiles(localStorage, text, validateState),
  },
});

function showError(error) {
  const text = error.message.includes('Lethal Black') || error instanceof RangeError || error instanceof SyntaxError
    ? error.message
    : `${error.message}. If this keeps happening: ${CLOSE_HINT}.`;
  $('banner').textContent = text;
  $('banner').hidden = false;
}

async function run(action, { quiet = false } = {}) {
  if (!quiet) $('banner').hidden = true;
  let ok = true;
  try {
    await action();
  } catch (error) {
    showError(error);
    ok = false;
  }
  render();
  return ok;
}

// Every change from a control goes through here.
const edit = change => run(() => controller.apply(state => {
  change(state.effect, state);
  state.effect.type = 1;
  state.effect.colorIndex = 0;
  if (state.effect.mode === 0) state.effect.color = 0;
  return state;
}));

function button(label, onClick, pressed) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  if (pressed !== undefined) el.setAttribute('aria-pressed', pressed);
  el.onclick = onClick;
  return el;
}

function render() {
  const connected = Boolean(controller);
  showConnection(connected ? 'cable' : '');
  const state = history?.current;
  $('panel').hidden = !connected || tab !== 'lighting';
  $('keys-panel').hidden = !connected || tab !== 'keys';
  $('macros-panel').hidden = !connected || tab !== 'macros';
  $('settings-panel').hidden = !connected || tab !== 'settings';
  appTab.panel.hidden = !connected || tab !== 'app';
  $('tabs').hidden = !connected;
  $('backup-bar').hidden = !connected;
  for (const el of $('tabs').children) el.setAttribute('aria-selected', el.dataset.tab === tab);
  $('backup-note').textContent = backup
    ? `Backup taken ${new Date(backup.createdAt).toLocaleString()} (firmware ${backup.firmware}).`
    : 'No backup yet.';
  $('backup-restore').disabled = !backup;
  $('guide').hidden = connected && Boolean(backup);
  for (const li of $('guide-steps').children) {
    li.classList.toggle('done', (li.dataset.step === 'connect' && connected) || (li.dataset.step === 'backup' && Boolean(backup)) || (connected && ['app', 'cable'].includes(li.dataset.step)));
  }
  $('connect').textContent = connected ? 'Reconnect' : 'Connect keyboard';
  $('undo').disabled = !connected || !history.canUndo;
  $('redo').disabled = !connected || !history.canRedo;
  $('restore').disabled = !connected || !history.original;
  renderProfiles();
  appTab.render();
  drawBoard();
  if (!connected || !state) return;

  const { effect, keys } = state;
  const mode = effectInfo(effect.mode);

  $('effects').replaceChildren(...EFFECTS.map(e => button(e.name, () => edit(s => {
    // Coming from Off, the colour flag is 0; start with the saved colour instead of rainbow.
    if (s.mode === 0 && e.color) s.color = 1;
    s.mode = e.mode;
  }), e.mode === effect.mode)));

  for (const name of ['brightness', 'speed']) {
    $(`${name}-row`).hidden = !mode[name];
    $(name).value = effect[name];
    $(name).nextElementSibling.textContent = effect[name];
  }
  $('direction-row').hidden = !mode.direction;
  $('directions').replaceChildren(...(mode.direction ?? []).map((label, value) =>
    button(label, () => edit(s => { s.direction = value; }), effect.direction === value)));
  $('rainbow-row').hidden = !mode.color;
  $('rainbow').checked = effect.color === 0;
  $('color-row').hidden = !mode.color || effect.color === 0;
  $('color').value = hsvToHex(effect);

  const chosenColour = mode.color && effect.color === 1;
  $('value-row').hidden = !chosenColour;
  // The 0-4 level did nothing on the real keyboard when a colour is chosen; the percentage is the real brightness.
  // Custom has no keyboard brightness that works either; the slider scales every key colour instead.
  const custom = effect.mode === CUSTOM;
  $('keys-value-row').hidden = !custom;
  $('brightness-row').hidden = !mode.brightness || chosenColour || custom;
  $('keys-value').value = keysPercent(keys, SHOWN);
  $('keys-value').nextElementSibling.textContent = `${keysPercent(keys, SHOWN)}%`;
  $('value').value = valueToPercent(effect.v);
  $('value').nextElementSibling.textContent = `${valueToPercent(effect.v)}%`;
  $('dark-warning').hidden = !chosenColour || effect.v >= 13;
  keysTab.render();
  macrosTab.render();
  settingsTab.render();
}

// One board for every tab; what it shows depends on the open tab.
function drawBoard() {
  const state = history?.current;
  $('shared-board').hidden = !controller || !state || tab === 'settings' || tab === 'app';
  if (!state || $('shared-board').hidden) return;
  const { effect, keys } = state;
  const info = effectInfo(effect.mode);
  const single = info.color && effect.color ? hsvToHex(effect) : null;
  const macroSlot = macrosTab.slot;
  for (const el of $('board').children) {
    const key = KEYS.find(k => k.index === Number(el.dataset.index));
    let label = key.label;
    let small = '';
    let border = 'var(--line)';
    let glow = 'none';
    let classes = [];
    if (tab === 'lighting') {
      if (effect.mode === CUSTOM) border = rgbToHex(keys[key.index]);
      else if (single) border = single;
      else if (effect.mode !== 0) border = `hsl(${(Number(el.dataset.x) / 16) * 330} 90% 60%)`;
      glow = effect.mode === 0 ? 'none' : `0 0 8px -2px ${border}`;
      el.title = key.label;
    } else if (tab === 'keys') {
      const view = keysTab.keyView(key);
      label = view.name;
      small = key.label;
      el.title = view.title;
      classes = [view.changed && 'changed', view.special && 'special'];
    } else {
      // Macros: show which keys run a macro; the open macro's keys are lit.
      const found = state.keymap?.map((layer, l) => ({ e: layer[key.index], l })).find(x => x.e.type === 96);
      label = found ? `M${found.e.value1}${found.l ? ' Fn' : ''}` : key.label;
      small = found ? key.label : '';
      classes = [!found && 'dim', found?.e.value1 === macroSlot && 'picked'];
      el.title = found ? `${key.label} runs macro ${found.e.value1}${found.l ? ' (hold Fn)' : ''}` : key.label;
    }
    el.replaceChildren(
      Object.assign(document.createElement('span'), { textContent: label }),
      Object.assign(document.createElement('small'), { textContent: small }));
    el.className = ['key', 'keycap', ...classes].filter(Boolean).join(' ');
    el.style.borderColor = border === 'var(--line)' ? '' : border;
    el.style.boxShadow = glow;
  }
  $('preview-note').textContent = tab === 'keys' ? 'Click a key to choose what it does.'
    : tab === 'macros' ? 'Keys that run a macro are labelled M0, M1 and so on. Click one to open that macro.'
    : effect.mode === CUSTOM || effect.mode <= 1 ? 'Preview of your colours. Click or drag over keys to paint them.'
    : 'Colours only. The animation shows on the keyboard.';
}

function applyProfile(state) {
  return run(() => putLighting(lightingOnly(state))); // profiles saved by older versions may carry more
}

async function saveCurrentAs(name) {
  if (name in loadProfiles(localStorage) && !await ask(`Replace the profile "${name}"?`)) return;
  const { effect, keys } = history.current; // lighting only: loading a profile never remaps keys
  saveProfile(localStorage, name, { effect, keys });
}

function renderProfiles() {
  const profiles = Object.entries(loadProfiles(localStorage));
  const select = $('profile-select');
  select.replaceChildren(new Option(profiles.length ? 'Load a profile…' : 'No profiles yet', ''), ...profiles.map(([name]) => new Option(name, name)));
  select.disabled = !controller || !profiles.length;
  $('profile-save').disabled = !controller;
  $('profiles').replaceChildren(...profiles.map(([name, state]) => button(name, () => run(async () => {
    validateState(state);
    await controller.apply(state);
  }))));
}

function buildBoard() {
  $('board').replaceChildren(...KEYS.map(key => {
    const el = button('', null);
    el.className = 'key keycap';
    el.dataset.index = key.index;
    el.dataset.x = key.x;
    el.style.left = `calc(var(--u) * ${key.x})`;
    el.style.top = `calc(var(--u) * ${key.y})`;
    el.style.width = `calc(var(--u) * ${key.w} - 4px)`;
    el.style.height = 'calc(var(--u) - 4px)';
    // Pointer painting is handled on the board; a click with detail 0 came from the keyboard.
    el.onclick = async event => {
      if (tab === 'lighting') { if (event.detail === 0) paint([key.index]); }
      else if (tab === 'keys') keysTab.pick(key);
      else if (tab === 'macros') {
        const found = history.current.keymap?.flat().find((e, i) => e.type === 96 && i % KEYS_PER_LAYER === key.index);
        if (!found || !history.current.macros || found.value1 >= history.current.macros.length) return;
        if (macrosTab.dirty && !await ask('Discard the unsaved changes to this macro?')) return;
        macrosTab.select(found.value1);
      }
    };
    return el;
  }));
}

function paint(indexes) {
  const colour = hexToRgb($('paint').value);
  edit((effect, state) => {
    // Outside Custom the stored key colours are not what is showing, but they are kept for other keys.
    for (const i of indexes) state.keys[i] = colour;
    effect.mode = CUSTOM;
  });
}

function markUnderPointer(event) {
  const el = document.elementFromPoint(event.clientX, event.clientY)?.closest('.key');
  if (!painting || !el) return;
  painting.add(Number(el.dataset.index));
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
window.addEventListener('pointerup', () => {
  if (painting?.size) paint([...painting]);
  painting = null;
});
window.addEventListener('pointercancel', () => { painting = null; render(); });

let connecting = false;

// ask: false connects only to a keyboard the browser already approved, so there is no picker.
async function openKeyboard(ask) {
  if (connecting) return;
  connecting = true;
  try {
    await openKeyboardNow(ask);
  } finally {
    connecting = false;
  }
}

async function openKeyboardNow(ask) {
  if (ask) {
    await device?.close().catch(() => {});
    device = controller = null;
  }
  const next = await connect(navigator.hid, { ask });
  if (!next) return;
  try {
    info = await readInfo(next);
    const options = { backupRequired: true, firmware: info.firmware };
    if (history) {
      const resumed = createController({ device: next, history, ...options });
      await resumed.refresh();
      controller = resumed;
    } else {
      history = createHistory(await readFullState(next));
      controller = createController({ device: next, history, ...options });
      // Keep an existing backup: it is the oldest known-good state. Only the first ever connect, or Take backup, writes one.
      if (!backup) saveBackup(history.current);
    }
    if (backup) controller.markBackedUp();
  } catch (error) {
    await next.close().catch(() => {});
    throw error;
  }
  device = next;
  device.onDisconnect = () => {
    device = controller = null;
    $('status').textContent = 'Keyboard disconnected. Plug it in and connect again.';
    render();
  };
  // The keyboard announces Fn lighting shortcuts; read them so undo stays accurate.
  let pending;
  device.onExternalChange = () => {
    clearTimeout(pending);
    pending = setTimeout(() => controller && run(() => controller.refresh(), { quiet: true }), 300);
  };
  $('status').textContent = 'Connected. Your lighting at first connection is saved as the original while this page stays open.';
}

$('connect').onclick = () => run(() => openKeyboard(true));

function saveBackup(state) {
  const made = createBackup(state, info);
  // Keep the one before, so a bad backup never replaces the only good original.
  const old = localStorage.getItem(BACKUP_KEY);
  if (old) localStorage.setItem(`${BACKUP_KEY}.previous`, old);
  localStorage.setItem(BACKUP_KEY, JSON.stringify(made));
  backup = parseBackup(JSON.stringify(made));
  controller?.markBackedUp();
  return made;
}

// A fresh read from the keyboard, so the backup is what it really holds.
$('backup-take').onclick = () => run(async () => {
  saveBackup(await readFullState(device));
  $('status').textContent = 'Backup saved in this browser.';
});
const download = (name, text) => run(async () => { $('status').textContent = await saveFile(name, text); });
$('backup-export').onclick = () => { if (backup) download('rogue65-backup.json', localStorage.getItem(BACKUP_KEY)); };
async function restore(parsed) {
  const warnings = backupWarnings(parsed.state);
  const extra = warnings.length ? ['', '', 'Warning:', ...warnings.map(w => `- ${w}`)].join('\n') : '';
  if (!await ask(`Restore this backup? The keyboard is changed to match it. You can undo this.${extra}`)) return;
  const { warning } = await controller.restoreBackup(parsed);
  if (warning) $('status').textContent = warning;
}
$('backup-restore').onclick = () => run(() => restore(backup));
$('backup-import').onchange = () => run(async () => {
  const [file] = $('backup-import').files;
  $('backup-import').value = '';
  if (file) await restore(parseBackup(await file.text()));
});

for (const el of $('tabs').children) el.onclick = () => { tab = el.dataset.tab; render(); };

$('undo').onclick = () => run(() => controller.undo());
$('redo').onclick = () => run(() => controller.redo());
$('restore').onclick = () => run(() => controller.restoreOriginal());
window.addEventListener('keydown', event => {
  if (!controller || !(event.ctrlKey || event.metaKey) || event.target.matches?.('input:not([type=range]):not([type=checkbox]):not([type=color]), textarea, select') || macrosTab.recording) return;
  const key = event.key.toLowerCase();
  const redo = key === 'y' || (key === 'z' && event.shiftKey);
  if (!redo && key !== 'z') return;
  event.preventDefault();
  run(() => (redo ? controller.redo() : controller.undo()));
});

// "change" fires when a slider or colour picker is released, so each adjustment is one write.
for (const name of ['brightness', 'speed']) {
  $(name).oninput = () => { $(name).nextElementSibling.textContent = $(name).value; };
  $(name).onchange = () => { const value = Number($(name).value); edit(s => { s[name] = value; }); };
}
$('value').oninput = () => { $('value').nextElementSibling.textContent = `${$('value').value}%`; };
$('value').onchange = () => { const v = percentToValue(Number($('value').value)); edit(s => { s.v = v; }); };
$('keys-value').oninput = () => { $('keys-value').nextElementSibling.textContent = `${$('keys-value').value}%`; };
$('keys-value').onchange = () => { const p = Number($('keys-value').value); edit((e, s) => { s.keys = scaleKeys(s.keys, p, SHOWN); }); };
$('rainbow').onchange = () => { const on = $('rainbow').checked; edit(s => { s.color = on ? 0 : 1; }); };
$('color').onchange = () => { const hsv = hexToHsv($('color').value); edit(s => Object.assign(s, hsv, { color: 1 })); };
$('paint-all').onclick = () => paint(KEYS.map(k => k.index));

$('save-form').onsubmit = event => {
  event.preventDefault();
  const name = $('profile-name').value.trim();
  if (!name) return;
  run(() => {
    saveCurrentAs(name);
    $('profile-name').value = '';
  });
};
$('profile-select').onchange = () => {
  const name = $('profile-select').value;
  $('profile-select').value = '';
  const state = name && loadProfiles(localStorage)[name];
  if (state) applyProfile(state);
};
$('profile-save').onclick = () => {
  $('name-input').value = '';
  $('name-dialog').showModal();
  $('name-input').focus();
};
$('name-dialog').onclose = () => {
  const name = $('name-input').value.trim();
  if ($('name-dialog').returnValue === 'ok' && name) run(() => saveCurrentAs(name.slice(0, 40)));
};
$('export').onclick = () => download('rogue65-profiles.json', exportProfiles(localStorage));
$('import').onchange = () => run(async () => {
  const [file] = $('import').files;
  $('import').value = '';
  if (file) importProfiles(localStorage, await file.text(), validateState);
});

try { backup = parseBackup(localStorage.getItem(BACKUP_KEY) ?? ''); } catch { backup = null; }
buildBoard();
labelCards();
if (navigator.hid) {
  // Connect on load and whenever the keyboard is plugged in, once it has been approved.
  run(() => openKeyboard(false));
  navigator.hid.addEventListener('connect', () => { if (!controller) run(() => openKeyboard(false), { quiet: true }); });
}
if (!navigator.hid) {
  $('connect').disabled = true;
  $('status').textContent = 'Use Chrome or Edge on a desktop computer.';
}
render();
