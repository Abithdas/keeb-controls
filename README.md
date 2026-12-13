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

`npm start`, then open http://localhost:8765 and press **Connect keyboard**. This needs Node and Python.

## Extras for the Womier L65

Everything on the Extras tab is off until you switch it on.

- Battery level (2.4G only)
- Knob: volume, or the key lighting
- Knob gestures: Shift to skip in a song, Ctrl for screen brightness, press twice for the next track (Windows app only)
- Music lighting (USB cable only; in Chrome or the Windows app)
- Lighting back to the factory default

## Good to know

- "Original" is what the keyboard held at the first connection since the app was opened.
- Backups and profiles are kept by the app or browser you made them in. Export them to keep a file.

## Development

`npm test` runs the tests (Node 20 or newer). The app is Tauri: `scripts/stage-web.ps1`, then `cargo build --release` in `src-tauri`.
Protocol notes: [Rogue 65](docs/protocol.md), [Womier L65](docs/womier-protocol.md).

The Womier L65 work builds on [deepan-alve/womier-l65-linux](https://github.com/deepan-alve/womier-l65-linux) (MIT).
