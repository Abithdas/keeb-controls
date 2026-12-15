// The Lighting panel for a Womier L65 that runs the open firmware. Only its lights can be changed here;
// keys and macros are VIA's job. A change shows at once and is saved on the keyboard a moment later.
import { createOpenFirmware, OPEN_EFFECTS, EDGE_MODES } from './via.js';

const SAVE_AFTER = 800; // ms without a change

export function createOpenFirmwarePanel({ $, run, onChange }) {
  let keyboard = null;
  let lights = null;
  let saveTimer = 0;

  const fillSelect = (select, names) => select.replaceChildren(...names.map((name, value) => new Option(name, value)));
  fillSelect($('open-effect'), OPEN_EFFECTS);
  fillSelect($('open-edge'), EDGE_MODES);

  const controls = { effect: 'open-effect', brightness: 'open-brightness', speed: 'open-speed', edge: 'open-edge' };

  function render() {
    document.body.classList.toggle('open-firmware', Boolean(keyboard));
    $('open-firmware').hidden = !keyboard;
    if (!lights) return;
    for (const [name, id] of Object.entries(controls)) {
      const el = $(id);
      el.value = lights[name];
      el.disabled = false;
      if (el.type === 'range') {
        el.nextElementSibling.textContent = lights[name] + 1;
        el.style.setProperty('--done', `${(lights[name] / el.max) * 100}%`);
      }
    }
    const off = lights.effect === OPEN_EFFECTS.length - 1;
    $('open-brightness').disabled = $('open-speed').disabled = $('open-edge').disabled = off;
    $('open-off-note').hidden = !off;
  }

  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => run(() => keyboard?.save(), { quiet: true }), SAVE_AFTER);
  };

  for (const [name, id] of Object.entries(controls)) {
    $(id).addEventListener(name === 'effect' || name === 'edge' ? 'change' : 'input', event => run(async () => {
      if (!keyboard) return;
      const value = Number(event.target.value);
      await keyboard.setLight(name, value);
      lights[name] = value;
      render();
      save();
    }));
  }

  return {
    get active() { return Boolean(keyboard); },
    get device() { return keyboard && keyboard.raw; },
    async connect(raw) {
      const next = createOpenFirmware(raw);
      await next.protocol(); // throws when the keyboard does not answer VIA
      lights = await next.readLights();
      keyboard = Object.assign(next, { raw });
      render();
      onChange();
    },
    disconnected() {
      clearTimeout(saveTimer);
      keyboard = lights = null;
      render();
      onChange();
    },
    render,
  };
}
