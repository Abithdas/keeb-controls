const KEY = 'rogue65.profiles';
const copy = v => structuredClone(v);
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

const STEPS = 200; // undo steps kept

export const createHistory = (initial = null) => from({ original: copy(initial), current: copy(initial), past: [], future: [] });

// States are never changed once they are in here, so a fork can share them.
function from({ original, current, past, future }) {
  return {
    get current() { return copy(current); },
    get original() { return copy(original); },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    commit(state) {
      if (current !== null) past = [...past, current].slice(-STEPS);
      current = copy(state);
      future = [];
    },
    peekUndo() { return copy(past.at(-1) ?? null); },
    peekRedo() { return copy(future.at(-1) ?? null); },
    undo() {
      if (!past.length) return;
      future.push(current);
      current = past.pop();
    },
    redo() {
      if (!future.length) return;
      past.push(current);
      current = future.pop();
    },
    // A copy to try edits on, and taking its result over.
    fork: () => from({ original, current, past: [...past], future: [...future] }),
    adopt(fork) { ({ current, past, future } = fork.parts()); },
    parts: () => ({ current, past, future }),
  };
}

export function loadProfiles(store) {
  try {
    const data = JSON.parse(store.getItem(KEY));
    return isObject(data) ? data : {};
  } catch {
    return {};
  }
}

// Like loadProfiles, but refuses to continue where writing would destroy stored data.
function profilesForWriting(store) {
  if (store.getItem(KEY) !== null && !isStored(store)) {
    throw new Error('Stored profiles are damaged, so nothing was saved over them');
  }
  return loadProfiles(store);
}

function isStored(store) {
  try {
    return isObject(JSON.parse(store.getItem(KEY)));
  } catch {
    return false;
  }
}

export function saveProfile(store, name, state) {
  store.setItem(KEY, JSON.stringify({ ...profilesForWriting(store), [name]: state }));
}

export function deleteProfile(store, name) {
  const { [name]: gone, ...rest } = profilesForWriting(store);
  store.setItem(KEY, JSON.stringify(rest));
}

export function exportProfiles(store) {
  return JSON.stringify(loadProfiles(store), null, 1);
}

// Profiles hold lighting only.
export const lightingOnly = ({ keymap, macros, sleep, ...light }) => light;

// All or nothing: one bad profile rejects the whole file.
export function importProfiles(store, json, validate = () => {}) {
  const data = JSON.parse(json);
  if (!isObject(data) || !Object.values(data).every(isObject)) throw new Error('Not a Rogue 65 profile file');
  Object.values(data).forEach(s => validate(s));
  const profiles = profilesForWriting(store);
  for (const [name, full] of Object.entries(data)) {
    const state = lightingOnly(full); // a shared file must never carry key maps, macros or sleep time
    let free = name;
    for (let n = 2; Object.hasOwn(profiles, free) && JSON.stringify(profiles[free]) !== JSON.stringify(state); n++) {
      free = `${name} (${n})`;
    }
    profiles[free] = state;
  }
  store.setItem(KEY, JSON.stringify(profiles));
}
