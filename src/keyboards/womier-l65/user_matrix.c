#include "kbdef.h"
#include "gpio.h"
#include "user_matrix.h"

/* Six rows of lights in red, green and blue: 18 outputs, off when low. */
#define LED_MASK (uint8_t)0x3f

static __xdata uint8_t scan_pressed[MATRIX_COLS];
static uint8_t         scan_col;

uint8_t user_matrix_pressed(uint8_t col)
{
    return (col < MATRIX_COLS) ? scan_pressed[col] : 0;
}

void user_matrix_cols_deselect_all(void)
{
    GPIO_HIGH(4, KB_C_P4_MASK);
    GPIO_HIGH(5, KB_C_P5_MASK);
    GPIO_HIGH(6, KB_C_P6_MASK);
}

void user_matrix_scan_pre(void)
{
    GPIO_OUTPUT(4, KB_C_P4_MASK);
    GPIO_OUTPUT(5, KB_C_P5_MASK);
    GPIO_OUTPUT(6, KB_C_P6_MASK);
}

/* Columns stay driven high between scans, as at start-up. */
void user_matrix_scan_post(void) {}

void user_matrix_col_select(uint8_t col)
{
    scan_col = col;

    // clang-format off
    switch (col) {
        case 0:  P6_0 = 0; break;
        case 1:  P6_1 = 0; break;
        case 2:  P6_2 = 0; break;
        case 3:  P6_3 = 0; break;
        case 4:  P6_4 = 0; break;
        case 5:  P6_5 = 0; break;
        case 6:  P6_6 = 0; break;
        case 7:  P6_7 = 0; break;
        case 8:  P5_0 = 0; break;
        case 9:  P5_1 = 0; break;
        case 10: P5_2 = 0; break;
        case 11: P5_7 = 0; break;
        case 12: P4_0 = 0; break;
        case 13: P4_2 = 0; break;
        case 14: P4_3 = 0; break;
        case 15: P4_5 = 0; break;
    }
    // clang-format on
}

void user_matrix_col_deselect(uint8_t col)
{
    // clang-format off
    switch (col) {
        case 0:  P6_0 = 1; break;
        case 1:  P6_1 = 1; break;
        case 2:  P6_2 = 1; break;
        case 3:  P6_3 = 1; break;
        case 4:  P6_4 = 1; break;
        case 5:  P6_5 = 1; break;
        case 6:  P6_6 = 1; break;
        case 7:  P6_7 = 1; break;
        case 8:  P5_0 = 1; break;
        case 9:  P5_1 = 1; break;
        case 10: P5_2 = 1; break;
        case 11: P5_7 = 1; break;
        case 12: P4_0 = 1; break;
        case 13: P4_2 = 1; break;
        case 14: P4_3 = 1; break;
        case 15: P4_5 = 1; break;
    }
    // clang-format on
}

/* Row N on bit N, low = pressed, unused bits high. */
uint8_t user_matrix_read_rows(void)
{
    const uint8_t raw = (uint8_t)((P7 & 0x0f) | ((P5 << 1) & 0x30) | 0xc0);

    if (scan_col < MATRIX_COLS) {
        scan_pressed[scan_col] = (uint8_t)~raw;
    }
    return raw;
}

void user_matrix_sinks_off(void)
{
    GPIO_LOW(1, LED_MASK);
    GPIO_LOW(2, LED_MASK);
    GPIO_LOW(3, LED_MASK);
}
