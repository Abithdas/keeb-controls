// Turns text into key presses for a macro, as on a US keyboard layout.
import { HID } from './macro-record.js';

const SHIFT = HID.ShiftLeft;
const WAIT = 10;
const PLAIN = {
  ' ': 'Space', '\n': 'Enter', '\t': 'Tab', '-': 'Minus', '=': 'Equal', '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash',
  ';': 'Semicolon', "'": 'Quote', '`': 'Backquote', ',': 'Comma', '.': 'Period', '/': 'Slash',
};
const SHIFTED = {
  _: '-', '+': '=', '{': '[', '}': ']', '|': '\\', ':': ';', '"': "'", '~': '`', '<': ',', '>': '.', '?': '/',
  '!': '1', '@': '2', '#': '3', $: '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0',
};

function codeOf(char) {
  if (/^[a-z]$/.test(char)) return HID[`Key${char.toUpperCase()}`];
  if (/^[0-9]$/.test(char)) return HID[`Digit${char}`];
  return Object.hasOwn(PLAIN, char) ? HID[PLAIN[char]] : undefined;
}

export function textEvents(text) {
  const events = [];
  const add = (code, down) => events.push({ type: 2, code, down, delay: WAIT });
  let shift = false;
  for (const char of text.replace(/\r\n?/g, '\n')) {
    const base = /^[A-Z]$/.test(char) ? char.toLowerCase() : Object.hasOwn(SHIFTED, char) ? SHIFTED[char] : char;
    const code = codeOf(base);
    if (code === undefined) throw new RangeError(`"${char}" cannot be typed by a macro. Use letters, digits and the signs on a US keyboard`);
    if ((base !== char) !== shift) {
      shift = !shift;
      add(SHIFT, shift);
    }
    add(code, true);
    add(code, false);
  }
  if (shift) add(SHIFT, false);
  return events;
}
