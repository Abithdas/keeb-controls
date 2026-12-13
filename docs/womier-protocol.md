# Womier L65 protocol notes

USB `258A:010C` by cable (feature report 6) and `3554:FA09` through the 2.4G receiver. The base is
[deepan-alve/womier-l65-linux](https://github.com/deepan-alve/womier-l65-linux/blob/main/docs/L65-protocol.md) (MIT).
Report 5 is the bootloader channel: never use it. This page lists only what that project does not cover.
It was worked out from the official app's code, which was read and never run.

- Header: `06 CMD INDEX 00 PACKETS PACKET SIZE_LO SIZE_HI`. Replies hold only the header and the data, without padding.
- Order: changed blocks first, then the settings block (`04`), which applies them.

## 2.4G receiver (interface 1, usage page `FF02`, report `13`, 20 bytes)

`13 CMD PACKETS PACKET INDEX<<4|LENGTH`, 14 data bytes, then the sum of the first 19 bytes.
Commands: layer `01`, key colours `02`, macro `03`, settings `04`, colour table `09` (490 bytes, without its end marker). A read adds `40`.

- Read: one request, then the keyboard sends every packet. Write: each packet is acknowledged with the same packet number.
- Packets get lost. Reads are collected over several requests; unacknowledged packets are sent again.
- Fill the unused bytes of a request with `FF`. With zeros, the request for layer 2 was lost 9 times in 10, with `FF` 0 in 10.
- Measured: everything read in about 2 s, a settings change written and checked in under 1 s, a key layer in 2 to 4 s.
- The public notes say key colours and layers 1-3 do not work over 2.4G. Here they read and write correctly.

Battery: read command `4A`, 2 bytes, the first is the level in percent. The second one is not understood.

## Live colours, side light, knob

- Live colours (`08`, cable only, not saved): 378 bytes, red green blue per key position. `INDEX` 2 with three zero bytes ends them.
- The side light has seven colours fixed in the firmware. Number 7 is black there, so Solid and Breathing have no multicolour. Modes 1 and 2 make their own colours.
- Settings byte `1A`: 0, the knob changes the volume; 1, it changes the lighting.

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

By cable: reading every block, and writing the settings block.
Over 2.4G: reading every block, changing the settings and restoring them, and writing every other kind of block with its own content.
Playing a macro and the mouse keys is not tested yet.
Which repeat mode is which, right and middle, and forward and back are inferred from the order in the official app.
