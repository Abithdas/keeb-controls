// What a Womier key can do, in words. An entry is [type, modifiers, second key, key].
import { CATALOG } from '../catalog.js';

const clean = name => name.split('\n').pop().trim();
const group = label => CATALOG.find(g => g.label === label).keycodes.filter(k => clean(k.name));
const MODIFIERS = [[1, 'Ctrl'], [2, 'Shift'], [4, 'Alt'], [8, 'Win'], [16, 'Right Ctrl'], [32, 'Right Shift'], [64, 'Right Alt'], [128, 'Right Win']];
const NUMPAD = { 83: 'Num Lock' };

// Plain keys, in the order of the official app's list.
export const PLAIN_KEYS = group('Basic').filter(k => k.value1 === 0 && k.value2 !== 255)
  .map(k => ({ code: k.value2, name: NUMPAD[k.value2] ?? clean(k.name) }));

const item = (name, ...entry) => ({ name, entry });
const combo = (name, modifiers, key) => item(name, 0, modifiers, 0, key);

const GROUPS = [
  { label: 'Keys', items: [...PLAIN_KEYS.map(k => item(k.name, 0, 0, 0, k.code)), ...MODIFIERS.map(([bit, name]) => item(bit < 16 ? `Left ${name}` : name, 0, bit, 0, 0))] },
  { label: 'Media', items: group('Media').map(k => item(clean(k.name).replace('Srcreen', 'Screen').replace('Web-', 'Web '), 2, 0, k.value2, k.value1)) },
  { label: 'Mouse', items: [
    item('Left click', 1, 1, 1, 0), item('Right click', 1, 3, 1, 0), item('Middle click', 1, 2, 1, 0), item('Double click', 1, 1, 2, 50),
    item('Mouse forward', 1, 4, 1, 0), item('Mouse back', 1, 5, 1, 0), item('Scroll up', 1, 8, 0, 0), item('Scroll down', 1, 9, 0, 0)] },
  { label: 'Lighting', items: [
    item('Next effect', 8, 2, 0, 0), item('Brightness +', 8, 3, 1, 0), item('Brightness -', 8, 3, 2, 0),
    item('Speed +', 8, 4, 1, 0), item('Speed -', 8, 4, 2, 0), item('Side light mode', 8, 0, 0, 1)] },
  { label: 'Shortcuts', items: [
    combo('Select all', 1, 4), combo('Copy', 1, 6), combo('Paste', 1, 25), combo('Cut', 1, 27), combo('Undo', 1, 29), combo('Save', 1, 22),
    combo('Close window', 4, 61), combo('Show desktop', 8, 7), combo('Lock computer', 8, 15), combo('Run', 8, 21), combo('Task manager', 3, 41),
    combo('Zoom in', 8, 46), combo('Zoom out', 8, 45)] },
  { label: 'Keyboard', items: [item('Nothing', 0, 0, 0, 0), item('Hold for Fn 2', 13, 1, 0, 0), item('Win lock', 7, 0, 0, 1), item('Knob press', 7, 0, 0, 13)] },
];
export const MACRO_MODES = [[1, 'once'], [2, 'until released'], [4, 'until any key']];

// Only macros that hold something are offered.
export function catalog(macros, search = '') {
  const recorded = (macros ?? []).flatMap((m, n) => (m.events.length ? MACRO_MODES.map(([mode, label]) => item(`Macro ${n}, ${label}`, 3, mode, 1, n)) : []));
  const words = search.trim().toLowerCase();
  return [...GROUPS, { label: 'Macros', items: recorded }]
    .map(g => ({ ...g, items: g.items.filter(i => i.name.toLowerCase().includes(words) || g.label.toLowerCase().includes(words)) }))
    .filter(g => g.items.length);
}

const same = (a, b) => a.every((v, i) => v === b[i]);
const keyName = code => PLAIN_KEYS.find(k => k.code === code)?.name ?? `Key ${code}`;
const SHOWN_FIRST = GROUPS.filter(g => g.label !== 'Shortcuts').flatMap(g => g.items);

export function describe(entry) {
  const known = SHOWN_FIRST.find(i => same(i.entry, entry));
  if (known) return known.name;
  const [type, modifiers, second, key] = entry;
  if (type === 0) return [...MODIFIERS.filter(([bit]) => modifiers & bit).map(([, name]) => name), ...[second, key].filter(Boolean).map(keyName)].join(' + ');
  if (type === 13) return 'Fn';
  if (type === 3) return `Macro ${key}`;
  return { 1: 'Mouse action', 2: 'Media key', 7: 'Keyboard function', 8: 'Lighting control' }[type] ?? 'Special function';
}
export const isSpecial = entry => ![0, 2].includes(entry[0]);
