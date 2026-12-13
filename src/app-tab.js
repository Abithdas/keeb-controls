// What both keyboards share: the App tab (background, lighting per app, night, updates), and the themes and sharing
// cards on the Lighting tab. Everything that acts by itself is off until chosen.
import { createAutomation, OWN_APP } from './automation.js';
import { startTicker } from './ticker.js';
import { THEMES } from './themes.js';
import { toCode, fromCode } from './share.js';
import { newerVersion } from './update.js';
import { fillSelect } from './dom.js';
import { rgbToHex } from './color.js';

const UPDATES = 'keeb.updates';
const OTHER = '*';

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const card = (title, ...children) => el('section', { className: 'card' }, el('h2', { textContent: title }), ...children);
const row = (...children) => el('div', { className: 'row' }, ...children);
const note = text => el('p', { className: 'note', textContent: text });
const button = (textContent, onclick, props) => el('button', { type: 'button', textContent, onclick, ...props });
const check = (text, onchange) => {
  const box = el('input', { type: 'checkbox', onchange });
  return { box, label: el('label', { className: 'check' }, box, ` ${text}`) };
};
// `host`: keyboard (a short name), run, ready, profiles, lighting, apply, night, paint(colourOfKey), profileFile(name), importFile(text)
export function createAppTab({ $, host }) {
  const core = window.__TAURI__?.core;
  const windowsApp = Boolean(core) && navigator.userAgent.includes('Windows');
  const onlyWindows = 'Only in the Windows app.';
  const invoke = (name, args) => core.invoke(name, args).catch(message => { throw new RangeError(String(message)); });
  const automation = createAutomation({
    store: localStorage, name: `${host.keyboard}.automation`, host,
    frontApp: windowsApp ? () => core.invoke('front_app') : undefined,
  });
  const { options } = automation;

  // Background
  const tray = check('Keep running next to the clock when I close the window', setBackground);
  const autostart = check('Start with Windows, without opening the window', setBackground);
  tray.box.disabled = autostart.box.disabled = !windowsApp;
  function setBackground() {
    host.run(async () => {
      try {
        await invoke('set_background', { tray: tray.box.checked, autostart: tray.box.checked && autostart.box.checked });
      } finally {
        await readBackground();
      }
    });
  }
  async function readBackground() {
    const now = await core.invoke('background');
    tray.box.checked = now.tray;
    autostart.box.checked = now.autostart;
    autostart.box.disabled = !now.tray;
  }

  // Lighting per app
  const rules = el('div');
  const appPick = el('select', { ariaLabel: 'App' });
  const profilePick = el('select', { ariaLabel: 'Lighting profile' });
  const ruleAdd = button('Add', () => {
    const [app, profile] = [appPick.value, profilePick.value];
    if (!app || app === OTHER || !profile) return;
    options.rules = [...options.rules.filter(r => r.app !== app), { app, profile }];
    automation.save();
    render();
  });
  async function readApps(chosen = appPick.value) {
    const names = windowsApp ? (await core.invoke('open_apps')).filter(n => n !== OWN_APP) : [];
    if (chosen && chosen !== OTHER && !names.includes(chosen)) names.push(chosen);
    fillSelect(appPick, 'App…', names);
    appPick.append(new Option('Another program…', OTHER));
    appPick.value = names.includes(chosen) ? chosen : '';
  }
  appPick.onchange = () => {
    if (appPick.value !== OTHER) return;
    appPick.value = '';
    host.run(async () => {
      const path = await invoke('pick_program');
      if (path) await readApps(path.split('\\').pop().toLowerCase());
    });
  };

  // Night
  const nightMode = el('select', { ariaLabel: 'At night', onchange: saveNight }, new Option('Leave the lighting as it is', ''), new Option('Dim the lighting', 'dim'), new Option('Turn the lighting off', 'off'));
  const nightFrom = el('input', { type: 'time', ariaLabel: 'From', onchange: saveNight });
  const nightTo = el('input', { type: 'time', ariaLabel: 'To', onchange: saveNight });
  function saveNight() {
    const { night } = options;
    Object.assign(night, { mode: nightMode.value, from: nightFrom.value || night.from, to: nightTo.value || night.to });
    automation.save();
    render();
  }

  // Updates
  const openPage = () => host.run(() => invoke('open_release_page'));
  const badge = button('Update available', openPage, { id: 'update', hidden: true });
  const updateLine = el('p', { className: 'note' });
  const updates = check('Tell me when a new version is out', () => {
    localStorage.setItem(UPDATES, updates.box.checked ? 'on' : 'off');
    badge.hidden = true;
    updateLine.replaceChildren();
    if (updates.box.checked) host.run(lookForUpdate);
  });
  updates.box.checked = localStorage.getItem(UPDATES) === 'on';
  updates.box.disabled = !core;
  async function lookForUpdate() {
    const version = await core.invoke('app_version');
    let newer;
    try {
      newer = await newerVersion(version);
    } catch {
      updateLine.textContent = `This is version ${version}. GitHub could not be reached just now.`;
      return;
    }
    badge.hidden = !newer;
    updateLine.replaceChildren(newer ? `Version ${newer.replace(/^v/, '')} is out; this is ${version}. ` : `This is version ${version}, the newest one.`,
      ...(newer ? [button('Open the download page', openPage)] : []));
  }
  document.querySelector('header .actions').prepend(badge);

  const aboutApp = node => { node.dataset.works = 'none'; return node; }; // no keyboard needed, so no cable or wireless label
  const updatesCard = aboutApp(card('Updates', updates.label, updateLine, note(core ? 'Asks GitHub for the newest version number when the app starts. Nothing is installed by itself.' : 'Only in the app.')));
  const panel = el('main', { id: 'app-panel', hidden: true }, el('div', { className: 'column' },
    aboutApp(card('Background', tray.label, autostart.label, note(windowsApp
      ? 'Knob gestures, the battery alert, live lighting and the changes below then go on without the window. Right-click the icon to quit.' : onlyWindows))),
    updatesCard), el('div', { className: 'column' },
    card('Lighting per app', rules, row(appPick, profilePick, ruleAdd), note(windowsApp
      ? 'The keyboard shows that profile while the app is in front. Then your own lighting comes back, so changes made in between are not kept. Works for the keyboard whose page is open here.' : onlyWindows)),
    card('Night', row(nightMode), el('div', { className: 'choices' }, el('label', {}, 'From ', nightFrom), el('label', {}, 'to ', nightTo)),
      note('Your own lighting comes back afterwards. Works while this page is open, or with the app running in the background.'))));
  panel.setAttribute('role', 'tabpanel');
  panel.dataset.works = $('settings-panel').dataset.works;
  $('settings-panel').after(panel);
  const tab = button('App', null, { id: 'tab-app' });
  tab.setAttribute('role', 'tab');
  tab.setAttribute('aria-controls', 'app-panel');
  tab.dataset.tab = 'app';
  tab.addEventListener('click', () => { if (windowsApp) Promise.all([readBackground(), readApps()]).catch(() => {}); });
  $('tabs').append(tab);

  // Themes and sharing, on the Lighting tab
  const sharePick = el('select', { ariaLabel: 'Profile to share' });
  const code = el('textarea', { rows: 3, spellcheck: false, ariaLabel: 'Lighting code', placeholder: 'Or paste a lighting code here' });
  const shareNote = note('A code holds lighting only: no keys and no macros.');
  const copyCode = () => host.run(async () => {
    if (!sharePick.value) throw new RangeError('Save a profile first, then pick it under Share lighting');
    code.value = await toCode(host.keyboard, host.profileFile(sharePick.value));
    code.select();
    const copied = await navigator.clipboard.writeText(code.value).then(() => true, () => false);
    shareNote.textContent = copied ? 'Copied. Send it to someone with the same keyboard.' : 'Press Ctrl+C to copy the code.';
  });
  const addCode = () => host.run(async () => {
    host.importFile(await fromCode(host.keyboard, code.value));
    code.value = '';
    shareNote.textContent = 'Added. You find it under Profiles.';
  });
  const strip = theme => `linear-gradient(90deg, ${[0, 3, 6, 9, 12, 15].map(x => rgbToHex(theme.colour({ x, y: x / 15 * 4, w: 1, label: 'WASD'[x / 3] ?? 'Esc' }))).join(', ')})`;
  const themes = THEMES.map(theme => {
    const pick = button(theme.name, () => host.paint(theme.colour), { className: 'theme' });
    pick.style.setProperty('--strip', strip(theme));
    return pick;
  });
  $('paint-column').append(card('Themes', el('div', { className: 'choices' }, ...themes),
    note('Paints every key. To keep your own colours, save them as a profile first. Undo works too.')));
  $('profile-column').append(card('Share lighting', row(sharePick, button('Copy code', copyCode)), code, row(button('Add code to my profiles', addCode)), shareNote));

  function render() {
    const profiles = Object.keys(host.profiles());
    for (const pick of [sharePick, profilePick]) fillSelect(pick, profiles.length ? 'Profile…' : 'No profiles yet', profiles);
    appPick.disabled = profilePick.disabled = ruleAdd.disabled = !windowsApp;
    rules.replaceChildren(...options.rules.map(rule => row(
      `${rule.app}: ${rule.profile}${profiles.includes(rule.profile) ? '' : ' (this profile is gone)'}`,
      button('✕', () => {
        options.rules = options.rules.filter(r => r !== rule);
        automation.save();
        render();
      }, { ariaLabel: `Remove ${rule.app}` }))));
    nightMode.value = options.night.mode;
    for (const [input, value] of [[nightFrom, options.night.from], [nightTo, options.night.to]]) if (document.activeElement !== input) input.value = value;
  }

  readApps();
  startTicker(() => automation.tick(), 1000);
  if (core && updates.box.checked) lookForUpdate();
  localStorage.setItem('keeb.page', location.pathname.split('/').pop()); // the app opens on the keyboard used last
  return { panel, render };
}
