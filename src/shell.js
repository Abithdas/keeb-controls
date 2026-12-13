// The frame both keyboards share: icons, the side menu, the views inside a panel, and short messages.
const SVG = 'http://www.w3.org/2000/svg';
const ICONS = {
  lighting: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4',
  keys: 'M4.5 6h15A1.5 1.5 0 0 1 21 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5v-9A1.5 1.5 0 0 1 4.5 6zM7 10h.01M10.3 10h.01M13.7 10h.01M17 10h.01M8 14h8',
  macros: 'M4 7h12M4 12h6M4 17h6M14 11.5v7l5.5-3.5z',
  knob: 'M12 6.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM12 6.5V10M5 18.5a9.5 9.5 0 1 1 14 0',
  settings: 'M4 8h8M18 8h2M4 16h2M12 16h8M15 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM9 13.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  automation: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.2l2.8 1.8',
  app: 'M4.5 5h15A1.5 1.5 0 0 1 21 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-11A1.5 1.5 0 0 1 4.5 5zM3 9.5h18',
  undo: 'M8 5 4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11h-3',
  redo: 'M16 5l4 4-4 4M20 9H10a5.5 5.5 0 0 0 0 11h3',
  cable: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
  wireless: 'M4.5 10a11 11 0 0 1 15 0M7.7 13.5a6.4 6.4 0 0 1 8.6 0M11.2 17.6a.8.8 0 1 0 1.6 0a.8.8 0 1 0-1.6 0',
  close: 'M7 7l10 10M17 7 7 17',
  up: 'M7 14l5-5 5 5',
  down: 'M7 10l5 5 5-5',
};

export function icon(name) {
  const box = document.createElement('span');
  box.className = 'icon';
  const svg = document.createElementNS(SVG, 'svg');
  const path = document.createElementNS(SVG, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  box.append(svg);
  return box;
}
// A small button that shows only an icon; `label` is its hint and its name for screen readers.
export function iconButton(name, label, onclick, extra = {}) {
  const el = Object.assign(document.createElement('button'), { type: 'button', className: 'icon-button', title: label, ariaLabel: label, onclick, ...extra });
  el.append(icon(name));
  return el;
}

let box;
let hiding;
// One message at a time, at the bottom of the window. `warn` is for something that cannot be done right now.
export function toast(text, { warn = false } = {}) {
  if (!text) return;
  if (!box) {
    box = Object.assign(document.createElement('p'), { className: 'toast' });
    box.setAttribute('role', 'status');
    document.body.append(box);
  }
  box.textContent = text;
  box.classList.toggle('warn', warn);
  box.classList.add('shown');
  clearTimeout(hiding);
  hiding = setTimeout(() => box.classList.remove('shown'), 4000);
}

// The side menu. Each button's data-tab belongs to the <main> with that data-panel.
export function createMenu(changed) {
  const menu = document.getElementById('tabs');
  const buttons = () => [...menu.querySelectorAll('[data-tab]')];
  // The open page is in the address, so a reload comes back to it.
  const asked = location.hash.slice(1);
  let tab = Object.hasOwn(ICONS, asked) && (asked === 'app' || asked === 'automation' || document.getElementById(`tab-${asked}`)) ? asked : buttons()[0].dataset.tab;
  const open = next => {
    tab = next;
    window.history.replaceState(null, '', `#${next}`);
    changed();
  };
  menu.addEventListener('click', event => {
    const button = event.target.closest('[data-tab]');
    if (button) open(button.dataset.tab);
  });
  menu.addEventListener('keydown', event => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const usable = buttons().filter(b => !b.disabled);
    const next = usable[(usable.indexOf(document.activeElement) + step + usable.length) % usable.length];
    next?.focus();
    next?.click();
  });
  return {
    get tab() { return tab; },
    // Without a keyboard only what is about the app itself can be opened.
    show(connected) {
      const shown = connected || tab === 'app' ? tab : '';
      document.body.dataset.tab = shown;
      for (const button of buttons()) {
        const chosen = button.dataset.tab === shown;
        button.disabled = !connected && button.dataset.tab !== 'app';
        button.tabIndex = chosen || !shown ? 0 : -1;
        if (chosen) {
          document.getElementById('title').textContent = button.textContent.trim();
          if (button.ariaSelected !== 'true') button.parentElement.scrollLeft = button.offsetLeft - button.parentElement.offsetLeft - 60; // narrow windows scroll the menu
        }
        button.setAttribute('aria-selected', chosen);
      }
      if (!shown) document.getElementById('title').textContent = '';
      for (const panel of document.querySelectorAll('[data-panel]')) panel.hidden = panel.dataset.panel !== shown;
      document.getElementById('guide').hidden = shown !== '';
    },
  };
}

// Splits a panel into views with a switch on top: every child with data-view is one.
export function createViews(panel, changed = () => {}) {
  const views = [...panel.querySelectorAll('[data-view]')];
  const bar = Object.assign(document.createElement('div'), { className: 'bar' });
  const segments = Object.assign(document.createElement('div'), { className: 'segments' });
  let current;
  const show = id => {
    current = id;
    document.body.dataset.viewOpen = id;
    for (const view of views) view.hidden = view.id !== id;
    for (const button of segments.children) button.ariaPressed = String(button.value === id);
  };
  segments.append(...views.map(view => Object.assign(document.createElement('button'), {
    type: 'button', value: view.id, textContent: view.dataset.view, onclick: () => { show(view.id); changed(); },
  })));
  bar.append(segments);
  panel.prepend(bar);
  show(views[0].id);
  return { get current() { return current; } };
}

// Icons named in the page, and the filled part of every slider.
for (const el of document.querySelectorAll('[data-icon]')) el.prepend(icon(el.dataset.icon));
export const fillRange = el => el.style.setProperty('--done', `${((el.value - el.min) / (el.max - el.min)) * 100}%`);
document.addEventListener('input', event => { if (event.target.type === 'range') fillRange(event.target); });

// Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z, except while typing in a field or answering a question.
export function undoShortcuts({ ready, undo, redo }) {
  window.addEventListener('keydown', event => {
    if (!(event.ctrlKey || event.metaKey) || !ready() || document.querySelector('dialog[open]')) return;
    if (event.target.matches?.('input:not([type=range]):not([type=checkbox]):not([type=color]), textarea, select')) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    (key === 'y' || event.shiftKey ? redo : undo)();
  });
}

// What the side menu says about the connection. `note` is for a moment, e.g. while the keyboard is being read.
export function connectionStatus({ connected, saving }) {
  let note = '';
  const render = () => {
    const text = note || (!connected() ? 'Not connected' : saving() ? 'Saving…' : connected());
    const line = document.getElementById('status');
    if (line.textContent !== text) line.textContent = text;
  };
  // Closing the page now would lose what is still on its way to the keyboard.
  window.addEventListener('beforeunload', event => { if (connected() && saving()) event.preventDefault(); });
  return { render, say(text = '') { note = text; render(); } };
}
