import { CATALOG } from './catalog.js';
import { isProtected, describeEntry } from './keymap.js';

export const FN_SLOT = 71;

// Pure: what a person should be told before this remap is written.
export function planRemap(state, layer, slot, entry) {
  const warnings = [];
  const old = state.keymap[layer][slot];
  if (slot === FN_SLOT) {
    warnings.push(`Slot ${slot} is the Fn key. Changing it on layer ${layer} can remove the way to reach the Fn layer.`);
  }
  if (isProtected(old)) {
    warnings.push(`Slot ${slot} holds a protected assignment (type ${old.type}) that the official app never offers.`);
  }
  if (layer === 0) {
    const others = state.keymap[0].filter((e, i) => i !== slot);
    if (!others.some(e => e.type === 32) && entry.type !== 32) {
      warnings.push('This leaves layer 0 without any standard key, so the keyboard could not type.');
    }
  }
  return { warnings };
}

export function withEntry(state, layer, slot, entry) {
  const next = structuredClone(state);
  next.keymap[layer][slot] = { ...entry };
  return next;
}

const pickable = k => k.type !== 19;

// Groups matching the search text; empty groups are dropped.
// The official list has nameless spacers that all mean "no key": show that once, with a name.
const named = (k, i, all) => (k.name.trim() ? k : all.findIndex(other => !other.name.trim()) === i && { ...k, name: 'No key' });
export function filterCatalog(text) {
  const q = text.trim().toLowerCase();
  return CATALOG
    .map(g => ({ ...g, keycodes: g.keycodes.map(named).filter(k => k && pickable(k) && k.name.toLowerCase().includes(q)) }))
    .filter(g => g.keycodes.length);
}

export const shortName = entry => {
  const name = describeEntry(entry);
  return name.length > 7 ? name.replace(/^(Numpad|Media|Mouse) ?/, '') : name;
};

const sameEntry = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Slots on `layer` that differ from the backup.
export const changedSlots = (state, saved, layer) => saved?.keymap
  ? state.keymap[layer].flatMap((e, i) => (sameEntry(e, saved.keymap[layer][i]) ? [] : [i]))
  : [];

// A copy of `state` with one layer put back to what the backup holds.
export function withLayer(state, saved, layer) {
  const next = structuredClone(state);
  next.keymap[layer] = structuredClone(saved.keymap[layer]);
  return next;
}
