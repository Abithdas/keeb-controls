#pragma once

#include "kbdef.h"
#include <stdint.h>
#include <stdbool.h>

/*
 * The key map VIA edits, kept in RAM and saved to flash 2 s after the last change.
 *
 * dk_bytes holds, in VIA's own order and byte order (high byte first):
 *   the key map, DK_LAYERS x MATRIX_ROWS x MATRIX_COLS keycodes,
 *   the knob, DK_LAYERS x (clockwise, anticlockwise) keycodes,
 *   the macros, DK_MACRO_SIZE bytes of QMK send-string text, each ended by a 0.
 */
#define DK_LAYERS       4
#define DK_MACRO_COUNT  16
#define DK_KEYMAP_SIZE  (DK_LAYERS * MATRIX_ROWS * MATRIX_COLS * 2)
#define DK_ENCODER_OFS  DK_KEYMAP_SIZE
#define DK_ENCODER_SIZE (DK_LAYERS * 2 * 2)
#define DK_MACRO_OFS    (DK_ENCODER_OFS + DK_ENCODER_SIZE)
#define DK_MACRO_SIZE   232
#define DK_SIZE         (DK_MACRO_OFS + DK_MACRO_SIZE)

extern __xdata uint8_t dk_bytes[DK_SIZE];

/* Ticks of VIA_TICKS() without a change before a save. Not const: the tests shorten it. */
extern __xdata uint16_t dk_save_delay;

void dk_init(void); /* load from flash, or the factory map */
void dk_task(void); /* save when due */

uint16_t dk_get(uint8_t layer, uint8_t row, uint8_t col);
void     dk_set(uint8_t layer, uint8_t row, uint8_t col, uint16_t code);
uint16_t dk_encoder_get(uint8_t layer, bool clockwise);
void     dk_encoder_set(uint8_t layer, bool clockwise, uint16_t code);

void dk_reset(void);       /* factory keys and knob */
void dk_macro_reset(void); /* no macros */
void dk_mark_dirty(void);  /* a change made straight into dk_bytes */
