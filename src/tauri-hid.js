// Desktop app only: gives the page the same `navigator.hid` it has in Chrome, backed by the app's Rust code.
// In a normal browser window.__TAURI__ does not exist and this does nothing.
(() => {
  const tauri = window.__TAURI__;
  if (!tauri?.core) return;
  const { invoke } = tauri.core;
  const target = new EventTarget();
  // `n` is the keyboard's place in the Rust code's BOARDS list.
  const packets = (n, info) => Object.assign(new EventTarget(), info, {
    opened: false, oninputreport: null,
    async open() { await invoke('hid_open', { n }); this.opened = true; },
    async close() { this.opened = false; await invoke('hid_close', { n }); },
    async sendReport(_id, data) { await invoke('hid_write', { n, data: Array.from(data) }); },
  });
  const rogue = packets(0, { vendorId: 0x35ae, productId: 0x02a4, collections: [{ usagePage: 0xff00, usage: 2 }] });
  const receiver = packets(1, { vendorId: 0x3554, productId: 0xfa09, collections: [{ usagePage: 0xff02, usage: 2, outputReports: [{ reportId: 0x13 }] }] });
  // The Womier L65 with the open firmware: VIA's channel, 32-byte reports without an ID.
  const openFirmware = packets(2, { vendorId: 0x258a, productId: 0x010c, collections: [{ usagePage: 0xff60, usage: 0x61 }] });
  const womier = {
    vendorId: 0x258a, productId: 0x010c, collections: [{ usagePage: 0xff00, usage: 1, featureReports: [{ reportId: 6 }] }],
    opened: false,
    async open() { await invoke('womier_open'); this.opened = true; },
    async close() { this.opened = false; await invoke('womier_close'); },
    async sendFeatureReport(_id, data) { await invoke('womier_send', { data: Array.from(data) }); },
    async receiveFeatureReport() { return new DataView(Uint8Array.from(await invoke('womier_receive')).buffer); },
  };
  const keyboards = [
    { raw: rogue, command: 'hid_present', n: 0, seen: false },
    { raw: womier, command: 'womier_present', seen: false }, // the cable comes before the receiver, so it is the one picked
    { raw: openFirmware, command: 'hid_present', n: 2, seen: false },
    { raw: receiver, command: 'hid_present', n: 1, seen: false },
  ];
  const present = k => invoke(k.command, { n: k.n }).catch(() => false);
  const connected = async () => {
    const found = await Promise.all(keyboards.map(present));
    return keyboards.filter((_, i) => found[i]).map(k => k.raw);
  };
  const fire = (type, raw) => { const event = new Event(type); event.device = raw; target.dispatchEvent(event); };

  // Tauri keeps a page's listeners after the page is gone and would call them for every packet, so a page takes its own away.
  const listening = [];
  const listen = (name, use) => listening.push(tauri.event.listen(name, use));
  window.addEventListener('pagehide', () => listening.forEach(ready => ready.then(stop => stop())));

  for (const { raw, n } of keyboards.filter(k => k.n !== undefined)) {
    listen(`hid-input-${n}`, e => {
      const event = new Event('inputreport');
      Object.assign(event, { reportId: n === 1 ? 0x13 : 0, data: new DataView(Uint8Array.from(e.payload).buffer) });
      raw.oninputreport?.(event);
      raw.dispatchEvent(event);
    });
    listen(`hid-disconnect-${n}`, () => { raw.opened = false; fire('disconnect', raw); });
  }

  // Plugging the cable in later connects by itself, like Chrome's "connect" event.
  setInterval(async () => {
    for (const k of keyboards) {
      const now = await present(k);
      if (now && !k.seen) fire('connect', k.raw);
      if (!now && k.seen && k.raw.opened) { k.raw.opened = false; fire('disconnect', k.raw); }
      k.seen = now;
    }
  }, 1500);

  // The app opens on the keyboard used last.
  try {
    const started = sessionStorage.getItem('keeb.started');
    sessionStorage.setItem('keeb.started', 'yes');
    if (!started && localStorage.getItem('keeb.page') === 'womier.html' && !location.pathname.endsWith('womier.html')) location.replace('womier.html');
  } catch { /* no storage here */ }

  // Knob gestures picked in the Womier's Knob page start again with the app. There are none unless picked.
  (async () => {
    const saved = JSON.parse(localStorage.getItem('womier.extras'))?.gestures;
    if (!saved) return;
    const { readGestures, gestureList } = await import('./gestures.js');
    await invoke('knob_set', { gestures: gestureList(readGestures(saved)) });
  })().catch(() => {}); // nothing saved, or another program has that key combination

  Object.defineProperty(navigator, 'hid', {
    configurable: true,
    value: Object.assign(target, {
      getDevices: connected,
      requestDevice: async ({ filters }) => (await connected()).filter(d => filters.some(f => f.vendorId === d.vendorId)),
    }),
  });
})();
