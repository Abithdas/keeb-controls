#include "kbdef.h"
#include "kb.h"
#include "usb.h"
#include "rescue.h"
#include "l65_encoder.h"
#include "l65_power.h"
#include "l65_rf.h"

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

void kb_init(void)
{
    rf_init();
}

void kb_update(void)
{
    l65_encoder_task();
    l65_power_task();
    rf_task();

    /* On battery in the cable position no host can ever suspend the bus, so do it here. */
    if (!rf_is_wireless() && l65_power_gone()) {
        usb_suspended = 1;
    }
}

extern void indicators_next_effect(void);
extern void indicators_brightness_up(void);
extern void indicators_brightness_down(void);
extern void indicators_speed_up(void);
extern void indicators_speed_down(void);

bool kb_process_record(uint16_t keycode, bool key_pressed)
{
    rf_note_activity();

    switch (keycode) {
        case LNK_BT1:
            rf_link_key(RF_KEY_BT1, key_pressed);
            return false;
        case LNK_BT2:
            rf_link_key(RF_KEY_BT2, key_pressed);
            return false;
        case LNK_BT3:
            rf_link_key(RF_KEY_BT3, key_pressed);
            return false;
        case LNK_24G:
            rf_link_key(RF_KEY_24G, key_pressed);
            return false;
        case FX_NEXT:
            if (key_pressed) indicators_next_effect();
            return false;
        case BRI_UP:
            if (key_pressed) indicators_brightness_up();
            return false;
        case BRI_DN:
            if (key_pressed) indicators_brightness_down();
            return false;
        case SPD_UP:
            if (key_pressed) indicators_speed_up();
            return false;
        case SPD_DN:
            if (key_pressed) indicators_speed_down();
            return false;
        default:
            return true;
    }
}

void kb_send_report(__xdata report_keyboard_t *report)
{
    if (rf_is_wireless()) {
        rf_send_report(report);
        return;
    }
    usb_send_report(report);
}

void kb_send_nkro(__xdata report_nkro_t *report)
{
    if (rf_is_wireless()) {
        rf_send_nkro(report);
        return;
    }
    usb_send_nkro(report);
}

void kb_send_extra(__xdata report_extra_t *report)
{
    if (rf_is_wireless()) {
        rf_send_extra(report);
        return;
    }
    usb_send_extra(report);
}
