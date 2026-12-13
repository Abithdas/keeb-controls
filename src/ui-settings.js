import { ask } from './platform.js';
import { SLEEP_PRESETS, SLEEP_MIN, SLEEP_MAX, NEVER, validateSleep, confirmReset } from './settings.js';

const describeSleep = seconds => {
  if (seconds === NEVER) return 'never';
  const preset = SLEEP_PRESETS.find(p => p.seconds === seconds);
  return preset ? preset.label : `${seconds} seconds`;
};

// The Settings tab. `host` supplies state, device info and the actions.
export function createSettingsTab({ $, host }) {
  const choice = $('sleep-choice');
  choice.replaceChildren(
    ...SLEEP_PRESETS.map(p => Object.assign(document.createElement('option'), { value: p.seconds, textContent: p.label })),
    Object.assign(document.createElement('option'), { value: 'custom', textContent: 'Custom...' }));

  function render() {
    const info = host.info();
    const state = host.state();
    $('info-list').replaceChildren(...(info ? [
      ['Firmware', String(info.firmware)],
      ['USB ID', `35AE:${info.pid.toString(16).toUpperCase().padStart(4, '0')}`],
      ['Profiles', String(info.profileCount)],
      ['Layers', String(info.layerCount)],
      ['Battery (raw)', String(info.battery)],
      ['Charge state (raw)', String(info.charge)],
    ] : []).flatMap(([name, value]) => [
      Object.assign(document.createElement('dt'), { textContent: name }),
      Object.assign(document.createElement('dd'), { textContent: value })]));
    const sleep = state?.sleep;
    const known = sleep != null;
    $('sleep-current').textContent = known
      ? `Now: ${describeSleep(sleep)}${sleep < SLEEP_MIN ? ' (below the official minimum of 60 seconds)' : ''}.`
      : 'This keyboard does not report a sleep time.';
    for (const id of ['sleep-choice', 'sleep-apply']) $(id).disabled = !known;
    $('sleep-custom-row').hidden = choice.value !== 'custom';
    $('macros-clear-all').disabled = !state?.macros || state.macros.every(m => !m.events.length);
    $('reset-go').disabled = !confirmReset($('reset-text').value);
  }

  choice.onchange = render;
  $('info-refresh').onclick = () => host.refreshInfo();
  $('sleep-apply').onclick = () => {
    const seconds = choice.value === 'custom' ? Number($('sleep-custom').value) : Number(choice.value);
    try { validateSleep(seconds); } catch (error) { host.fail(error); return; }
    host.setSleep(seconds);
  };
  $('macros-clear-all').onclick = async () => {
    if (await ask('Remove every macro from the keyboard? You can undo this.')) host.clearMacros();
  };
  $('reset-text').oninput = render;
  $('reset-go').onclick = async () => {
    const text = $('reset-text').value;
    if (!confirmReset(text)) return;
    if (!await ask('Reset the whole keyboard to factory settings now?')) return;
    $('reset-text').value = '';
    await host.factoryReset(text);
    render();
  };
  return { render };
}
