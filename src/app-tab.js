// What both keyboards share: the Automation page (lighting per app, night), the App page (background, updates), and the
// themes and sharing on the Lighting page. Everything that acts by itself is off until chosen.
import { createAutomation, OWN_APP } from './automation.js';
import { startTicker } from './ticker.js';
import { THEMES } from './themes.js';
import { toCode, fromCode } from './share.js';
import { newerVersion } from './update.js';
import { fillSelect } from './dom.js';
import { rgbToHex } from './color.js';
import { icon, iconButton, toast } from './shell.js';

const UPDATES = 'keeb.updates';
const OTHER = '*';

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const note = text => el('p', { className: 'note', textContent: text });
const group = (title, works, ...rows) => {
  const node = el('section', { className: 'group' }, el('h3', { textContent: title }), el('div', { className: 'box' }, ...rows));
  if (works) node.dataset.works = works;
  return node;
};
const setting = (title, text, ...controls) => el(controls[0]?.type === 'checkbox' ? 'label' : 'div', { className: 'setting' },
  el('div', {}, el('b', { textContent: title }), ...(text ? [el('p', {}, text)] : [])),
  el('div', { className: 'control' }, ...controls));
const button = (textContent, onclick, props) => el('button', { type: 'button', textContent, onclick, ...props });
const check = (ariaLabel, onchange) => el('input', { type: 'checkbox', ariaLabel, onchange });

// `host`: keyboard (a short name), run, ready, profiles, lighting, apply, night, paint(colourOfKey), profileFile(name), importFile(text)
export function createAppTab({ $, host }) {
  const core = window.__TAURI__?.core;
  const windowsApp = Boolean(core) && navigator.userAgent.includes('Windows');
  const onlyWindows = 'Only in the Windows app.';
  const onlyApp = 'Only in the app.';
  const invoke = (name, args) => core.invoke(name, args).catch(message => { throw new RangeError(String(message)); });
  const automation = createAutomation({
    store: localStorage, name: `${host.keyboard}.automation`, host,
    frontApp: windowsApp ? () => core.invoke('front_app') : undefined,
  });
  const { options } = automation;

  // Background
  const tray = check('Keep running next to the clock when I close the window', setBackground);
  const autostart = check('Start with Windows, without opening the window', setBackground);
  tray.disabled = autostart.disabled = !windowsApp;
  function setBackground() {
    host.run(async () => {
      try {
        await invoke('set_background', { tray: tray.checked, autostart: tray.checked && autostart.checked });
      } finally {
        await readBackground();
      }
    });
  }
  async function readBackground() {
    const now = await core.invoke('background');
    tray.checked = now.tray;
    autostart.checked = now.autostart;
    autostart.disabled = !now.tray;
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
  const updateLine = el('span', { textContent: core ? 'Asks GitHub for the newest version number when the app starts. Nothing is installed by itself.' : onlyApp });
  const updates = check('Tell me when a new version is out', () => {
    localStorage.setItem(UPDATES, updates.checked ? 'on' : 'off');
    badge.hidden = true;
    updateLine.textContent = '';
    if (updates.checked) host.run(lookForUpdate);
  });
  updates.checked = localStorage.getItem(UPDATES) === 'on';
  updates.disabled = !core;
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

  const page = (id, tab, name, groups) => {
    const panel = el('main', { id, className: 'page', hidden: true }, ...groups);
    panel.dataset.panel = tab;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', `tab-${tab}`);
    document.getElementById('work').append(panel);
    const open = button(name, null, { id: `tab-${tab}` });
    open.prepend(icon(tab));
    open.setAttribute('role', 'tab');
    open.setAttribute('aria-controls', id);
    open.dataset.tab = tab;
    open.addEventListener('click', () => { if (windowsApp) Promise.all([readBackground(), readApps()]).catch(() => {}); });
    $('tabs').append(open);
  };
  page('automation-panel', 'automation', 'Automation', [
    group('Lighting per app', '',
      setting('Show a profile while an app is in front', windowsApp ? 'Your own lighting comes back afterwards. Changes made in between are not kept.' : onlyWindows, appPick, profilePick, ruleAdd), rules),
    group('Night', '',
      setting('At night', 'Your own lighting comes back afterwards. Works while this window is open or the app runs in the background.', nightMode),
      setting('Between', '', nightFrom, 'and', nightTo)),
  ]);
  page('app-panel', 'app', 'App', [
    group('Background', 'none',
      setting('Keep running when I close the window', windowsApp ? 'It stays next to the clock, so automation, knob gestures, alerts and live lighting go on. Right-click the icon to quit.' : onlyWindows, tray),
      setting('Start with Windows', windowsApp ? 'Starts next to the clock, without opening the window.' : onlyWindows, autostart)),
    group('Updates', 'none', setting('Tell me when a new version is out', updateLine, updates)),
  ]);

  // Themes and sharing, on the Lighting tab
  const sharePick = el('select', { ariaLabel: 'Profile to share' });
  const code = el('textarea', { rows: 3, spellcheck: false, ariaLabel: 'Lighting code', placeholder: 'Paste a lighting code here' });
  const shareNote = note('Send your lighting to someone with the same keyboard as a short code. It holds no keys and no macros.');
  const copyCode = () => host.run(async () => {
    if (!sharePick.value) throw new RangeError('Save a profile first, then pick it under Share lighting');
    code.value = await toCode(host.keyboard, host.profileFile(sharePick.value));
    code.select();
    const copied = await navigator.clipboard.writeText(code.value).then(() => true, () => false);
    toast(copied ? 'Code copied.' : 'Press Ctrl+C to copy the code.');
  });
  const addCode = () => host.run(async () => {
    host.importFile(await fromCode(host.keyboard, code.value));
    code.value = '';
    toast('Added to your profiles.');
  });
  const strip = theme => `linear-gradient(90deg, ${[0, 3, 6, 9, 12, 15].map(x => rgbToHex(theme.colour({ x, y: x / 15 * 4, w: 1, label: 'WASD'[x / 3] ?? 'Esc' }))).join(', ')})`;
  const themes = THEMES.map(theme => {
    const pick = button(theme.name, () => host.paint(theme.colour), { className: 'theme' });
    pick.style.setProperty('--strip', strip(theme));
    return pick;
  });
  $('themes').append(...themes);
  $('share').append(shareNote, el('div', { className: 'buttons' }, sharePick, button('Copy code', copyCode)), code, el('div', { className: 'buttons' }, button('Add code to my profiles', addCode)));

  function render() {
    const profiles = Object.keys(host.profiles());
    for (const pick of [sharePick, profilePick]) fillSelect(pick, profiles.length ? 'Profile…' : 'No profiles yet', profiles);
    appPick.disabled = profilePick.disabled = ruleAdd.disabled = !windowsApp;
    rules.replaceChildren(...options.rules.map(rule => setting(rule.app, profiles.includes(rule.profile) ? `Shows ${rule.profile}` : `The profile ${rule.profile} is gone`,
      iconButton('close', `Remove ${rule.app}`, () => {
        options.rules = options.rules.filter(r => r !== rule);
        automation.save();
        render();
      }))));
    nightMode.value = options.night.mode;
    for (const [input, value] of [[nightFrom, options.night.from], [nightTo, options.night.to]]) if (document.activeElement !== input) input.value = value;
  }

  readApps();
  startTicker(() => automation.tick(), 1000);
  if (core && updates.checked) lookForUpdate();
  localStorage.setItem('keeb.page', location.pathname.split('/').pop()); // the app opens on the keyboard used last
  return { render };
}
