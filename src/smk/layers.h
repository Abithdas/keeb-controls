#pragma once

#include "kbdef.h"
#include <stdint.h>
#include <stdbool.h>

/*
 * Keys looked up in the VIA key map, with QMK's layer keys:
 *   MO(n) while held, TG(n) toggles, TO(n) turns on n alone, DF(n) sets the base layer.
 * A key's release sends the code it was pressed with, so a key remapped or a layer
 * changed while it is held never sticks. Modifier-and-key codes such as LCTL(KC_C),
 * QK_MACRO_0..15 and QK_BOOT work too.
 */
extern __xdata uint8_t layer_state;   /* bit n: layer n is on */
extern __xdata uint8_t default_layer; /* the base layer */

void layers_init(void);
void layers_task(void); /* plays macros */

void     layers_key(uint8_t row, uint8_t col, bool pressed);
void     layers_code(uint16_t code, bool pressed);
uint16_t layers_lookup(uint8_t row, uint8_t col);
uint16_t layers_encoder_lookup(bool clockwise);

/* matrix.c: send a plain key, modifier, media or system code. */
void send_keycode(uint16_t qcode, bool pressed);
