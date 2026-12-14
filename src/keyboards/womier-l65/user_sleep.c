#include "kbdef.h"
#include "user_sleep.h"
#include "user_init.h"
#include "gpio.h"
#include "extint.h"
#include "l65_power.h"
#include "l65_rf.h"

#ifdef SLEEP_ENABLE

/*
 * Every column is low and every row has its pull-up, so any key pulls a row low and
 * wakes the chip through INT4. The order is the original firmware's: levels first,
 * then directions.
 */

/* With wireless, the idle timers decide; by cable, the computer does. */
user_sleep_mode_t user_sleep_supported(void)
{
    return rf_is_wireless() ? USER_SLEEP_RF : USER_SLEEP_USB;
}

static void park_keys(void)
{
    GPIO_INPUT(7, _P7_0 | _P7_1 | _P7_2 | _P7_3);
    GPIO_PULLUP_ON(7, _P7_0 | _P7_1 | _P7_2 | _P7_3);
    GPIO_INPUT(5, _P5_3 | _P5_4);
    GPIO_PULLUP_ON(5, _P5_3 | _P5_4);

    GPIO_LOW(6, KB_C_P6_MASK);
    GPIO_LOW(5, KB_C_P5_MASK);
    GPIO_LOW(4, KB_C_P4_MASK | KNOB_B_P4);
    GPIO_LOW(7, KNOB_A_P7);
    GPIO_LOW(0, _P0_5 | _P0_6 | _P0_7);

    GPIO_OUTPUT(6, KB_C_P6_MASK);
    GPIO_OUTPUT(5, KB_C_P5_MASK);
    GPIO_OUTPUT(4, KB_C_P4_MASK | KNOB_B_P4);
    GPIO_OUTPUT(7, KNOB_A_P7);
    GPIO_OUTPUT(0, _P0_5 | _P0_6 | _P0_7);
}

/* Only with wireless: the serial port, the charging input and the pull-ups that would draw current. */
static void park_rest(void)
{
    GPIO_PULLUP_OFF(0, _P0_0 | _P0_1);
    GPIO_OUTPUT(0, _P0_0 | _P0_1);
    GPIO_LOW(0, _P0_0 | _P0_1);

    GPIO_PULLUP_OFF(0, _P0_4 | _P0_5 | _P0_6 | _P0_7);
    GPIO_OUTPUT(0, _P0_4 | _P0_5 | _P0_6 | _P0_7);
    GPIO_LOW(0, _P0_4 | _P0_5 | _P0_6 | _P0_7);

    GPIO_PULLUP_OFF(4, KNOB_B_P4);
    GPIO_PULLUP_OFF(7, KNOB_A_P7);
}

void user_sleep_prepare(void)
{
    rf_sleep_prepare();

    park_keys();
    if (rf_is_wireless()) {
        park_rest();
    }
    P4_1 = 1;
    if (rf_is_wireless()) {
        P0_3 = 0;
    }
    extint_wake_arm();
}

void user_sleep_wake(void)
{
    extint_wake_disable();
    user_gpio_init();
    l65_power_wake();
    rf_sleep_wake(); /* last: it needs the pins back */
}

bool user_sleep_ready(void)
{
    return true;
}

void user_sleep_cancel(void) {}

#endif
