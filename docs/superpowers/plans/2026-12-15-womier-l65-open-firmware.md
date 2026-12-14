# Womier L65 Open Firmware Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Open firmware for the Womier L65 that types over cable, 2.4G and Bluetooth, keeps the lights and knob, and can be configured live in VIA (Vial afterwards, optional).

**Architecture:** A new `womier-l65` board in a fork of `Thaolia/smk_aulaF75` (SMK firmware with a working port for the AULA F75, the same platform). The L65 board reuses the F75 drivers with its own pin map. VIA support is new code: a raw HID interface, a key map stored in flash, and a definition file for the VIA app. Every build runs in SMK's simulator before it reaches the keyboard.

**Tech Stack:** C for SDCC (mcs51), Meson, Nix, uCsim simulator with Python tests, GitHub Actions, sinowisp 2.1.0 for flashing.

**Spec:** This document. Sources: the user's firmware copy (`womier-backup/`, private), `docs/womier-protocol.md`, [smk_aulaF75](https://github.com/Thaolia/smk_aulaF75) at `c5c6d75`, [womier-l65-linux](https://github.com/deepan-alve/womier-l65-linux), [QMK `via.h`](https://github.com/qmk/qmk_firmware/blob/master/quantum/via.h).

## Why not QMK itself

QMK does not support this 8-bit chip (SH68F90 family, 64 KB flash, 4 KB extra RAM). The QMK/Vial fork for 8051 chips lists SinoWealth as unsupported. VIA and Vial are only conversations over USB, so SMK can learn them.

## What the L65 firmware copy shows

Addresses are in the copy read on 2026-12-15. "Same" means identical to the F75 port.

| Part | L65 | F75 | Evidence |
|---|---|---|---|
| Rows (inputs, active low) | P7.0–P7.3, P5.3, P5.4 | Same | row read at `0x5E19` |
| Columns (active low, scan order) | P6.0–P6.7, P5.0, P5.1, P5.2, P5.7, P4.0, P4.2, P4.3, **P4.5** | 15 columns, no P4.5 | select table at `0x5D1B` |
| Matrix size | **6 × 16** | 6 × 15 | same table; right-hand keys use column 15 |
| Knob turn | **P7.4, P4.6** | P0.5, P0.6 | `0x7C29`, volume codes at `0x2589` |
| Knob press | column 15, row 1 | column 14, row 0 | slot 91 in the factory key map |
| Mode switch | **P0.6** low = 2.4G, **P0.5** low = Bluetooth, both high = cable | P7.4 and P4.5 | `0x78F4` |
| Wireless module | BK3632 over UART; direction P0.2, ready P4.7, baud registers `FF FB 0C` (260,870 baud) | Same | `0xA054`, `0xADF5`, `0x5E8A` |
| Interrupt priorities | IPH1=42, IPL1=41 | Same | `0xB020` |
| Lights | 18 outputs on P1, P2, P3 | Same | pin setup `0xA3B6` |
| Port directions P0–P7 | `0C 3F 3F 3F 2F 87 FF E0` | `9C 3F 3F 3F 4D 87 FF 60` | `0xA3B6` |
| Port pull-ups P0–P7 | `F8 3F 3F 3F 6F 9F FF FF` | `F8 3F 3F 3F 6F 9F FF DF` | `0xA3CE` |
| Port start values | P0=`04`, P1–P3=`00`, P4=`2D`, P5=`87`, P6=`FF`, P7=`00`, DRVCON=`05` | P0=`1C` | `0xA3E6` |
| Bootloader | MD5 `3e0ebd0c…`, entered by `A=5A, B=A5, ljmp FF00` | Same | copy of `0xF000–0xFFFF` |

A key's matrix position is `column = slot / 6`, `row = slot % 6`, with the slots in `src/womier/keyboard.js`.

**The video's keyboard:** the Weikav WK68 reports the same USB ID (`258A:010C`) and the same model reply (`01 CA`) as the L65, with 66 keys and a knob as well. It is probably the same board. Two projects cover its *settings* ([wk68-control](https://github.com/pavanjvm/wk68-control), [web configurator](https://github.com/1ashes/Weikav-Wk68-webdriver)); neither replaces the firmware, and no VIA firmware for it was found. The finished firmware might suit the WK68, but it stays unsupported until someone compares its pin setup.

## Open facts

| Fact | What is known | Settled in |
|---|---|---|
| P0.3, P0.4, P4.4 | P4.4 high for 3 checks turns a "power present" flag on, which drives P0.3 low; P0.4 is read only then. Probably USB power, charger enable and charge status. | Task 4 |
| P0.7 | A debounced input that clears a settings flag (`0xA763`) | Task 4 |
| P4.1, P7.5–P7.7 | Outputs, purpose unknown; the F75 port runs without knowing P4.1 | Task 4 |
| Colour order of the 18 light outputs | Expected same as the F75 | Task 5 |
| Where the side light sits | Probably in matrix positions without a key, such as row 0 | Task 5 |

## Global Constraints

- **Nothing is written to the keyboard without a separate yes from the user for that flash**, naming the file. Each gate below is one such question.
- No flash before: the simulator tests pass on that exact file, the Arduino Nano recovery tool is ready, a second keyboard is connected, and the restore file exists.
- Only `sinowisp write` is used. It never touches the bootloader at `0xF000–0xFFFF`.
- The vendor firmware, the copies in `womier-backup/` and code decompiled from them are never published. Pin facts may be.
- The fork stays GPL-2.0, credits SMK and Thaolia, and changes no other board's `.hex` unless the task says so.
- USB ID stays `258A:010C`; the product name becomes `Womier L65 SMK`.
- VIA: usage page `0xFF60`, usage `0x61`, 32-byte reports without a report ID, protocol version `0x000C`.
- 4 layers, 6 × 16, keycodes stored high byte first.
- Budget: flash ≤ 55 KB including stored data, extra RAM ≤ 3.5 KB, worst-case stack as checked by SMK's own test.
- Creating the GitHub repository and every push need the user's yes.

## Review Focus

1. **Firmware starts but hangs before USB.** The only case that needs the recovery tool. Holding Esc while plugging in must reach the bootloader. (Task 2)
2. **Power lost while saving a key map.** The last complete map must load, never a half one. (Task 7)
3. **A key remapped in VIA while it is held.** Its release must not stay stuck. (Task 8)
4. **VIA used while the switch is on 2.4G or Bluetooth with the cable in.** VIA must answer, and typing must follow the switch. (Task 6)
5. **Battery charging.** It must behave exactly as in the original firmware, including while the keyboard sleeps. (Tasks 4 and 6)

## Way back

- `womier-backup/firmware-restore.bin` is the first 61,440 bytes of the copy, the part sinowisp writes.
- Restore: `sinowisp write -d aula-f75 --format bin firmware-restore.bin`, then load the settings backup in Keeb Controls.
- With the new USB layout (from Task 6) the bootloader channel moves, so add `--isp_iface_num 0`.

---

### Task 1: Repository and cloud builds

**Files:**
- Create: `E:\womier-firmware` (fork checkout, branch `womier-l65`), `.github/workflows/l65.yml`, `README-L65.md`

**Interfaces:**
- Produces: a workflow that builds every board and runs the simulator tests, with the `.hex` files as artifacts.

- [ ] **Step 1:** Ask the user whether to create a public GitHub repository for the fork. Without a yes, build locally with Nix in WSL instead.
- [ ] **Step 2:** Check out `smk_aulaF75` at `c5c6d75`, add the workflow. Use upstream's `install-nix-action`, without the `cachix` step, which needs upstream's secret. Commands: `meson setup build`, `meson compile -C build`, `meson test -C build sim-tests --print-errorlogs`.
- [ ] **Step 3:** Record the SHA-256 of every board's `.hex` as `tests/baseline-hashes.txt`. Later tasks compare against it.
- [ ] **Step 4:** Run the workflow. Expected: `aula-f75_default_smk.hex` exists and `sim-tests` passes.
- [ ] **Step 5:** Commit `build: cloud builds for the L65 port`.

### Task 2: Rescue key at start-up

**Files:**
- Create: `src/keyboards/womier-l65/rescue.c`, `rescue.h`
- Modify: `src/main.c` (after `clock_init()`, before `user_init()`), `meson.build`
- Test: `tests/test_rescue.py`, `tests/devices.py`

**Interfaces:**
- Produces: `void rescue_check(void);` compiled only with `RESCUE_KEY_ENABLED`. It drives P6.0 low, waits 20 µs, reads P7.1 twenty times 1 ms apart, and calls `isp_jump()` only if every read is low. It leaves both pins as it found them and contains no unbounded loop.
- Produces: `class WomierL65Sim(UcsimSession)` with the L65's `COL_PIN` and `ROW_PIN` from the table above.

- [ ] **Step 1:** Write failing tests: `test_esc_held_reaches_bootloader` (program counter arrives at `0xFF00` with A=`5A`, B=`A5`), `test_no_key_boots_normally`, `test_esc_released_after_5ms_boots_normally`, `test_other_key_in_column_0_boots_normally`.
- [ ] **Step 2:** Run them. Expected: FAIL, no such board.
- [ ] **Step 3:** Implement `rescue_check`. Nothing may run before `clock_init()`: upstream notes that this bricks the keyboard.
- [ ] **Step 4:** Run the tests, then compare the other boards with `baseline-hashes.txt`. Expected: PASS, no change.
- [ ] **Step 5:** Commit `feat: hold Esc while plugging in to reach the bootloader`.

### Task 3: Probe firmware, and gates A and B

**Files:**
- Create: `src/keyboards/womier-l65-probe/` from `aula-f75-probe` (USB and bootloader return only; no output pin is driven except P6.0 during the rescue check)
- Test: `tests/test_probe.py`

- [ ] **Step 1:** Write failing tests: the probe enumerates as `258A:010C`; a 60-second simulated run changes no port direction register after `rescue_check`; the bootloader report jumps to `0xFF00`.
- [ ] **Step 2:** Implement and run. Expected: PASS.
- [ ] **Step 3: Gate A, ask the user.** Write the keyboard's **own original firmware** back with `firmware-restore.bin`. This proves the way back before anything new is tried. Read it again: it must equal the restore file outside `0xC600–0xEBFF`. Then restore the settings.
- [ ] **Step 4: Gate B, ask the user.** Write the probe. The keyboard will not type. Check three things: it appears on USB; `sinowisp` reaches the bootloader through USB; after replugging with Esc held it stays in the bootloader.
- [ ] **Step 5:** Return to the original firmware. If any check in gates A or B fails, stop the project here and report.
- [ ] **Step 6:** Commit `feat: L65 probe firmware`.

### Task 4: Typing, knob and charging by cable, and gate C

**Files:**
- Create: `src/keyboards/womier-l65/kbdef.h`, `kb.c`, `user_init.c`, `user_matrix.c`, `l65_encoder.c`, `l65_power.c`, `layouts/default/layout.c`
- Create: `docs/keyboards/womier-l65.md` (pin facts)
- Test: `tests/test_l65_matrix.py`, `tests/test_l65_power.py`

**Interfaces:**
- Produces: `#define MATRIX_ROWS 6`, `#define MATRIX_COLS 16`, `keymaps[4][6][16]`; `void l65_power_task(void)`; `bool l65_usb_power(void)`.

- [ ] **Step 1:** Settle the first three open facts by reading the routines around `0x9490–0x9538`, `0xA763`, `0x742A–0x7450` and `0x9A00–0x9A70` in the copy. Write the facts, not the code, in `womier-l65.md`. If charging cannot be explained, stop and ask.
- [ ] **Step 2:** Write failing tests: all 67 positions from `src/womier/keyboard.js` produce their factory key; three keys at once in one column; knob turn gives volume up and down; port registers after start-up equal the L65 row in the table; P0.3 follows P4.4 after 3 equal samples, as in the original.
- [ ] **Step 3:** Implement the board. Layer 1 carries the factory Fn keys that only need key codes. Fn + B held for 3 s enters the bootloader from the timer interrupt, as in the `gm610` board.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Gate C, ask the user.** Flash. The user types every key and turns the knob; a key tester page records them. Check that charging starts and that nothing gets warm.
- [ ] **Step 6:** Commit `feat: L65 typing, knob and power`.

### Task 5: Lights and side light

**Files:**
- Create: `src/keyboards/womier-l65/l65_rgb.c`, `l65_fx.c` (from the F75 files, 16 columns), `l65_side.c`
- Test: `tests/test_l65_rgb.py`

**Interfaces:**
- Produces: `void l65_rgb_set(uint8_t row, uint8_t col, uint8_t red, uint8_t green, uint8_t blue);`, effect numbers 0–N, side light modes Off, Solid, Breathing, Rainbow.

- [ ] **Step 1:** Compare the L65's light loading routine with the F75's documented channel order; record it.
- [ ] **Step 2:** Build a light finder: one position lights red, then green, then blue, moved on by the knob. The user says what lights up, which gives the side light positions. (Gate, ask the user.)
- [ ] **Step 3:** Write failing tests: each (row, column, colour) loads the recorded output; all outputs are off during a key scan; the caps indicator changes only its own position.
- [ ] **Step 4:** Implement, run, and let the user look at each effect one by one.
- [ ] **Step 5:** Commit `feat: L65 lights`.

### Task 6: 2.4G, Bluetooth, sleep, and the new USB layout

**Files:**
- Create: `src/keyboards/womier-l65/l65_rf.c`, `user_sleep.c` (from the F75 files; switch inputs P0.5 and P0.6, wake pins for 16 columns)
- Modify: `src/smk/usb.c`, `src/smk/usb.h`, `src/smk/report.c` behind `VIA_ENABLE`
- Create: `src/smk/raw_hid.h`
- Test: `tests/test_l65_link.py`, `tests/test_raw_hid.py`

The chip has only two USB input channels and SMK uses both. With `VIA_ENABLE`, interface 0 (channel 1, 16 bytes) carries the keyboard, media, system and bootloader reports with report IDs, and the 8-byte boot report when the PC selects boot mode. Interface 1 (channel 2) becomes the raw HID interface.

**Interfaces:**
- Produces: `void raw_hid_receive(__xdata uint8_t *data);` (32 bytes, implemented in Task 7) and `bool raw_hid_send(const __xdata uint8_t *data);`
- N-key rollover report: 16 bytes, covering key codes `0x00–0x6F`. Higher codes are sent in the 6-key report.

- [ ] **Step 1:** Write failing tests: switch positions give cable, 2.4G and Bluetooth; the wireless frames equal the F75's for the same keys; a 32-byte raw report is echoed by a test handler; the keyboard works in boot mode; a raw report arriving during typing loses no key event; with the switch on 2.4G and the cable in, raw HID still answers and keys go to the radio; during sleep P0.3 still follows P4.4.
- [ ] **Step 2:** Implement. Boards without `VIA_ENABLE` must keep their hashes.
- [ ] **Step 3:** Run the tests. Expected: PASS.
- [ ] **Step 4: Gate D, ask the user.** Flash. Test typing by cable, with the original 2.4G receiver and on one Bluetooth device, the PC's BIOS screen, sleep and wake, and one full battery day.
- [ ] **Step 5:** Commit `feat: L65 wireless, sleep and raw HID`.

### Task 7: Stored key map

**Files:**
- Create: `src/smk/dynamic_keymap.c`, `dynamic_keymap.h`, `src/platform/sh68f90/kmstore.c`, `kmstore.h`
- Modify: `src/smk/matrix.c` (look up through the functions below), `meson.build` (reserve 2 KB below the settings sector)
- Test: `tests/test_keymap_store.py`

**Interfaces:**
- Produces: `uint16_t dk_get(uint8_t layer, uint8_t row, uint8_t col);`, `void dk_set(uint8_t layer, uint8_t row, uint8_t col, uint16_t code);`, `uint16_t dk_encoder_get(uint8_t layer, bool clockwise);`, `void dk_encoder_set(uint8_t layer, bool clockwise, uint16_t code);`, `void dk_reset(void);`, `void dk_task(void);`, `extern __xdata uint8_t dk_bytes[1016];`
- `dk_bytes`: key map 768 bytes, knob 16 bytes, macros 232 bytes.
- Storage: two 1,024-byte slots written in turn. Header: magic `4C 36`, version, sequence number, length (2 bytes), CRC-16 (2 bytes). The magic is written last.

- [ ] **Step 1:** Write failing tests: first start uses the factory map; set, save, restart gives the new map; power cut at every 64th written byte gives the old map; both slots damaged gives the factory map; ten changes within 2 s cause one save; no save while a key is held.
- [ ] **Step 2:** Implement. `dk_task()` saves 2 s after the last change.
- [ ] **Step 3:** Run the tests and the RAM and stack checks. Expected: PASS within budget.
- [ ] **Step 4:** Commit `feat: key map stored on the keyboard`.

### Task 8: VIA

**Files:**
- Create: `src/smk/via.c`, `via.h`, `src/smk/layers.c`, `layers.h`, `via/womier-l65.json`
- Modify: `src/smk/matrix.c`
- Test: `tests/test_via.py`, `tests/test_layers.py`

**Interfaces:**
- Consumes: `dk_*`, `raw_hid_send`.
- Produces: commands `0x01–0x15` of `via.h`. Unknown commands answer `0xFF` in byte 0. Buffer reads and writes carry at most 28 bytes and are refused past the end. `0x0B` enters the bootloader.
- Layer keys: `MO`, `TG`, `TO`, `DF`, and a modifier with a key such as `LCTL(KC_C)`. A key's release uses the code it was pressed with.
- Lighting through VIA channel 3: brightness 1, effect 2, speed 3, colour 4. Side light through channel 0: mode 1, brightness 2, speed 3, colour 4.

- [ ] **Step 1:** Write failing tests: each command's request and reply bytes; a read crossing the end is refused; key remapped while held releases the old code; `MO` inside `TG`; macro text playback with a delay; `0x0A` returns everything to factory values.
- [ ] **Step 2:** Implement, run. Expected: PASS.
- [ ] **Step 3:** Write the definition file: vendor `0x258A`, product `0x010C`, matrix 6 × 16, key positions from `src/womier/keyboard.js`, the knob, and the light menus. Validate it against VIA's published schema.
- [ ] **Step 4: Gate E, ask the user.** Flash. In VIA: load the definition, see all keys, remap one, replug, confirm it stayed; change the knob, a macro and the lights.
- [ ] **Step 5:** Commit `feat: VIA support`.

### Task 9: Keeb Controls recognises the open firmware

**Files:**
- Modify: `E:\Claude\src\womier\app.js`, `E:\Claude\README.md`
- Test: `E:\Claude\tests\womier-app.test.js`

- [ ] **Step 1:** Write a failing test: a `258A:010C` keyboard named `Womier L65 SMK` without feature report 6 shows "This keyboard runs open firmware. Change its settings in VIA." and no setting is written.
- [ ] **Step 2:** Implement, run `node --test tests/*.test.js`. Expected: PASS.
- [ ] **Step 3:** Commit `feat: say when a Womier runs open firmware`.

### Task 10 (optional): Vial

Start only if the user wants it after using VIA. Vial needs its definition compressed inside the firmware, the `0xFE` command group (protocol 6) and an unlock key combination. Tap dance, combos and key overrides are separate features that SMK does not have. Write a plan of its own, using the flash and RAM left after Task 8.

---

## What the user loses with the open firmware

- Keeb Controls and the Womier app stop working with the L65 until the original firmware is written back. That includes live lighting, profiles and the battery alert.
- Effects will resemble the original ones, not match them.
- The warranty may be void.

## What the user must provide

1. The recovery tool, before gate A: an Arduino Nano (ATmega328P), a P-channel MOSFET, a 10 kΩ resistor and thin wires, wired as in [sinodude-serial](https://github.com/karstx/sinodude/tree/main/firmware). It powers the chip with 5 V itself, so the battery and USB cable must be unplugged while it is used.
2. Photos of the board showing the programming pads, before gate A. Opening the case is needed for this.
3. A second keyboard during every flash.
4. Answers at gates A to E and at the light finder in Task 5.
