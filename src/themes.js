// Ready-made looks. Each gives every key a colour; the keyboard then shows them as painted keys.
import { hexToRgb } from './color.js';

const LETTER = /^[A-Z]$/;
const blend = (colours, at) => {
  const p = Math.max(0, Math.min(1, at)) * (colours.length - 1);
  const i = Math.min(colours.length - 2, Math.floor(p));
  const [a, b] = [hexToRgb(colours[i]), hexToRgb(colours[i + 1])];
  return a.map((c, n) => Math.round(c + (b[n] - c) * (p - i)));
};
const across = (...colours) => ({ x, w }) => blend(colours, (x + w / 2) / 16);
const down = (...colours) => ({ y }) => blend(colours, y / 4);
const slanted = (...colours) => ({ x, y, w }) => blend(colours, (x + w / 2 + y * 2) / 24);

export const THEMES = [
  { name: 'Ocean', colour: across('#0030ff', '#00a0ff', '#00ffd0') },
  { name: 'Sunset', colour: down('#5a00c8', '#ff0060', '#ff5000', '#ffa000') },
  { name: 'Forest', colour: slanted('#004010', '#00c030', '#a0ff00') },
  { name: 'Candy', colour: slanted('#ff0080', '#a000ff', '#00c0ff') },
  { name: 'Embers', colour: down('#ffb000', '#ff5000', '#c00000') },
  { name: 'Ice', colour: across('#ffffff', '#80d0ff', '#0060ff') },
  { name: 'Rainbow', colour: across('#ff0000', '#ffb000', '#40ff00', '#00ffc0', '#0060ff', '#c000ff') },
  { name: 'Calm white', colour: () => hexToRgb('#80705a') },
  { name: 'Writing', colour: ({ label }) => hexToRgb(LETTER.test(label) || label === 'Space' ? '#ffd8a0' : '#202840') },
  { name: 'Gaming', colour: ({ label }) => hexToRgb('WASD'.includes(label) ? '#ff0000' : ['Shift', 'Ctrl', 'Space', 'Esc'].includes(label) ? '#ff6000' : '#080818') },
];
