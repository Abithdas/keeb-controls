import { ask } from './platform.js';
import { FACTORY_KEYMAP } from './factory-keymap.js';
import { describeEntry, isProtected } from './keymap.js';
import { planRemap, withEntry, filterCatalog, shortName, FN_SLOT, changedSlots, withLayer } from './ui-remap.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const toEntry = k => ({ type: k.type, value1: k.value1, value2: k.value2, value3: k.value3 });

// The Keys tab. `host` supplies state, the stored backup and a way to write one change.
export function createKeysTab({ $, host }) {
  let layer = 0;
  let target = null; // slot being edited

  function render() {
    const state = host.state();
    const saved = host.backupState()?.keymap?.[layer];
    $('layers').replaceChildren(...['Layer 0: normal', 'Layer 1: hold Fn'].map((label, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.setAttribute('aria-pressed', i === layer);
      b.onclick = () => { layer = i; render(); };
      return b;
    }));
    const changed = changedSlots(state, host.backupState(), layer);
    $('layer-reset').disabled = !changed.length;
    $('layer-factory').disabled = !changedSlots(state, { keymap: FACTORY_KEYMAP }, layer).length;
    $('layer-changed').textContent = changed.length ? `${changed.length} key${changed.length === 1 ? ' differs' : 's differ'} from your backup on this layer (marked with a dot).` : 'This layer matches your backup.';
    host.redrawBoard();
  }

  // What the shared board shows for one key while this tab is open.
  function keyView(key) {
    const state = host.state();
    const saved = host.backupState()?.keymap?.[layer];
    const entry = state.keymap[layer][key.index];
    return {
      name: shortName(entry),
      title: `${key.label}: ${describeEntry(entry)}`,
      changed: Boolean(saved) && !same(entry, saved[key.index]),
      special: isProtected(entry) || key.index === FN_SLOT,
    };
  }

  function fillPicker() {
    const list = $('picker-list');
    list.replaceChildren(...filterCatalog($('picker-search').value).flatMap(group => {
      const head = Object.assign(document.createElement('h3'), { textContent: group.label });
      const row = document.createElement('div');
      row.append(...group.keycodes.map(k => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = k.name;
        b.onclick = () => choose(toEntry(k));
        return b;
      }));
      return [head, row];
    }));
  }

  function openPicker(key) {
    target = key;
    const entry = host.state().keymap[layer][key.index];
    $('picker-title').textContent = `${key.label} on layer ${layer}: now ${describeEntry(entry)}`;
    $('picker-search').value = '';
    $('picker-factory').disabled = same(FACTORY_KEYMAP[layer][key.index], entry);
    fillPicker();
    $('picker').showModal();
    $('picker-search').focus();
  }

  async function choose(entry) {
    const { index } = target;
    $('picker').close();
    const { warnings } = planRemap(host.state(), layer, index, entry);
    if (warnings.length && !await ask(`${warnings.join('\n\n')}\n\nChange it anyway?`)) return;
    await host.change(layer, index, entry);
  }

  $('layer-reset').onclick = async () => {
    const count = changedSlots(host.state(), host.backupState(), layer).length;
    if (!count || !await ask(`Put ${count} key${count === 1 ? '' : 's'} on layer ${layer} back to your backup? You can undo this.`)) return;
    await host.resetLayer(layer);
  };
  $('picker-factory').onclick = () => choose(FACTORY_KEYMAP[layer][target.index]);
  $('layer-factory').onclick = async () => {
    const count = changedSlots(host.state(), { keymap: FACTORY_KEYMAP }, layer).length;
    if (!count || !await ask(`Put ${count} key${count === 1 ? '' : 's'} on layer ${layer} back to the factory default? You can undo this.`)) return;
    await host.resetLayer(layer, { keymap: FACTORY_KEYMAP });
  };
  $('picker-search').oninput = fillPicker;
  return { render, keyView, pick: openPicker };
}
