// Drawing helpers for both pages. They change only what differs, so a click redraws little and keeps the keyboard focus.
import { fillRange, iconButton } from './shell.js';

const write = (node, name, value) => { if (node[name] !== value) node[name] = value; };

// A row of buttons. `items`: { label, press, pressed, title, swatch }; a button with a swatch shows its label as a hint.
export function choices(parent, items) {
  while (parent.children.length > items.length) parent.lastElementChild.remove();
  items.forEach(({ label, press, pressed, swatch }, i) => {
    let el = parent.children[i];
    if (!el) {
      el = Object.assign(document.createElement('button'), { type: 'button' });
      parent.append(el);
    }
    el.onclick = press;
    write(el, 'textContent', swatch ? '' : label);
    if (pressed !== undefined) write(el, 'ariaPressed', String(pressed));
    if (!swatch) return;
    write(el, 'title', label);
    write(el, 'ariaLabel', label);
    el.style.setProperty('--swatch', swatch);
  });
}

// Keeps the list as it is while the names stay the same. `first` is shown when nothing is picked.
export function fillSelect(select, first, names) {
  const now = [...select.options].map(o => o.text);
  if (now.length === names.length + 1 && [first, ...names].every((n, i) => n === now[i])) return;
  const chosen = select.value;
  select.replaceChildren(new Option(first, ''), ...names.map(n => new Option(n, n)));
  select.value = names.includes(chosen) ? chosen : '';
}

// A slider and the number behind it. While it is being dragged, a save that ends meanwhile does not move it.
export function setRange(el, value, text = value) {
  if (el.matches(':active') && Number(el.value) !== Number(value)) return;
  el.value = value;
  write(el, 'ariaValueText', String(text));
  write(el.nextElementSibling, 'textContent', String(text));
  fillRange(el);
}

// Saved profiles, one per line.
export function profileList(parent, names, { use, remove }) {
  if (parent.dataset.names === JSON.stringify(names)) return;
  parent.dataset.names = JSON.stringify(names);
  parent.replaceChildren(...names.map(name => {
    const line = Object.assign(document.createElement('div'), { className: 'line' });
    line.append(
      Object.assign(document.createElement('span'), { textContent: name }),
      Object.assign(document.createElement('button'), { type: 'button', textContent: 'Load', onclick: () => use(name) }),
      iconButton('close', `Delete ${name}`, () => remove(name)));
    return line;
  }));
}

const PAINT = [['Red', '#ff0000'], ['Orange', '#ff6000'], ['Amber', '#ffb000'], ['Yellow', '#ffff00'], ['Green', '#00ff00'], ['Mint', '#00ff90'], ['Cyan', '#00ffff'], ['Sky', '#00a0ff'], ['Blue', '#0000ff'], ['Violet', '#8000ff'], ['Pink', '#ff00a0'], ['White', '#ffffff'], ['Off', '#000000']];
// Ready colours next to the colour field; the field always holds the colour that paints.
export function paintColours(parent, field) {
  const draw = () => choices(parent, PAINT.map(([label, swatch]) => ({ label, swatch, pressed: field.value === swatch, press: () => { field.value = swatch; draw(); } })));
  field.addEventListener('input', draw);
  draw();
}

// The board: one button per key, placed by the key's x, y and w. Tab reaches the board once; the arrow keys move over it.
export function buildKeys(board, keys, onClick) {
  board.replaceChildren(...keys.map(key => {
    const el = Object.assign(document.createElement('button'), { type: 'button', className: 'key', key, onclick: event => onClick(key, event) });
    el.append(document.createElement('span'), document.createElement('small'));
    el.tabIndex = -1;
    for (const [name, value] of [['--x', key.x], ['--y', key.y], ['--w', key.w]]) el.style.setProperty(name, value);
    return el;
  }));
  const all = [...board.children];
  all[0].tabIndex = 0;
  board.addEventListener('focusin', event => all.forEach(el => { el.tabIndex = el === event.target ? 0 : -1; }));
  board.addEventListener('keydown', event => {
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    const from = event.target.key;
    if (!move || !from) return;
    event.preventDefault();
    const middle = key => key.x + key.w / 2;
    const ahead = ({ key }) => (move[1] ? key.y === from.y + move[1] : key.y === from.y && (key.x - from.x) * move[0] > 0);
    all.filter(ahead).sort((a, b) => Math.abs(middle(a.key) - middle(from)) - Math.abs(middle(b.key) - middle(from)))[0]?.focus();
  });
}

// `light` is the key's colour, or '' when it is dark.
export function drawKey(el, { label, small = '', title = label, light = '', classes = [] }) {
  const [big, little] = el.children;
  if (big.textContent !== label) {
    big.textContent = label;
    // A key holds about 5.7 letters per unit of width; a longer word is drawn smaller instead of being broken.
    const longest = Math.max(1, ...label.split(' ').map(word => word.length));
    big.style.setProperty('--fit', Math.min(1, (5.7 * el.key.w) / longest).toFixed(2));
  }
  write(little, 'textContent', small);
  write(el, 'title', title);
  write(el, 'className', ['key', el.key.label === 'Knob' && 'round', ...classes].filter(Boolean).join(' '));
  if (el.light !== light && !el.painting) lightKey(el, light);
}
export function lightKey(el, light) {
  el.light = light;
  if (light) el.style.setProperty('--light', light);
  else el.style.removeProperty('--light');
}

// Painting by dragging over the board. The whole drag ends in one `done(keys)`, so it is one write and one undo step.
export function paintByDragging(board, { active, colour, done, cancelled }) {
  let keys = null;
  let last;
  const mark = (x, y) => {
    const el = document.elementFromPoint(x, y)?.closest('.key');
    if (!el || keys.has(el.key)) return;
    keys.add(el.key);
    el.painting = true; // a save that ends during the drag leaves the fresh paint alone
    lightKey(el, colour());
  };
  const end = () => {
    const painted = keys;
    keys = null;
    for (const el of board.children) el.painting = false;
    return painted;
  };
  board.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !active()) return;
    event.preventDefault();
    keys = new Set();
    last = { x: event.clientX, y: event.clientY };
    mark(last.x, last.y);
  });
  // A fast mouse reports few points, so the line between them is followed in steps smaller than a key.
  window.addEventListener('pointermove', event => {
    if (!keys) return;
    const [dx, dy] = [event.clientX - last.x, event.clientY - last.y];
    const steps = Math.ceil(Math.hypot(dx, dy) / (board.clientHeight / 15)) || 1;
    for (let i = 1; i <= steps; i++) mark(last.x + (dx * i) / steps, last.y + (dy * i) / steps);
    last = { x: event.clientX, y: event.clientY };
  });
  window.addEventListener('pointerup', () => {
    if (!keys) return;
    const painted = end();
    if (painted.size) done([...painted]);
  });
  window.addEventListener('pointercancel', () => { if (keys) { end(); cancelled(); } });
}
