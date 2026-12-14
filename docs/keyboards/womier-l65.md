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

## Ways to the bootloader

1. A request over USB, as on every SMK board.
2. Esc held while the chip starts (`rescue.c`). It runs right after the clock set-up, so it also helps when later code
   hangs. Plugging in the cable only starts the chip if it was off; with a charged battery it may not be.
3. Fn + B held for three seconds. It runs in the timer interrupt, so it survives a hanging main loop.

## Boards

| Board | What it does |
|---|---|
| `womier-l65-probe` | USB and ways 1 and 2 to the bootloader. Configures no pin. Does not type. |
| `womier-l65` | Typing, knob and power handling by cable. No lights, wireless or sleep yet. |

Neither sleeps, so do not leave them running on the battery.
