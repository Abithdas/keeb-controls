# Womier L65

SH68F90A, USB `258A:010C`, 67 keys and a knob, BK3632 for 2.4G and Bluetooth. The platform is the AULA F75's
([aula-f75.md](aula-f75.md)), with another pin map. **Nothing here has run on a real L65 yet.**

Facts below come from reading the keyboard's own firmware. They describe the hardware; no original code is included.

| Part | Pins | Compared with the F75 |
|---|---|---|
| Rows 0–5 (active low, pull-ups) | P7.0, P7.1, P7.2, P7.3, P5.3, P5.4 | same |
| Columns 0–15 (active low) | P6.0–P6.7, P5.0, P5.1, P5.2, P5.7, P4.0, P4.2, P4.3, P4.5 | one more: P4.5 |
| Knob | P7.4 (high bit), P4.6 (low bit) | **swapped with the mode switch** |
| Mode switch | P0.6 low = 2.4G, P0.5 low = Bluetooth, both high = cable; 10 equal samples | **F75: P7.4 and P4.5** |
| Wireless module | EUART0, direction P0.2, ready P4.7 | same |
| Lights | 18 outputs on P1, P2, P3 (bits 0–5) | same pins |

| Register | P0 | P1 | P2 | P3 | P4 | P5 | P6 | P7 |
|---|---|---|---|---|---|---|---|---|
| Direction (1 = output) | 0C | 3F | 3F | 3F | 2F | 87 | FF | E0 |
| Pull-ups | F8 | 3F | 3F | 3F | 6F | 9F | FF | FF |
| Level at start | 04 | 00 | 00 | 00 | 2D | 87 | FF | 00 |

## Knob

Reading (P7.4, P4.6) as a two-bit number, one click runs 3→2→0 or 0→1→3 for volume up, and 3→1→0 or 0→2→3 for
volume down.

## Power

The original samples P4.4 every 10 ms. Three equal samples decide whether the cable supplies power; P0.3 is low exactly
while it does, and also during sleep. While the cable supplies power, P0.4 low for 20 samples means "charging" and high
for 200 samples means "full".

P0.3 starts low, goes high at the first sample, and goes low again after three samples if the cable is in. This firmware
does the same.

What P0.3 switches is not known. No pin was found that starts or stops charging on the original's command, apart from
P0.3 as a candidate.

Unknown: P0.7 (an input the original debounces to set or clear one saved flag), P4.1 (output, low while awake, high
during sleep), P7.5–P7.7 (outputs, low).

## Wireless

The module speaks the F75's language (`aula_rf.c` describes it). `l65_rf.c` is written separately because these differ:

| What | L65 | F75 |
|---|---|---|
| Names at start | "Womier-L65 5.0 ", then "Womier-L65 3.0 ", 15 characters | other order, 16 characters |
| Key message (02) | modifiers, **five keys**, 0, 16-byte bitmap of the keys beyond the fifth | reserved byte after the modifiers |
| Status, state byte | 1 pairing, 2 reconnecting, **3 connected** | any value but 0 is treated as connected |
| Announcement (type 03) | answered with F0 | not answered |
| Before sleep | connected: `0C 08 07`, then `0B 00`; otherwise `0B 01` | not sent by the port |

Messages of type 08 (settings through the receiver) are ignored. After the last key is released, the empty key message
is repeated three times, as the original does.

| Keys | With the switch on | Short press | Held for three seconds |
|---|---|---|---|
| Fn + Q, W, E | Bluetooth | device 1, 2, 3 | pair it |
| Fn + R | 2.4G | nothing | pair the receiver |

## Sleep

| Switch | Sleeps after | Wakes by |
|---|---|---|
| 2.4G, Bluetooth | about 10 minutes without a key; 20 s without a connection (60 s while pairing); empty battery | any key |
| Cable | the computer suspends it, or 10 s without cable power | any key, the computer |

The knob and the mode switch do not wake it; nor do they on the original.

## Lights

Read from the original firmware; the same scheme as the AULA F75.

- The 16 key columns also select the light columns, one at a time.
- 21 PWM outputs set the colours of the column that is on: rows 0–5 on PWM0, PWM1 and PWM2 (18 channels, as on the F75), and a seventh row on PWM30–PWM32. The original drives that seventh row too. Its pins are probably P7.5–P7.7, the three outputs with no other use, and where its LEDs sit is not known.
- Period 0x04B0. DUTY1 = 0xB4 + channel (channel = row × 3 + colour), set once. DUTY2 = DUTY1 + value × 4, stopped at the period. Bank control 0x89.
- The original switches columns from its PWM interrupt in 20 slots: the 16 columns, then 4 empty ones.

This firmware runs one key scan, then 16 light steps of 400 µs, one column each, with the lights off during the scan. Each step paints one position of the effect.

| Keys | Does |
|---|---|
| Fn + \ | Next effect: radial, horizontal wave, vertical wave, white, off |
| Fn + Up / Down | Brightness, five levels |
| Fn + Right / Left | Speed, five levels |

Caps Lock lights its own key white, even with the lights off. Effect, brightness and speed are saved. The factory's own light keys and effects are not copied.

## VIA

The keys, the knob, macros and the lights can be changed live in VIA, by cable,
whatever the mode switch says. Load `via/womier-l65.json` in VIA's design tab.

- **USB.** Interface 0 is VIA's raw HID (usage page `0xFF60`, usage `0x61`, 32-byte
  reports without an ID; the PC sends by SET_REPORT, answers come on endpoint 2).
  Interface 1 is the keyboard, with report IDs: keyboard 3, system 1, media 2,
  bootloader 5. The bootloader report stays on interface 1 because sinowisp looks
  for it there. In a BIOS (boot protocol) the keyboard sends plain 8-byte reports.
  With VIA the debug console no longer goes out over USB.
- **Key map.** Four layers, the knob both ways on each, and 16 macros in 232 bytes,
  as QMK stores them (protocol 12). The factory keys are layers 0 and 1; layers 2
  and 3 start transparent. The board's own keys (Bluetooth 1-3, 2.4G and the light
  keys) are VIA's custom keys, from `QK_KB_0` in the order of `kbdef.h`.
- **Layer keys.** `MO`, `TG`, `TO`, `DF`, a modifier with a key such as
  `LCTL(KC_C)`, macros and `QK_BOOT`. A key lets go of the code it was pressed with.
- **Storage.** Two 1 KB flash slots at `0xE400` and `0xE800`, written in turn 2 s
  after the last change and never while a key is down. Each has a sequence number
  and a CRC, and its magic bytes go in last, so a power cut leaves the last map.
- **Lights.** VIA channel 3: brightness 1 and speed 3 (both 0-4), effect 2 (0-4,
  4 = off), edge light 4 (0 all, 1 sides only, 2 off). "Save" stores them.
- **Commands.** 0x01-0x15 as QMK. Unknown ones answer `0xFF` in byte 0. Buffer
  reads and writes carry up to 28 bytes and stop at the end of their buffer.
  0x0B enters the bootloader without an answer, as QMK.

The program now ends at `0xE3FF`. None of this has run on a real keyboard.

## Edge light

The LEDs along the sides and the bottom edge are the seventh light row. They show the
key effect's colour for their column. The edge light setting keeps all of them, only
the side columns, or none. It is kept in `user_settings.ul_effect`, which the L65 does
not use otherwise.

The side columns are set by `EDGE_SIDE_COLS` in `layouts/default/indicators.c`:
columns 0-2 and 13-15. The board has 32 edge LEDs, CLED1 to CLED32, numbered around
the edge: CLED1-6 on the left end, CLED7-26 along the front, CLED27-32 on the right end.
Sixteen columns drive them, so each column has two; taking the pairs in numbering
order gives the columns above. The pairing is read from the labels, not traced. To
check it with the stock firmware, run its rainbow at the slowest speed: each end
should show three colour steps of two LEDs.

## Ways to the bootloader

1. A request over USB, as on every SMK board.
2. Esc held while the chip starts (`rescue.c`). It runs right after the clock set-up, so it also helps when later code
   hangs. Plugging in the cable only starts the chip if it was off; with a charged battery it may not be.
3. Fn + B held for three seconds. It runs in the timer interrupt, so it survives a hanging main loop.

## Boards

| Board | What it does |
|---|---|
| `womier-l65-probe` | USB and ways 1 and 2 to the bootloader. Configures no pin. Does not type. |
| `womier-l65` | Typing and knob by cable, 2.4G and Bluetooth; sleep; lights; VIA. |

The probe does not sleep, so do not leave it running on the battery.
