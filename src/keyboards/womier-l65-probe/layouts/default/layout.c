#include "kbdef.h"
#include "layout.h"
#include "user_layout.h"
#include <stdint.h>

/* Never used, because the probe reads no keys. KC_NO is 0. */
const uint16_t keymaps[][MATRIX_ROWS][MATRIX_COLS] = {
    [0] = {{KC_NO}},
};

bool layout_process_record(uint16_t keycode, bool key_pressed)
{
    (void)keycode;
    (void)key_pressed;
    return true;
}
