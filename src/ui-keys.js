import { ask } from './platform.js';
import { FACTORY_KEYMAP } from './factory-keymap.js';
import { describeEntry, isProtected } from './keymap.js';
import { planRemap, withEntry, filterCatalog, shortName, FN_SLOT, changedSlots, withLayer } from './ui-remap.js';
import { choices } from './dom.js';
import { createPicker } from './ui-picker.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const toEntry = k => ({ type: k.type, value1: k.value1, value2: k.value2, value3: k.value3 });

// The Keys tab. `host` supplies state, the stored backup and a way to write one change.
export function createKeysTab({ $, host }) {
  let layer = 0;
  let target = null; // the key being changed

  function render() {
    const state = host.state();
    choices($('layers'), ['Normal', 'While holding Fn'].map((label, i) => ({ label, pressed: i === layer, press: () => { layer = i; render(); } })));
    const changed = changedSlots(state, host.backupState(), layer);
    $('layer-reset').disabled = !changed.length;
    $('layer-factory').disabled = !changedSlots(state, { keymap: FACTORY_KEYMAP }, layer).length;
    $('layer-note').textContent = `${layer ? 'What each key does while you hold Fn.' : 'What each key does on its own.'}${changed.length ? ` ${changed.length} changed since your backup.` : ''}`;
    const entry = target && state.keymap[layer][target.index];
    picker.render(target && { name: `${target.label} key`, now: describeEntry(entry), entry: toEntry(entry), factory: same(FACTORY_KEYMAP[layer][target.index], entry) });
    host.redrawBoard();
  }

  // What the shared board shows for one key while this tab is open.
  function keyView(key) {
    const state = host.state();
    const saved = host.backupState()?.keymap?.[layer];
    const entry = state.keymap[layer][key.index];
    return {
      name: shortName(entry),
      small: layer || !same(entry, FACTORY_KEYMAP[0][key.index]) ? key.label : '', // which key this is, unless the name already says it
      title: `${key.label}: ${describeEntry(entry)}`,
      changed: Boolean(saved) && !same(entry, saved[key.index]),
      special: isProtected(entry) || key.index === FN_SLOT,
      picked: key === target,
    };
  }

  const picker = createPicker({
    $, choose,
    catalog: search => filterCatalog(search).map(g => ({ label: g.label, items: g.keycodes.map(k => ({ name: k.name, entry: toEntry(k) })) })),
  });

  async function choose(entry) {
    const { index } = target;
    const { warnings } = planRemap(host.state(), layer, index, entry);
    if (warnings.length && !await ask(`${warnings.join('\n\n')}\n\nChange it anyway?`, 'Change key')) return;
    await host.change(layer, index, entry);
  }

  $('layer-reset').onclick = async () => {
    const count = changedSlots(host.state(), host.backupState(), layer).length;
    if (!count || !await ask(`Put ${count} key${count === 1 ? '' : 's'} on layer ${layer} back to your backup? You can undo this.`, 'Reset layer')) return;
    await host.resetLayer(layer);
  };
  $('picker-factory').onclick = () => choose(FACTORY_KEYMAP[layer][target.index]);
  $('layer-factory').onclick = async () => {
    const count = changedSlots(host.state(), { keymap: FACTORY_KEYMAP }, layer).length;
    if (!count || !await ask(`Put ${count} key${count === 1 ? '' : 's'} on layer ${layer} back to the factory default? You can undo this.`, 'Reset layer')) return;
    await host.resetLayer(layer, { keymap: FACTORY_KEYMAP });
  };
  return { render, keyView, pick: key => { target = key; render(); } };
}
