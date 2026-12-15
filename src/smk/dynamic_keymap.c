#include "dynamic_keymap.h"
#include "layout.h"
#include "keycodes.h"
#include "kmstore.h"
#include "settings.h"
#include "matrix.h"

_Static_assert(DK_SIZE <= KM_PAYLOAD_MAX, "the VIA data does not fit a key map slot");

__xdata uint8_t  dk_bytes[DK_SIZE];
__xdata uint16_t dk_save_delay = VIA_TICKS_PER_SECOND * 2;

static __xdata bool     dirty;
static __xdata uint16_t quiet; /* ticks since the last change */
static __xdata uint8_t  last_tick;

/* The layout's own count of its layers in keymaps[], which layout.h declares without a size. */
extern const uint8_t keymap_layer_count;
#define FACTORY_LAYERS keymap_layer_count

extern uint8_t matrix_previous[MATRIX_COLS];

static uint16_t key_ofs(uint8_t layer, uint8_t row, uint8_t col)
{
    return ((uint16_t)(layer * MATRIX_ROWS + row) * MATRIX_COLS + col) * 2u;
}

static uint16_t encoder_ofs(uint8_t layer, bool clockwise)
{
    return DK_ENCODER_OFS + layer * 4u + (clockwise ? 0u : 2u);
}

static uint16_t read16(uint16_t ofs)
{
    return (uint16_t)dk_bytes[ofs] << 8 | dk_bytes[ofs + 1];
}

static void write16(uint16_t ofs, uint16_t code)
{
    dk_bytes[ofs]     = (uint8_t)(code >> 8);
    dk_bytes[ofs + 1] = (uint8_t)code;
}

void dk_mark_dirty(void)
{
    dirty = true;
    quiet = 0;
}

uint16_t dk_get(uint8_t layer, uint8_t row, uint8_t col)
{
    if (layer >= DK_LAYERS || row >= MATRIX_ROWS || col >= MATRIX_COLS) {
        return KC_NO;
    }
    return read16(key_ofs(layer, row, col));
}

void dk_set(uint8_t layer, uint8_t row, uint8_t col, uint16_t code)
{
    if (layer >= DK_LAYERS || row >= MATRIX_ROWS || col >= MATRIX_COLS) {
        return;
    }
    write16(key_ofs(layer, row, col), code);
    dk_mark_dirty();
}

uint16_t dk_encoder_get(uint8_t layer, bool clockwise)
{
    if (layer >= DK_LAYERS) {
        return KC_NO;
    }
    return read16(encoder_ofs(layer, clockwise));
}

void dk_encoder_set(uint8_t layer, bool clockwise, uint16_t code)
{
    if (layer >= DK_LAYERS) {
        return;
    }
    write16(encoder_ofs(layer, clockwise), code);
    dk_mark_dirty();
}

void dk_reset(void)
{
    for (uint8_t layer = 0; layer < DK_LAYERS; layer++) {
        for (uint8_t row = 0; row < MATRIX_ROWS; row++) {
            for (uint8_t col = 0; col < MATRIX_COLS; col++) {
                write16(key_ofs(layer, row, col), layer < FACTORY_LAYERS ? keymaps[layer][row][col] : KC_TRANSPARENT);
            }
        }
        write16(encoder_ofs(layer, true), layer == 0 ? VIA_ENCODER_CW : KC_TRANSPARENT);
        write16(encoder_ofs(layer, false), layer == 0 ? VIA_ENCODER_CCW : KC_TRANSPARENT);
    }
    dk_mark_dirty();
}

void dk_macro_reset(void)
{
    for (uint16_t i = 0; i < DK_MACRO_SIZE; i++) {
        dk_bytes[DK_MACRO_OFS + i] = 0;
    }
    dk_mark_dirty();
}

void dk_init(void)
{
    if (!km_load(dk_bytes, DK_SIZE)) {
        dk_reset();
        dk_macro_reset();
    }
    dirty     = false; /* the factory map needs no save until something changes */
    quiet     = 0;
    last_tick = VIA_TICKS();
}

static bool any_key_down(void)
{
    for (uint8_t col = 0; col < MATRIX_COLS; col++) {
        if (matrix_previous[col]) {
            return true;
        }
    }
    return false;
}

void dk_task(void)
{
    const uint8_t now     = VIA_TICKS();
    const uint8_t elapsed = (uint8_t)(now - last_tick);
    last_tick             = now;

    if (!dirty) {
        return;
    }
    if (quiet < 0xFFFFu - elapsed) {
        quiet += elapsed;
    }
    /* A save stops the keyboard for a few tens of milliseconds, so not while a key is down. */
    if (quiet < dk_save_delay || any_key_down()) {
        return;
    }

    dirty = false;
    settings_save_pre();
    km_save(dk_bytes, DK_SIZE);
    settings_save_post();
}
