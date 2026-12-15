#include "l65_rgb.h"
#include "sh68f90.h"
#include "pwm.h"

/*
 * DUTY2 for every position, worked out when the position is painted, so loading a
 * column in the timer interrupt is copying only. Channel = row * 3 + colour.
 */
__xdata uint16_t l65_rgb_duty[L65_RGB_COLS][L65_RGB_CHANNELS]; /* not static: the tests read it in release builds too */

/* Value 255 would end 17 counts past the period on the highest phases; stop at the period. */
static uint16_t to_duty(uint8_t channel, uint8_t value)
{
    const uint16_t d = (uint16_t)(((uint16_t)value << 2) + L65_RGB_PHASE(channel));

    return (d > L65_RGB_PERIOD) ? L65_RGB_PERIOD : d;
}

#define PHASE_SET(pwm, ch)                    \
    do {                                      \
        const uint16_t p = L65_RGB_PHASE(ch); \
        SET_PWM_DUTY(pwm, p, p);              \
    } while (0)

void l65_rgb_init(void)
{
    const uint8_t perdh = (uint8_t)(L65_RGB_PERIOD >> 8);
    const uint8_t perdl = (uint8_t)L65_RGB_PERIOD;

    l65_rgb_banks_off();

    PWM0PERDH = perdh;
    PWM0PERDL = perdl;
    PWM1PERDH = perdh;
    PWM1PERDL = perdl;
    PWM2PERDH = perdh;
    PWM2PERDL = perdl;
    PWM3PERDH = perdh;
    PWM3PERDL = perdl;

    /* DUTY1 is the phase and never changes; DUTY2 equal to it is a pulse of nothing. */
    PHASE_SET(PWM20, 0);
    PHASE_SET(PWM21, 1);
    PHASE_SET(PWM22, 2);
    PHASE_SET(PWM23, 3);
    PHASE_SET(PWM24, 4);
    PHASE_SET(PWM25, 5);
    PHASE_SET(PWM10, 6);
    PHASE_SET(PWM11, 7);
    PHASE_SET(PWM12, 8);
    PHASE_SET(PWM13, 9);
    PHASE_SET(PWM14, 10);
    PHASE_SET(PWM15, 11);
    PHASE_SET(PWM03, 12);
    PHASE_SET(PWM04, 13);
    PHASE_SET(PWM05, 14);
    PHASE_SET(PWM00, 15);
    PHASE_SET(PWM01, 16);
    PHASE_SET(PWM02, 17);
    PHASE_SET(PWM30, 18);
    PHASE_SET(PWM31, 19);
    PHASE_SET(PWM32, 20);

    l65_rgb_clear();
}

void l65_rgb_clear(void)
{
    for (uint8_t col = 0; col < L65_RGB_COLS; col++) {
        for (uint8_t ch = 0; ch < L65_RGB_CHANNELS; ch++) {
            l65_rgb_duty[col][ch] = L65_RGB_PHASE(ch);
        }
    }
}

void l65_rgb_set(uint8_t row, uint8_t col, uint8_t red, uint8_t green, uint8_t blue)
{
    if (row >= L65_RGB_ROWS || col >= L65_RGB_COLS) {
        return;
    }
    const uint8_t ch = (uint8_t)(row * 3);

    l65_rgb_duty[col][ch]     = to_duty(ch, red);
    l65_rgb_duty[col][ch + 1] = to_duty((uint8_t)(ch + 1), green);
    l65_rgb_duty[col][ch + 2] = to_duty((uint8_t)(ch + 2), blue);
}

/* The original's order: PWM20-25, PWM10-15, PWM03-05, PWM00-02, then PWM30-32. */
void l65_rgb_load_column(uint8_t col)
{
    if (col >= L65_RGB_COLS) {
        return;
    }
    const __xdata uint16_t *const d = l65_rgb_duty[col];

    SET_PWM_DUTY_2(PWM20, d[0]);
    SET_PWM_DUTY_2(PWM21, d[1]);
    SET_PWM_DUTY_2(PWM22, d[2]);
    SET_PWM_DUTY_2(PWM23, d[3]);
    SET_PWM_DUTY_2(PWM24, d[4]);
    SET_PWM_DUTY_2(PWM25, d[5]);
    SET_PWM_DUTY_2(PWM10, d[6]);
    SET_PWM_DUTY_2(PWM11, d[7]);
    SET_PWM_DUTY_2(PWM12, d[8]);
    SET_PWM_DUTY_2(PWM13, d[9]);
    SET_PWM_DUTY_2(PWM14, d[10]);
    SET_PWM_DUTY_2(PWM15, d[11]);
    SET_PWM_DUTY_2(PWM03, d[12]);
    SET_PWM_DUTY_2(PWM04, d[13]);
    SET_PWM_DUTY_2(PWM05, d[14]);
    SET_PWM_DUTY_2(PWM00, d[15]);
    SET_PWM_DUTY_2(PWM01, d[16]);
    SET_PWM_DUTY_2(PWM02, d[17]);
    SET_PWM_DUTY_2(PWM30, d[18]);
    SET_PWM_DUTY_2(PWM31, d[19]);
    SET_PWM_DUTY_2(PWM32, d[20]);
}

/* Channel 0 of each bank carries the switch; the others only PWM_SS, as in the original. */
void l65_rgb_banks_on(void)
{
    PWM01CON = PWM_SS;
    PWM02CON = PWM_SS;
    PWM03CON = PWM_SS;
    PWM04CON = PWM_SS;
    PWM05CON = PWM_SS;
    PWM11CON = PWM_SS;
    PWM12CON = PWM_SS;
    PWM13CON = PWM_SS;
    PWM14CON = PWM_SS;
    PWM15CON = PWM_SS;
    PWM21CON = PWM_SS;
    PWM22CON = PWM_SS;
    PWM23CON = PWM_SS;
    PWM24CON = PWM_SS;
    PWM25CON = PWM_SS;
    PWM31CON = PWM_SS;
    PWM32CON = PWM_SS;

    PWM00CON = L65_RGB_BANK_ON;
    PWM10CON = L65_RGB_BANK_ON;
    PWM20CON = L65_RGB_BANK_ON;
    PWM30CON = L65_RGB_BANK_ON;
}

void l65_rgb_banks_off(void)
{
    PWM00CON = PWM_CON_PARKED;
    PWM10CON = PWM_CON_PARKED;
    PWM20CON = PWM_CON_PARKED;
    PWM30CON = PWM_CON_PARKED;
}
