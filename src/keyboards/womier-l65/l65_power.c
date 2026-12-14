#include "kbdef.h"
#include "l65_power.h"

/*
 * Copies what the original firmware does with the power pins: three equal samples
 * of P4.4, 10 ms apart, decide whether the cable supplies power, and P0.3 is low
 * exactly while it does. What P0.3 switches on the board is not known.
 */
#define TICKS_PER_SAMPLE 20
#define EQUAL_SAMPLES    3
#define GONE_SAMPLES     1000

static uint8_t last_tick;
static uint8_t high_samples;
static uint8_t low_samples;
static bool    usb_power;

/* Not static: the tests shorten the wait. */
__xdata uint16_t l65_power_gone_samples;

bool l65_usb_power(void)
{
    return usb_power;
}

bool l65_power_gone(void)
{
    return l65_power_gone_samples >= GONE_SAMPLES;
}

void l65_power_wake(void)
{
    l65_power_gone_samples = 0;
}

void l65_power_sample(void)
{
    if (P4 & USB_POWER_P4) {
        low_samples = 0;
        if (high_samples < EQUAL_SAMPLES) high_samples++;
    } else {
        high_samples = 0;
        if (low_samples < EQUAL_SAMPLES) low_samples++;
    }

    if (high_samples == EQUAL_SAMPLES) {
        usb_power = true;
    } else if (low_samples == EQUAL_SAMPLES) {
        usb_power = false;
    }

    if (usb_power) {
        P0_3                   = 0;
        l65_power_gone_samples = 0;
    } else {
        P0_3 = 1;
        if (l65_power_gone_samples < GONE_SAMPLES) l65_power_gone_samples++;
    }
}

void l65_power_task(void)
{
    const uint8_t now = l65_ticks;

    if ((uint8_t)(now - last_tick) < TICKS_PER_SAMPLE) {
        return;
    }
    last_tick = now;
    l65_power_sample();
}
