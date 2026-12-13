// Changes the lighting by itself: for the app in front, and at night. Nothing is chosen at first, and then nothing happens.
// The keyboard saves every change, so this writes only when the answer really changes, never over and over.
export const OWN_APP = 'keeb-controls.exe';
const RETRY = 30; // ticks to wait after the keyboard did not answer

const isTime = t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const toMinutes = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
export function isNight({ from, to }, minutes) {
  const [a, b] = [toMinutes(from), toMinutes(to)];
  return a <= b ? minutes >= a && minutes < b : minutes >= a || minutes < b;
}

export function readOptions(saved) {
  const { rules, night } = saved ?? {};
  return {
    rules: (Array.isArray(rules) ? rules : []).filter(r => typeof r?.app === 'string' && typeof r.profile === 'string').map(({ app, profile }) => ({ app, profile })),
    night: { mode: ['dim', 'off'].includes(night?.mode) ? night.mode : '', from: isTime(night?.from) ? night.from : '22:00', to: isTime(night?.to) ? night.to : '07:00' },
  };
}

// What the lighting should be now, or null for the person's own. Night comes before an app.
export function wanted({ rules, night }, { app, minutes, profiles }) {
  if (night.mode && isNight(night, minutes)) return { key: `night:${night.mode}`, night: night.mode };
  const rule = rules.find(r => r.app === app && Object.hasOwn(profiles, r.profile));
  return rule ? { key: `profile:${rule.profile}`, profile: rule.profile } : null;
}

// `host`: ready(), profiles(), lighting(), apply(lighting), night(lighting, mode). Call tick() about once a second.
export function createAutomation({ store, name, host, frontApp = async () => null, clock = () => new Date() }) {
  const read = key => { try { return JSON.parse(store.getItem(key)); } catch { return null; } };
  const options = readOptions(read(name));
  // The change in force and the person's own lighting to go back to. Stored, so it survives closing the app.
  let active = read(`${name}.active`);
  if (typeof active?.key !== 'string' || !active.own) active = null;
  let app = null;
  let last = null;
  let busy = false;
  let pause = 0;

  async function look() {
    if (options.rules.length) {
      const front = await frontApp();
      if (front && front !== OWN_APP) app = front; // looking at this app's own window changes nothing
    }
    const now = clock();
    const profiles = host.profiles();
    const want = wanted(options, { app, minutes: now.getHours() * 60 + now.getMinutes(), profiles });
    const key = want?.key ?? null;
    const settled = key === last; // two looks in a row must agree, so passing over a window does nothing
    last = key;
    if (!settled || key === (active?.key ?? null)) return;
    const own = active?.own ?? host.lighting();
    await host.apply(!want ? own : want.night ? host.night(own, want.night) : profiles[want.profile]);
    active = want && { key, own };
    if (active) store.setItem(`${name}.active`, JSON.stringify(active));
    else store.removeItem(`${name}.active`);
  }

  return {
    options,
    async tick() {
      if (pause) pause--;
      if (busy || pause || !host.ready()) return;
      busy = true;
      try { await look(); } catch { pause = RETRY; } // asleep or just unplugged; it tries again later
      busy = false;
    },
    save() {
      store.setItem(name, JSON.stringify(options));
      pause = 0;
    },
  };
}
