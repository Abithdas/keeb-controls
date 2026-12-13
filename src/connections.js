// Shows on every group over which connection it works: a plug and a wireless sign, the missing one dimmed.
import { icon, toast } from './shell.js';

const WORKS = {
  both: { text: 'Cable and 2.4G', title: 'Works by USB cable and over 2.4G', cable: true, wireless: true },
  cable: { text: 'Cable only', title: 'Works by USB cable only', cable: true, wireless: false },
  wireless: { text: '2.4G only', title: 'Works over 2.4G only', cable: false, wireless: true },
  any: { text: 'Any connection', title: 'Done by the Windows app, so it works by cable, 2.4G and Bluetooth', cable: true, wireless: true },
};

const groups = [];

// The nearest data-works decides. The one on <body> is the keyboard's usual answer; only exceptions get words too.
export function labelGroups() {
  for (const title of document.querySelectorAll('main .group > h3')) {
    const key = title.closest('[data-works]').dataset.works;
    const works = WORKS[key];
    if (!works) continue;
    const group = title.parentElement;
    const tag = Object.assign(document.createElement('span'), { className: 'works', title: works.title });
    for (const connection of ['cable', 'wireless']) {
      const sign = icon(connection);
      sign.classList.toggle('off', !works[connection]);
      tag.append(sign);
    }
    tag.append(Object.assign(document.createElement('span'), { className: key === document.body.dataset.works ? 'hidden-text' : '', textContent: works.text }));
    title.after(tag);
    // The controls are inert then, so a click on one arrives at the group.
    group.addEventListener('click', () => {
      if (group.classList.contains('unavailable')) toast(works.cable ? 'This needs the USB cable.' : 'This needs the 2.4G connection.', { warn: true });
    });
    groups.push({ group, works, keep: [title, tag] });
  }
}

// "cable", "wireless" or "" when nothing is connected.
export function showConnection(connection) {
  document.body.dataset.connection = connection;
  for (const { group, works, keep } of groups) {
    const off = Boolean(connection) && !works[connection];
    group.classList.toggle('unavailable', off);
    for (const part of group.children) part.inert = off && !keep.includes(part);
  }
}
