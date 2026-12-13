// The list of things a key can do, under the keyboard on the Keys tab. It stays open, so several keys can be set in a row.
import { choices } from './dom.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// `catalog(search)` gives [{ label, items: [{ name, entry }] }]; `choose(entry)` sets the selected key.
export function createPicker({ $, catalog, choose }) {
  let group = '';
  let selected = null;

  function draw() {
    const search = $('picker-search').value.trim();
    const groups = catalog(search);
    if (!groups.some(g => g.label === group)) group = groups[0]?.label ?? '';
    choices($('picker-groups'), groups.map(({ label }) => ({ label, pressed: !search && label === group, press: () => { group = label; $('picker-search').value = ''; draw(); $('picker-list').scrollTop = 0; } })));
    const items = search ? groups.flatMap(g => g.items) : groups.find(g => g.label === group)?.items ?? [];
    choices($('picker-list'), items.map(({ name, entry }) => ({ label: name, pressed: Boolean(selected) && same(entry, selected.entry), press: () => choose(entry) })));
    $('picker-none').hidden = items.length > 0;
  }
  $('picker-search').oninput = () => { draw(); $('picker-list').scrollTop = 0; };

  return {
    // `next`: { name, now, entry, factory, locked }, or null while no key is selected.
    render(next) {
      selected = next;
      $('picker-title').textContent = next ? next.name : 'No key selected';
      $('picker-now').textContent = next ? next.locked || `Now: ${next.now}` : 'Click a key on the keyboard above, then choose what it does.';
      $('picker').classList.toggle('waiting', !next || Boolean(next.locked));
      for (const part of document.querySelectorAll('[data-needs-key]')) part.inert = !next || Boolean(next.locked);
      $('picker-factory').disabled = !next || Boolean(next.locked) || next.factory;
      draw();
    },
  };
}
