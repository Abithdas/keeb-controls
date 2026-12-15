#include "layers.h"
#include "dynamic_keymap.h"
#include "keycodes.h"
#include "report.h"
#include "layout.h"
#include "user_layout.h"
#include "kb.h"
#include "usb.h"

__xdata uint8_t layer_state;
__xdata uint8_t default_layer;

static __xdata uint16_t pressed_code[MATRIX_ROWS][MATRIX_COLS];

/* ------------------------------------------------------------------ macros */

/* QMK send-string bytes, as VIA writes them */
#define SS_QMK_PREFIX 1
#define SS_TAP_CODE   1
#define SS_DOWN_CODE  2
#define SS_UP_CODE    3
#define SS_DELAY_CODE 4

#define MACRO_IDLE     0xFFFFu
#define MACRO_GAP      4      /* ticks between a key's press and release, and before the next */
#define MACRO_DELAY_MAX 30000u /* ms */

/* US layout, from ' ' to '~'. Bit 7: with Shift. */
static const __code uint8_t ascii_keys[95] = {
    0x2c, 0x9e, 0xb4, 0xa0, 0xa1, 0xa2, 0xa4, 0x34,
    0xa6, 0xa7, 0xa5, 0xae, 0x36, 0x2d, 0x37, 0x38,
    0x27, 0x1e, 0x1f, 0x20, 0x21, 0x22, 0x23, 0x24,
    0x25, 0x26, 0xb3, 0x33, 0xb6, 0x2e, 0xb7, 0xb8,
    0x9f, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a,
    0x8b, 0x8c, 0x8d, 0x8e, 0x8f, 0x90, 0x91, 0x92,
    0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a,
    0x9b, 0x9c, 0x9d, 0x2f, 0x31, 0x30, 0xa3, 0xad,
    0x35, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a,
    0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x12,
    0x13, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1a,
    0x1b, 0x1c, 0x1d, 0xaf, 0xb1, 0xb0, 0xb5,
};

static __xdata uint16_t mp_pos = MACRO_IDLE;
static __xdata uint16_t mp_wait;
static __xdata uint8_t  mp_last;
static __xdata uint8_t  mp_up;      /* the key to let go next */
static __xdata bool     mp_up_due;
static __xdata bool     mp_up_shift;

static void macro_start(uint8_t id)
{
    if (mp_pos != MACRO_IDLE || id >= DK_MACRO_COUNT) {
        return;
    }
    /* VIA clears the last byte when it has written the whole buffer. */
    if (dk_bytes[DK_MACRO_OFS + DK_MACRO_SIZE - 1] != 0) {
        return;
    }

    uint16_t ofs = 0;
    while (id) {
        if (ofs >= DK_MACRO_SIZE) {
            return;
        }
        if (dk_bytes[DK_MACRO_OFS + ofs] == 0) {
            id--;
        }
        ofs++;
    }

    mp_pos    = ofs;
    mp_wait   = 0;
    mp_up_due = false;
    mp_last   = VIA_TICKS();
}

static uint8_t macro_next(void)
{
    if (mp_pos >= DK_MACRO_SIZE) {
        return 0;
    }
    return dk_bytes[DK_MACRO_OFS + mp_pos++];
}

static void macro_down(uint8_t kc, bool shift)
{
    if (shift) {
        set_weak_mods(MOD_BIT(KC_LEFT_SHIFT));
    }
    send_keycode(kc, true);
}

static void macro_release(uint8_t kc, bool shift)
{
    send_keycode(kc, false);
    if (shift) {
        set_weak_mods(0);
        send_keyboard_report();
    }
}

static void macro_tap(uint8_t kc, bool shift)
{
    macro_down(kc, shift);
    mp_up       = kc;
    mp_up_shift = shift;
    mp_up_due   = true;
    mp_wait     = MACRO_GAP;
}

static void macro_step(void)
{
    if (mp_up_due) {
        mp_up_due = false;
        macro_release(mp_up, mp_up_shift);
        mp_wait = MACRO_GAP;
        return;
    }

    const uint8_t b = macro_next();

    if (b == 0) {
        mp_pos = MACRO_IDLE;
        return;
    }

    if (b == SS_QMK_PREFIX) {
        const uint8_t action = macro_next();
        if (action == SS_TAP_CODE) {
            macro_tap(macro_next(), false);
        } else if (action == SS_DOWN_CODE) {
            send_keycode(macro_next(), true);
            mp_wait = MACRO_GAP;
        } else if (action == SS_UP_CODE) {
            send_keycode(macro_next(), false);
            mp_wait = MACRO_GAP;
        } else if (action == SS_DELAY_CODE) {
            uint16_t ms = 0;
            uint8_t  c;
            while ((c = macro_next()) != '|' && c != 0) {
                if (c >= '0' && c <= '9' && ms < MACRO_DELAY_MAX / 10u) {
                    ms = (uint16_t)(ms * 10u + (c - '0'));
                }
            }
            if (c == 0) {
                mp_pos--; /* the end of the macro: stop at the next step */
            }
            mp_wait = (uint16_t)((uint32_t)ms * VIA_TICKS_PER_SECOND / 1000u);
        }
        return;
    }

    if (b == '\n') {
        macro_tap(KC_ENTER, false);
    } else if (b == '\t') {
        macro_tap(KC_TAB, false);
    } else if (b == '\b') {
        macro_tap(KC_BACKSPACE, false);
    } else if (b >= 0x20 && b < 0x7F) {
        const uint8_t v = ascii_keys[b - 0x20];
        macro_tap(v & 0x7F, (v & 0x80) != 0);
    }
}

void layers_task(void)
{
    if (mp_pos == MACRO_IDLE) {
        return;
    }

    const uint8_t now     = VIA_TICKS();
    const uint8_t elapsed = (uint8_t)(now - mp_last);
    mp_last               = now;

    if (mp_wait > elapsed) {
        mp_wait -= elapsed;
        return;
    }
    mp_wait = 0;
    macro_step();
}

/* ------------------------------------------------------------------ layers */

void layers_init(void)
{
    layer_state   = 0;
    default_layer = 0;
    mp_pos        = MACRO_IDLE;
    for (uint8_t row = 0; row < MATRIX_ROWS; row++) {
        for (uint8_t col = 0; col < MATRIX_COLS; col++) {
            pressed_code[row][col] = KC_NO;
        }
    }
}

static uint8_t active_layers(void)
{
    return layer_state | (uint8_t)(1u << default_layer);
}

uint16_t layers_lookup(uint8_t row, uint8_t col)
{
    const uint8_t active = active_layers();

    for (int8_t layer = DK_LAYERS - 1; layer >= 0; layer--) {
        if (active & (1u << layer)) {
            const uint16_t code = dk_get((uint8_t)layer, row, col);
            if (code != KC_TRANSPARENT) {
                return code;
            }
        }
    }
    return KC_NO;
}

uint16_t layers_encoder_lookup(bool clockwise)
{
    const uint8_t active = active_layers();

    for (int8_t layer = DK_LAYERS - 1; layer >= 0; layer--) {
        if (active & (1u << layer)) {
            const uint16_t code = dk_encoder_get((uint8_t)layer, clockwise);
            if (code != KC_TRANSPARENT) {
                return code;
            }
        }
    }
    return KC_NO;
}

static void mods_and_key(uint16_t code, bool pressed)
{
    uint8_t       mods = (uint8_t)((code >> 8) & 0x0F);
    const uint8_t kc   = (uint8_t)code;

    if (code & 0x1000) {
        mods <<= 4; /* the right-hand modifiers */
    }
    if (IS_MODIFIER_KEYCODE(kc)) {
        mods |= MOD_BIT(kc);
    }

    if (pressed) {
        add_mods(mods);
        if (IS_BASIC_KEYCODE(kc)) {
            add_key(kc);
        }
    } else {
        if (IS_BASIC_KEYCODE(kc)) {
            del_key(kc);
        }
        del_mods(mods);
    }
    send_keyboard_report();
}

void layers_code(uint16_t code, bool pressed)
{
    if (IS_QK_MOMENTARY(code)) {
        const uint8_t bit = (uint8_t)(1u << (code & 0x07));
        if (pressed) {
            layer_state |= bit;
        } else {
            layer_state &= (uint8_t)~bit;
        }
        return;
    }
    if (IS_QK_TOGGLE_LAYER(code)) {
        if (pressed) {
            layer_state ^= (uint8_t)(1u << (code & 0x07));
        }
        return;
    }
    if (IS_QK_TO(code)) {
        if (pressed) {
            layer_state = (uint8_t)(1u << (code & 0x07));
        }
        return;
    }
    if (IS_QK_DEF_LAYER(code)) {
        if (pressed && (code & 0x1F) < DK_LAYERS) {
            default_layer = (uint8_t)(code & 0x1F);
        }
        return;
    }
    if (IS_QK_MACRO(code)) {
        if (pressed) {
            macro_start((uint8_t)(code - QK_MACRO));
        }
        return;
    }
    if (code == QK_BOOTLOADER) {
        if (pressed) {
            usb_request_isp(); /* the main loop jumps, never this one */
        }
        return;
    }

    if (!kb_process_record(code, pressed)) {
        return;
    }
    if (!layout_process_record(code, pressed)) {
        return;
    }

    if (IS_QK_MODS(code)) {
        mods_and_key(code, pressed);
        return;
    }
    send_keycode(code, pressed);
}

void layers_key(uint8_t row, uint8_t col, bool pressed)
{
    uint16_t code;

    if (pressed) {
        code                   = layers_lookup(row, col);
        pressed_code[row][col] = code;
    } else {
        code                   = pressed_code[row][col];
        pressed_code[row][col] = KC_NO;
    }
    layers_code(code, pressed);
}
