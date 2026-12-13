// Desktop app only: gives the page the same `navigator.hid` it has in Chrome, backed by the app's Rust code.
// In a normal browser window.__TAURI__ does not exist and this does nothing.
(() => {
  const tauri = window.__TAURI__;
  if (!tauri?.core) return;
  const { invoke } = tauri.core;
  const target = new EventTarget();
  const rogue = {
    vendorId: 0x35ae, productId: 0x02a4, collections: [{ usagePage: 0xff00, usage: 2 }],
    opened: false, oninputreport: null,
    async open() { await invoke('hid_open'); this.opened = true; },
    async close() { this.opened = false; await invoke('hid_close'); },
    async sendReport(_id, data) { await invoke('hid_write', { data: Array.from(data) }); },
  };
  const womier = {
    vendorId: 0x258a, productId: 0x010c, collections: [{ usagePage: 0xff00, usage: 1, featureReports: [{ reportId: 6 }] }],
    opened: false,
    async open() { await invoke('womier_open'); this.opened = true; },
    async close() { this.opened = false; await invoke('womier_close'); },
    async sendFeatureReport(_id, data) { await invoke('womier_send', { data: Array.from(data) }); },
    async receiveFeatureReport() { return new DataView(Uint8Array.from(await invoke('womier_receive')).buffer); },
  };
  const keyboards = [{ raw: rogue, command: 'hid_present', seen: false }, { raw: womier, command: 'womier_present', seen: false }];
  const present = k => invoke(k.command).catch(() => false);
  const connected = async () => {
    const found = await Promise.all(keyboards.map(present));
    return keyboards.filter((_, i) => found[i]).map(k => k.raw);
  };
  const fire = (type, raw) => { const event = new Event(type); event.device = raw; target.dispatchEvent(event); };

  tauri.event.listen('hid-input', e => rogue.oninputreport?.({ data: new DataView(Uint8Array.from(e.payload).buffer) }));
  tauri.event.listen('hid-disconnect', () => { rogue.opened = false; fire('disconnect', rogue); });

  // Plugging the cable in later connects by itself, like Chrome's "connect" event.
  setInterval(async () => {
    for (const k of keyboards) {
      const now = await present(k);
      if (now && !k.seen) fire('connect', k.raw);
      if (!now && k.seen && k.raw.opened) { k.raw.opened = false; fire('disconnect', k.raw); }
      k.seen = now;
    }
  }, 1500);

  Object.defineProperty(navigator, 'hid', {
    configurable: true,
    value: Object.assign(target, {
      getDevices: connected,
      requestDevice: async ({ filters }) => (await connected()).filter(d => filters.some(f => f.vendorId === d.vendorId)),
    }),
  });
})();
