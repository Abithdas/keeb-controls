# Rogue 65 lighting

Browser app for the lighting on a Lethal Black Rogue 65, with undo, redo and saved profiles. Unofficial.

## Run
1. In this folder: `npm start`
2. Open http://localhost:8765 in Chrome or Edge.
3. USB cable plugged in, official Lethal Black app closed. Click **Connect keyboard** and pick **Rogue65**.

## Limits
- Lighting only. USB cable only.
- Close the official app first. This page cannot detect it reliably, and the two can mix up each other's replies.
- "Original" is the lighting at the first connection since the page was opened. Reloading the page takes a new one, so save a profile for anything you want to keep.
- Profiles live in this browser; use Export to back them up.

## Tests
`npm test` (Node 20+). Protocol notes: `docs/protocol.md`.

## Checked on the keyboard
- Proof page: set static red and restored the previous lighting.

## Womier L65

Open `womier.html`, or use the keyboard switch at the top of the page. It works over the USB cable and through the 2.4G receiver, not over Bluetooth.
It covers effects, per-key colours, the side light, four key layers, macros, sleep, debounce and tap time.
Not included: music lighting and firmware updates. See `docs/womier-protocol.md` for what is tested.
