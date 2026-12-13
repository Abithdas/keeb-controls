// Says on every card over which connection a setting can be changed.
const WORKS = {
  both: { text: 'Cable + 2.4G', title: 'Works by USB cable and through the 2.4G receiver', cable: true, wireless: true },
  cable: { text: 'Cable only', title: 'Works only by USB cable', cable: true, wireless: false },
  wireless: { text: '2.4G only', title: 'Works only through the 2.4G receiver', cable: false, wireless: true },
  any: { text: 'Any connection', title: 'Done by the Windows app, so it works by cable, 2.4G and Bluetooth', cable: true, wireless: true },
};

const cards = [];

// A card's data-works, or else that of its tab, picks the label. A card about the app itself has "none".
export function labelCards() {
  for (const title of document.querySelectorAll('main .card > h2')) {
    const works = WORKS[title.closest('[data-works]')?.dataset.works];
    if (!works) continue;
    const card = title.parentElement;
    const tag = Object.assign(document.createElement('span'), { className: 'works', textContent: works.text, title: works.title });
    const why = Object.assign(document.createElement('p'), { className: 'why', hidden: true, textContent: works.cable ? 'Connect the USB cable to use this.' : 'Switch the keyboard to 2.4G to use this.' });
    title.after(tag, why);
    cards.push({ card, works, keep: [title, tag, why], why });
  }
}

// "cable", "wireless" or "" when nothing is connected. What does not work over it is blurred and cannot be used.
export function showConnection(connection) {
  for (const { card, works, keep, why } of cards) {
    const off = Boolean(connection) && !works[connection];
    card.classList.toggle('unavailable', off);
    why.hidden = !off;
    for (const part of card.children) part.inert = off && !keep.includes(part);
  }
}
