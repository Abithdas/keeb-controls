// Says on every card over which connection a setting can be changed.
const WORKS = {
  both: { text: 'Cable + 2.4G', title: 'Works by USB cable and through the 2.4G receiver', cable: true, wireless: true },
  cable: { text: 'Cable only', title: 'Works only by USB cable', cable: true, wireless: false },
  wireless: { text: '2.4G only', title: 'Works only through the 2.4G receiver', cable: false, wireless: true },
  any: { text: 'Any connection', title: 'Done by the Windows app, so it works by cable, 2.4G and Bluetooth', cable: true, wireless: true },
};

const cards = [];
let toast;
let hiding;

function showToast(text) {
  if (!toast) {
    toast = Object.assign(document.createElement('p'), { className: 'toast' });
    toast.setAttribute('role', 'status');
    document.body.append(toast);
  }
  toast.textContent = text;
  toast.classList.add('shown');
  clearTimeout(hiding);
  hiding = setTimeout(() => toast.classList.remove('shown'), 3500);
}

// A card's data-works, or else that of its tab, picks the label. A card about the app itself has "none".
export function labelCards() {
  for (const title of document.querySelectorAll('main .card > h2')) {
    const works = WORKS[title.closest('[data-works]')?.dataset.works];
    if (!works) continue;
    const card = title.parentElement;
    const tag = Object.assign(document.createElement('span'), { className: 'works', textContent: works.text, title: works.title });
    title.after(tag);
    // The controls are inert then, so a click on one arrives at the card.
    card.addEventListener('click', () => {
      if (!card.classList.contains('unavailable')) return;
      showToast(works.cable ? `${title.textContent} needs the USB cable.` : `${title.textContent} needs the 2.4G connection.`);
    });
    cards.push({ card, works, keep: [title, tag] });
  }
}

// "cable", "wireless" or "" when nothing is connected. Controls that do not work over it answer with a message.
export function showConnection(connection) {
  for (const { card, works, keep } of cards) {
    const off = Boolean(connection) && !works[connection];
    card.classList.toggle('unavailable', off);
    for (const part of card.children) part.inert = off && !keep.includes(part);
  }
}
