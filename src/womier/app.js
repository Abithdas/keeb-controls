// State, undo, backups and lighting profiles for the Womier L65.
import { BLOCKS, decodeConfig, encodeConfig, decodeLayer, encodeLayer, withPaletteMarker } from './protocol.js';
import { MACRO_BYTES, decodeMacros, encodeMacros } from './macros.js';
import { FN_SLOT } from './keyboard.js';
import { createEdits } from '../edits.js';

const PAGE = BLOCKS.macro.size;
const ENTRY_TYPES = [0, 1, 2, 3, 5, 7, 8, 13];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const joined = pages => Uint8Array.from(pages.flatMap(p => [...p]));

// State is plain arrays, so history, files and comparisons all work on it. `macros` is null when their form is unknown.
export async function readState(womier, progress) {
  const read = async () => {
    const raw = await womier.readAll(progress);
    let macros = null;
    try { macros = decodeMacros(joined(raw.macro)); } catch (error) { if (!(error instanceof RangeError)) throw error; }
    return { config: [...raw.config[0]], layers: raw.layer.map(decodeLayer), perkey: [...raw.perkey[0]], palette: [...raw.palette[0]], macros };
  };
  const first = await read();
  decodeConfig(first.config); // throws when this is not a settings block
  // By cable another program can mix up replies, so two reads must agree. Over 2.4G every packet is checked and a second read is slow.
  if (!womier.wireless && !same(first, await read())) throw new Error('The keyboard gave two different answers. Close the official Womier app, then reconnect');
  return first;
}

// The blocks that differ, the settings block last because writing it applies the others.
export function changedBlocks(next, before) {
  const steps = [];
  next.layers.forEach((layer, index) => { if (!same(layer, before?.layers[index])) steps.push({ name: 'layer', index, data: encodeLayer(layer) }); });
  if (!same(next.perkey, before?.perkey)) steps.push({ name: 'perkey', data: Uint8Array.from(next.perkey) });
  const palette = withPaletteMarker(next.palette);
  if (!same(palette, before?.palette)) steps.push({ name: 'palette', data: Uint8Array.from(palette) });
  if (next.macros && !same(next.macros, before?.macros)) {
    const bytes = encodeMacros(next.macros);
    const old = before?.macros ? encodeMacros(before.macros) : null;
    for (let at = 0; at < MACRO_BYTES; at += PAGE) {
      const data = bytes.slice(at, at + PAGE);
      if (!old || data.some((b, i) => b !== old[at + i])) steps.push({ name: 'macro', index: at / PAGE, data });
    }
  }
  if (steps.length || !same(next.config, before?.config)) steps.push({ name: 'config', data: Uint8Array.from(next.config) });
  return steps;
}

export function validateState(state) {
  const bytes = (list, size) => Array.isArray(list) && list.length === size && list.every(b => Number.isInteger(b) && b >= 0 && b <= 255);
  if (!bytes(state?.config, BLOCKS.config.size) || !bytes(state.perkey, BLOCKS.perkey.size) || !bytes(state.palette, BLOCKS.palette.size)) throw new RangeError('The lighting data is damaged');
  decodeConfig(state.config);
  if (!Array.isArray(state.layers) || state.layers.length !== BLOCKS.layer.indexes) throw new RangeError('The key layers are damaged');
  for (const layer of state.layers) {
    if (!Array.isArray(layer) || !layer.every(Array.isArray)) throw new RangeError('The key layers are damaged');
    encodeLayer(layer);
    if (!layer.every(e => ENTRY_TYPES.includes(e[0]))) throw new RangeError('A key holds something this app does not know');
  }
  if (state.macros !== null) encodeMacros(state.macros);
}

// Rules for changes made here. Undo and the original skip them, because the keyboard itself held those.
function checkChange(next, before) {
  validateState(next);
  if (next.layers[0][FN_SLOT][0] !== 13 && before.layers[0][FN_SLOT][0] === 13) throw new RangeError('The Fn key cannot be changed, or the Fn layer could not be reached');
  next.layers.flat().forEach(([type, , , n]) => {
    if (type === 3 && before.macros?.[n]?.events.length && !next.macros?.[n]?.events.length) throw new RangeError(`A key still runs macro ${n}. Change that key first, then clear the macro`);
  });
}

// `fresh`: for this many ms after a save, the settings that save read back still count as what the keyboard holds.
export function createWomierController({ womier, history, fresh = 500 }) {
  let queue = Promise.resolve();
  let checkedAt = -Infinity;
  let unsure = false; // a write failed, so the keyboard may differ from history
  const enqueue = job => {
    const result = queue.then(job);
    queue = result.catch(() => {});
    return result;
  };

  async function write(next) {
    const steps = changedBlocks(next, unsure ? null : history.current);
    if (!steps.length) return;
    unsure = true;
    await womier.writeBlocks(steps);
    unsure = false;
    checkedAt = Date.now();
  }

  // Fn shortcuts change the settings without telling the page, so look before writing over them.
  async function catchUp() {
    if (unsure || Date.now() - checkedAt < fresh) return;
    const config = [...await womier.read('config')];
    if (!same(config, history.current.config)) history.commit({ ...history.current, config });
  }

  const edits = createEdits({ history, enqueue, prepare: catchUp, save: write });

  return {
    get shown() { return edits.shown; },
    get saving() { return edits.saving; },
    // `edit` changes a copy of the state that is current at write time, or returns a new one.
    apply: edit => edits.add(h => {
      const before = h.current;
      const draft = h.current;
      const next = edit(draft) ?? draft;
      checkChange(next, before);
      if (same(next, before)) return;
      next.palette = withPaletteMarker(next.palette);
      h.commit(next);
    }),
    undo: () => edits.add(h => h.undo()),
    redo: () => edits.add(h => h.redo()),
    restoreOriginal: () => edits.add(h => { if (!same(h.original, h.current)) h.commit(h.original); }),
    refresh: progress => enqueue(async () => {
      const state = await readState(womier, progress);
      unsure = false;
      if (!same(state, history.current)) history.commit(state);
    }),
  };
}

export const editConfig = (state, change) => {
  const config = decodeConfig(state.config);
  change(config);
  state.config = [...encodeConfig(state.config, config)];
};

const BACKUP = 'womier-l65-backup';
export const createBackup = (state, now = new Date()) => ({ app: BACKUP, version: 1, createdAt: now.toISOString(), state: structuredClone(state) });

function parse(json, app, what) {
  let data;
  try { data = JSON.parse(json); } catch { throw new RangeError(`That file is not a ${what}`); }
  if (data?.app !== app) throw new RangeError(`That file is not a Womier L65 ${what}`);
  return data;
}

export function parseBackup(json) {
  const data = parse(json, BACKUP, 'backup');
  try { validateState(data.state); } catch (e) { throw new RangeError(`That backup is damaged: ${e.message}`); }
  return { createdAt: data.createdAt, state: data.state };
}

// Only settings this app understands come out of a file; every other byte stays as the keyboard has it.
export function withBackup(state, backup) {
  const saved = decodeConfig(backup.config);
  return {
    ...structuredClone(backup),
    config: [...encodeConfig(state.config, saved)],
    macros: state.macros && (backup.macros ?? state.macros),
  };
}

const PROFILES = 'womier-l65-profiles';
export const toProfile = ({ config, perkey, palette }) => structuredClone({ config, perkey, palette });

export function withProfile(state, profile) {
  editConfig(state, config => {
    const { effect, effects, side, perKeyBrightness } = decodeConfig(profile.config);
    Object.assign(config, { effect, effects, side, perKeyBrightness });
  });
  const next = { ...state, perkey: [...profile.perkey], palette: [...profile.palette] };
  validateState(next);
  return next;
}

export function loadProfiles(store) {
  const text = store.getItem(PROFILES);
  return text ? parse(text, PROFILES, 'profile file').profiles : {};
}
const keep = (store, profiles) => store.setItem(PROFILES, JSON.stringify({ app: PROFILES, profiles }));
export const saveProfile = (store, name, state) => keep(store, { ...loadProfiles(store), [name]: toProfile(state) });
export function deleteProfile(store, name) {
  const { [name]: gone, ...rest } = loadProfiles(store);
  keep(store, rest);
}

// One bad profile rejects the whole file. A name already in use gets a number.
export function importProfiles(store, json, state) {
  const { profiles } = parse(json, PROFILES, 'profile file');
  if (profiles === null || typeof profiles !== 'object' || Array.isArray(profiles)) throw new RangeError('That profile file is damaged');
  const all = loadProfiles(store);
  for (const [name, profile] of Object.entries(profiles)) {
    if (!Array.isArray(profile?.config) || !Array.isArray(profile.perkey) || !Array.isArray(profile.palette)) throw new RangeError('That profile file is damaged');
    withProfile(structuredClone(state), profile);
    let free = name;
    for (let n = 2; Object.hasOwn(all, free) && !same(all[free], toProfile(profile)); n++) free = `${name} (${n})`;
    all[free] = toProfile(profile);
  }
  keep(store, all);
}
