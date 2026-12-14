#include "kbdef.h"
#include "indicators.h"

#define STEPS_PER_FRAME 57
static __xdata uint8_t frame_steps;

/* No lights yet. The timer still calls in here, which the knob and the rescue keys use. */
void indicators_init(void) {}
void indicators_start(void) {}
void indicators_render(void) {}
void indicators_pre_update(void)
{
    l65_tick();
}
void indicators_post_update(void) {}
void indicators_pwm_enable(void) {}
void indicators_pwm_disable(void) {}
void indicators_apply_defaults(void) {}
void indicators_validate_settings(void) {}

bool indicators_update_step(keyboard_state_t *keyboard, uint8_t current_step)
{
    (void)keyboard;
    (void)current_step;

    /* sleep.c counts 21000 of these frames without a key: about ten minutes. */
    if (++frame_steps < STEPS_PER_FRAME) {
        return false;
    }
    frame_steps = 0;
    return true;
}
