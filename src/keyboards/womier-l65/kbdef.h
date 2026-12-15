#pragma once

#include "sh68f90.h"
#include "keycodes.h"
#include <stdint.h>
#include <stdbool.h>

/*
 * Womier L65: SH68F90A, 258A:010C, 67 keys and a knob.
 * Where each pin was found is in docs/keyboards/womier-l65.md.
 *
 * Nothing here has run on a real keyboard.
 */
#define USB_MANUFACTURER "SMK"
#define USB_PRODUCT      "Womier L65 SMK"

#define MATRIX_ROWS 6
#define MATRIX_COLS 16

/* Columns, active low: 0-7 = P6.0-P6.7, 8-10 = P5.0-P5.2, 11 = P5.7, 12 = P4.0, 13 = P4.2, 14 = P4.3, 15 = P4.5 */
#define KB_C_P4_MASK (uint8_t)(_P4_0 | _P4_2 | _P4_3 | _P4_5)
#define KB_C_P5_MASK (uint8_t)(_P5_0 | _P5_1 | _P5_2 | _P5_7)
#define KB_C_P6_MASK (uint8_t)0xff

/* Rows, active low with pull-ups: 0-3 = P7.0-P7.3, 4 = P5.3, 5 = P5.4 */

/* Knob. The AULA F75 has these on P0.5/P0.6, which is the L65's mode switch. */
#define KNOB_A_P7 _P7_4
#define KNOB_B_P4 _P4_6

/* Mode switch: P0.6 low = 2.4G, P0.5 low = Bluetooth, both high = cable. See l65_rf.c. */

/* Power */
#define USB_POWER_P4 _P4_4 /* input, high while the cable supplies power */

/* Keys held for three seconds to reach the bootloader */
#define RESCUE_FN_COL 9
#define RESCUE_FN_ROW 5
#define RESCUE_B_COL  5
#define RESCUE_B_ROW  4

/* The factory's Fn + Q, W, E and R, then the light keys. They start at QK_KB_0,
   where VIA puts a definition's own keys, in this order (via/womier-l65.json). */
enum custom_keycodes {
    LNK_BT1 = QK_KB,
    LNK_BT2,
    LNK_BT3,
    LNK_24G,
    FX_NEXT,
    BRI_UP,
    BRI_DN,
    SPD_UP,
    SPD_DN,
};

/* One key scan, then one light step per column. See layouts/default/indicators.c. */
#define LED_SUBFRAMES_PER_SCAN MATRIX_COLS

/* Keys down in a column, bit N = row N. Refreshed by every scan. */
uint8_t user_matrix_pressed(uint8_t col);

/* Called from the timer interrupt, every 500 us on average. */
void l65_tick(void);

/* Free-running count of l65_tick() calls. */
extern volatile uint8_t l65_ticks;

/* VIA: its clock, and the knob's factory keys */
#define VIA_TICKS()          l65_ticks
#define VIA_TICKS_PER_SECOND 2000u
#define VIA_ENCODER_CW       KC_AUDIO_VOL_UP
#define VIA_ENCODER_CCW      KC_AUDIO_VOL_DOWN
