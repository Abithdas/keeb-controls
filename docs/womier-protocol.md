# Womier L65 protocol notes

Wired only, USB `258A:010C`, feature report 6. The base is
[deepan-alve/womier-l65-linux](https://github.com/deepan-alve/womier-l65-linux/blob/main/docs/L65-protocol.md) (MIT).
Report 5 is the bootloader channel: never use it. This page lists only what that project does not cover.
It was worked out from the official app's code, which was read and never run.

- Header: `06 CMD INDEX 00 PACKETS PACKET SIZE_LO SIZE_HI`. Replies hold only the header and the data, without padding.
- Order: changed blocks first, then the settings block (`04`), which applies them.

## Macros (`05` / `85`, 512-byte packets)

A table of `[address u16, size u16]` per macro, then each macro: name length in bytes, UTF-16 name, 4-byte events.

| Byte | Meaning |
|---|---|
| 0 | bit 7: release; bits 4-6: kind (0 key, 1 modifier, 2 mouse button, 3/4 move, 5 wheel); bits 0-3: wait, high bits |
| 1-2 | wait after the event in ms, low 16 bits, high byte first |
| 3 | USB key code, or mouse button bit (1 left, 2 right, 4 middle), or wheel step (1 up, 255 down) |

Key entry: `03 MODE COUNT NUMBER`, mode 1 play COUNT times, 2 and 4 repeat.

## Mouse keys

`01 BUTTON COUNT INTERVAL`: 1 left, 2 middle, 3 right, 4 forward, 5 back, 8 scroll up, 9 scroll down.

## Tested on the real keyboard

Reading every block, and writing the settings block. Writing keys, colours, macros and mouse keys is not tested yet.
Which repeat mode is which, right and middle, and forward and back are inferred from the order in the official app.
