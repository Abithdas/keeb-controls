#include "kbdef.h"
#include "kb.h"
#include "usb.h"
#include "rescue.h"
#include "l65_encoder.h"
#include "l65_power.h"

#define RESCUE_HOLD_TICKS 6000 /* about three seconds */

volatile uint8_t l65_ticks;

/* Not static: the tests shorten the wait. */
__xdata uint16_t l65_rescue_hold;

/*
 * Runs in the timer interrupt, so that Fn + B still reaches the bootloader when
 * the main loop hangs.
 */
void l65_tick(void)
{
    l65_ticks++;
    l65_encoder_sample();

    if ((user_matrix_pressed(RESCUE_FN_COL) & (1 << RESCUE_FN_ROW)) && (user_matrix_pressed(RESCUE_B_COL) & (1 << RESCUE_B_ROW))) {
        if (++l65_rescue_hold >= RESCUE_HOLD_TICKS) {
            rescue_jump_from_isr();
        }
    } else {
        l65_rescue_hold = 0;
    }
}

void kb_update(void)
{
    l65_encoder_task();
    l65_power_task();
}

void kb_send_report(__xdata report_keyboard_t *report)
{
    usb_send_report(report);
}

void kb_send_nkro(__xdata report_nkro_t *report)
{
    usb_send_nkro(report);
}

void kb_send_extra(__xdata report_extra_t *report)
{
    usb_send_extra(report);
}
