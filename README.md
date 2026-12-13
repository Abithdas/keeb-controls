# Keeb Controls

Control panel for two keyboards, with undo, backups and saved lighting profiles. Unofficial: not made by or connected to either keyboard brand.

| Keyboard | Connection | What it covers |
|---|---|---|
| Lethal Black Rogue 65 | USB cable | Lighting, per-key colours, keys, macros, settings |
| Womier L65 | USB cable or its 2.4G receiver | Effects, per-key colours, side light, four key layers, macros, settings, extras |

Firmware updates are not included.

## Install

Download the file for your system from the **Releases** page of this repository. The files are not signed, so your system warns the first time.

- **Windows 10 and 11:** run `Keeb-Controls-Windows.exe`. If SmartScreen appears: More info, then Run anyway.
- **macOS:** open `Keeb-Controls-macOS.dmg` and drag the app to Applications. If it is blocked: System Settings, Privacy & Security, Open Anyway. macOS may also ask for Input Monitoring, because these keyboards offer their settings on the same connection as their keys.
- **Linux:** install `Keeb-Controls-Linux.deb`. Or run the AppImage, after copying `60-keeb-controls.rules` to `/etc/udev/rules.d/`. Plug the keyboard in again afterwards.

Close the keyboard's official app first: the two would mix up each other's replies.

The macOS and Linux versions have not been tried with a real keyboard yet.

## Or use it in Chrome or Edge

`npm start`, then open http://localhost:8765 and press **Connect**. This needs Node and Python.

## Extras

Everything here is off until you switch it on. *Windows* means only in the Windows app.

Both keyboards, under Automation and App:

- Keep running next to the clock, and start with Windows (*Windows*)
- Lighting per app: a profile while a game or program is in front (*Windows*)
- Dim the lighting or turn it off at night
- Notice when a new version is out: asks GitHub for the newest version number when the app starts

Both keyboards, elsewhere:

- Ready-made themes, and sharing a lighting profile as a line of text (Lighting)
- Typing a text with one key (Macros). Not for passwords: anyone with the keyboard can read them

Womier L65:

- Settings: battery level, and an alert when it is low (2.4G only; the alert *Windows*)
- Knob: volume, or the key lighting
- Knob gestures: Shift or Ctrl with a turn, pressing twice or three times, each with an action you choose (*Windows*)
- Lighting, Live (USB cable only, never saved on the keyboard): music, fire, rain, waves, and on *Windows* the colours of your screen
- Status on the keys during live lighting: Caps Lock, muted microphone, volume, processor load, graphics card temperature (*Windows*)
- Lighting back to the factory default

Lighting per app and night work for the keyboard whose page is open. Each switch is saved by the keyboard, so the app switches only when something really changes.

## Good to know

- Colouring single keys works while Lighting, Paint keys is open, so a click elsewhere changes nothing.
- Backups are under Settings. "Restore original" there goes back to what the keyboard held at the first connection since the app was opened.
- Backups and profiles are kept by the app or browser you made them in. Export them to keep a file.
- Every section says whether it works by cable, over 2.4G or both. Using one that needs the other connection shows a short message.

## Development

`npm test` runs the tests (Node 20 or newer). The app is Tauri: `scripts/stage-web.ps1`, then `cargo build --release` in `src-tauri`.
Protocol notes: [Rogue 65](docs/protocol.md), [Womier L65](docs/womier-protocol.md).

The Womier L65 work builds on [deepan-alve/womier-l65-linux](https://github.com/deepan-alve/womier-l65-linux) (MIT).
