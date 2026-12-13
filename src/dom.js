// Drawing helpers for both pages. They change only what differs, so a click redraws little and keeps the keyboard focus.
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

// The board: one button per key, placed by the key's x, y and w.
export function buildKeys(board, keys, onClick) {
  board.replaceChildren(...keys.map(key => {
    const el = Object.assign(document.createElement('button'), { type: 'button', className: 'key', key, onclick: event => onClick(key, event) });
    el.append(document.createElement('span'), document.createElement('small'));
    for (const [name, value] of [['--x', key.x], ['--y', key.y], ['--w', key.w]]) el.style.setProperty(name, value);
    return el;
  }));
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
  write(el, 'className', ['key', ...classes].filter(Boolean).join(' '));
  if (el.light !== light) lightKey(el, light);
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
    lightKey(el, colour());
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
    const painted = keys;
    keys = null;
    if (painted?.size) done([...painted]);
  });
  window.addEventListener('pointercancel', () => { if (keys) { keys = null; cancelled(); } });
}
