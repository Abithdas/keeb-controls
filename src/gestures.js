// Knob gestures, done by the Windows app (src-tauri/src/knob.rs). Nothing happens until one is chosen.
const TURNS = [
  ['', 'Nothing'], ['seek', 'Skip 5 seconds in the song or video'], ['brightness', 'Screen brightness'], ['zoom', 'Zoom'],
  ['scroll', 'Scroll'], ['tabs', 'Switch tabs'], ['desktop', 'Switch virtual desktop'],
];
const PRESSES = [
  ['', 'Nothing'], ['next', 'Next track'], ['previous', 'Previous track'], ['play', 'Play or pause'], ['mic', 'Mute the microphone'],
  ['show-desktop', 'Show the desktop'], ['screenshot', 'Screenshot'], ['lock', 'Lock the PC'], ['open', 'Open a program…'],
];
export const TRIGGERS = [
  { id: 'shift', label: 'Shift + turn', actions: TURNS }, { id: 'ctrl', label: 'Ctrl + turn', actions: TURNS },
  { id: 'double', label: 'Press twice', actions: PRESSES }, { id: 'triple', label: 'Press three times', actions: PRESSES },
];
const OPEN = 'open:';
export const programOf = action => (action.startsWith(OPEN) ? action.slice(OPEN.length) : null);
export const openProgram = path => OPEN + path;

// Version 1.0.0 saved a list of three fixed gestures.
const fromList = list => ({
  shift: list.includes('seek') ? 'seek' : '',
  ctrl: list.includes('brightness') ? 'brightness' : '',
  double: list.includes('taps') ? 'next' : '',
  triple: list.includes('taps') ? 'previous' : '',
});

export function readGestures(saved) {
  const chosen = Array.isArray(saved) ? fromList(saved) : saved ?? {};
  return Object.fromEntries(TRIGGERS.map(({ id, actions }) => {
    const action = typeof chosen[id] === 'string' ? chosen[id] : '';
    const known = actions.some(([a]) => a === action && a !== 'open') || (actions === PRESSES && /\.exe$/i.test(programOf(action) ?? ''));
    return [id, known ? action : ''];
  }));
}

// The form the Windows app takes.
export const gestureList = gestures => Object.entries(gestures).filter(([, action]) => action).map(([id, action]) => `${id}=${action}`);
