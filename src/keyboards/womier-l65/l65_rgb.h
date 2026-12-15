#pragma once

#include <stdint.h>

/*
 * The L65's lights, as its original firmware drives them.
 *
 * The 16 key columns also select the light columns. For the column that is on,
 * 21 PWM outputs set the colours: rows 0-5 in red, green and blue on PWM0, PWM1 and
 * PWM2 (the same 18 channels as the AULA F75), and a seventh row on PWM30-PWM32.
 * Where the seventh row's LEDs sit on the board is not known yet.
 *
 * Every number here is the original's: period 0x04B0, DUTY1 = 0xB4 + channel, set
 * once, and DUTY2 = DUTY1 + (value << 2) for each column. Bank control 0x89.
 */
#define L65_RGB_ROWS     7
#define L65_RGB_COLS     16
#define L65_RGB_CHANNELS (L65_RGB_ROWS * 3)

#define L65_RGB_PERIOD      0x04B0u
#define L65_RGB_PHASE(ch)   (uint16_t)(0xB4u + (ch))
#define L65_RGB_BANK_ON     0x89u

/* Periods and phases, all dark, every bank off. */
void l65_rgb_init(void);

/* Everything dark. Main loop only. */
void l65_rgb_clear(void);

/* One position. From the timer interrupt only. */
void l65_rgb_set(uint8_t row, uint8_t col, uint8_t red, uint8_t green, uint8_t blue);

/* The column's 21 values into the PWM registers, while the banks are off. */
void l65_rgb_load_column(uint8_t col);

void l65_rgb_banks_on(void);
void l65_rgb_banks_off(void);
