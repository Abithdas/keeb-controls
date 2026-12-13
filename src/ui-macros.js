import { ask } from './platform.js';
import { describeEvent, inputFromEvent, eventsFromInput, MAX_DELAY } from './macro-record.js';
import { MACRO_BYTES, macroUsedBytes } from './macros.js';
import { PRESETS } from './macro-presets.js';
import { textEvents } from './text-macro.js';
import { iconButton } from './shell.js';

// The Macros tab. Edits stay in a draft until "Save to keyboard", so each save is one write and one undo step.
// `memory` is the keyboard's macro space: how big it is and how much a set of macros takes.
export function createMacrosTab({ $, host, memory = { bytes: MACRO_BYTES, used: macroUsedBytes } }) {
  let slot = 0;
  let draft = [];
  let dirty = false;
  let log = null; // recording in progress

  function select(n) {
    stopRecording();
    slot = n;
    draft = structuredClone(host.state().macros[n].events);
    dirty = false;
    render();
  }

  // Opening another macro never throws away unsaved changes without asking.
  async function open(n) {
    if (n === slot && !log) return;
    if ((dirty || log?.length) && !await ask(`Discard the unsaved changes to macro ${slot}?`, 'Discard')) return;
    select(n);
  }

  function button(text, onClick, extra = {}) {
    return Object.assign(document.createElement('button'), { type: 'button', textContent: text, onclick: onClick, ...extra });
  }

  function render() {
    const state = host.state();
    const ok = Boolean(state?.macros);
    $('macro-unavailable').hidden = ok;
    $('macro-layout').hidden = !ok;
    if (!ok) return;
    const slots = $('macro-slots');
    while (slots.children.length < state.macros.length) {
      const n = slots.children.length;
      slots.append(button(`Macro ${n}`, () => open(n)));
      slots.lastElementChild.append(document.createElement('small'));
    }
    state.macros.forEach((m, n) => {
      slots.children[n].setAttribute('aria-pressed', n === slot);
      slots.children[n].lastElementChild.textContent = m.events.length ? `${m.events.length} events` : 'Empty';
    });
    $('macro-title').textContent = `Macro ${slot}${dirty ? ', not saved yet' : ''}`;
    $('macro-events').hidden = !draft.length;
    $('macro-empty').hidden = draft.length > 0 || Boolean(log);
    $('macro-hint').textContent = log ? 'Recording: type or click on this page.' : '';
    $('macro-record').textContent = log ? 'Stop' : 'Record';
    $('macro-record').classList.toggle('recording', Boolean(log));
    $('macro-save').disabled = !dirty || Boolean(log);
    const others = state.macros.map((m, n) => (n === slot ? { ...m, events: draft } : m));
    $('macro-space').textContent = `${memory.used(others)} of ${memory.bytes} bytes used`;
    $('macro-events').tBodies[0].replaceChildren(...draft.map((e, i) => row(e, i)));
    host.redrawBoard();
  }

  function row(e, i) {
    const tr = document.createElement('tr');
    const cell = (...kids) => { const td = document.createElement('td'); td.append(...kids); return td; };
    const delay = Object.assign(document.createElement('input'), { type: 'number', min: 0, max: MAX_DELAY, value: e.delay, ariaLabel: `Wait after event ${i + 1}, in milliseconds` });
    delay.onchange = () => { e.delay = Math.max(0, Math.min(MAX_DELAY, Number.parseInt(delay.value, 10) || 0)); touch(); };
    const action = e.type === 3 || e.type === 4 ? 'Scroll' : e.down ? 'Press' : 'Release';
    tr.append(
      cell(String(i + 1)), cell(describeEvent(e)), cell(action), cell(delay),
      cell(
        iconButton('up', 'Move up', () => move(i, -1), { disabled: i === 0 }),
        iconButton('down', 'Move down', () => move(i, 1), { disabled: i === draft.length - 1 }),
        iconButton('close', 'Delete', () => { draft.splice(i, 1); touch(); })));
    return tr;
  }

  function touch() { dirty = true; render(); }
  function move(i, by) { [draft[i], draft[i + by]] = [draft[i + by], draft[i]]; touch(); }

  // Everything pressed while recording goes in the log, except clicks on the page's own controls.
  const capture = event => {
    if (!log) return;
    if (event.target.closest?.('button, input, textarea, select, label, dialog, aside')) return;
    const input = inputFromEvent(event);
    if (!input) return;
    event.preventDefault();
    log.push({ ...input, time: performance.now() });
  };
  for (const type of ['keydown', 'keyup', 'mousedown', 'mouseup']) window.addEventListener(type, capture, true);
  window.addEventListener('wheel', capture, { capture: true, passive: false });
  window.addEventListener('contextmenu', event => { if (log) event.preventDefault(); }, true);

  function stopRecording() {
    if (!log) return;
    const recorded = eventsFromInput(log);
    log = null;
    if (recorded.length) {
      // The wait before the new input is whatever the previous last event had; keep it short.
      if (draft.length) draft[draft.length - 1].delay = Math.min(draft.at(-1).delay, MAX_DELAY);
      draft = [...draft, ...recorded];
      dirty = true;
    }
  }

  $('macro-preset').append(...PRESETS.map((p, i) => Object.assign(document.createElement('option'), { value: i, textContent: p.name })));
  $('macro-preset').onchange = async () => {
    const preset = PRESETS[$('macro-preset').value];
    $('macro-preset').value = '';
    if (!preset) return;
    if (draft.length && !await ask(`Replace the events in macro ${slot} with “${preset.name}”?`, 'Replace')) return;
    stopRecording();
    draft = structuredClone(preset.events);
    dirty = true;
    $('macro-preset-note').textContent = `${preset.name}: ${preset.note} Press Save to keyboard to store it.`;
    $('macro-preset-note').hidden = false;
    render();
  };

  const typed = Object.assign(document.createElement('textarea'), { rows: 2, placeholder: 'Text to type, e.g. a common reply', ariaLabel: 'Text to type' });
  const textNote = Object.assign(document.createElement('p'), { className: 'note', textContent: 'For a US keyboard layout, with Caps Lock off. Not for passwords: anyone with the keyboard can read them.' });
  const textRow = Object.assign(document.createElement('div'), { className: 'text-macro' });
  textRow.append(typed, button('Add text as key presses', () => {
    stopRecording();
    try {
      draft = [...draft, ...textEvents(typed.value)];
    } catch (error) {
      textNote.textContent = `${error.message}.`;
      return;
    }
    if (!typed.value) return;
    textNote.textContent = 'Added. Press Save to keyboard to store it.';
    typed.value = '';
    touch();
  }));
  $('macro-text').append(textRow, textNote);

  $('macro-record').onclick = () => {
    if (log) stopRecording(); else log = [];
    render();
  };
  $('macro-clear').onclick = () => { stopRecording(); draft = []; dirty = true; render(); };
  $('macro-save').onclick = async () => {
    if (!await host.save(slot, draft)) return; // keep the draft so nothing typed is lost
    dirty = false;
    render();
  };

  return {
    open,
    get recording() { return Boolean(log); },
    get slot() { return slot; },
    render() {
      const state = host.state();
      if (state?.macros && !dirty && !log) draft = structuredClone(state.macros[slot]?.events ?? []);
      render();
    },
  };
}
