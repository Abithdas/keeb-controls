#include "kbdef.h"
#include "indicators.h"
#include "settings.h"
#include "tick.h"
#include "led_effect.h"
#include "user_matrix.h"
#include "l65_rgb.h"

#include LED_GEOMETRY_HEADER
_Static_assert(LED_GEOMETRY_ROWS == L65_RGB_ROWS && LED_GEOMETRY_COLS == L65_RGB_COLS,
               "the light geometry in meson.build does not match l65_rgb.h");

/*
 * The timer runs one key scan, then 16 light steps of 400 us, one column each.
 * Each step lights its column and paints one position of the effect, so the
 * whole effect is repainted every 112 steps, about 21 times a second.
 */

/* Effects: the shared ones, in their order, then off. */
#define EFFECT_DEFAULT FX_HORIZONTAL

#define LEVELS 5
static const __code uint8_t gain[LEVELS]   = {51, 102, 153, 204, 255};
static const __code uint8_t speeds[LEVELS] = {1, 2, 4, 8, 16};
#define BRIGHTNESS_DEFAULT 2
#define SPEED_DEFAULT      2

/* Caps Lock lights its own key in white: row 3, column 0 of the key matrix. */
#define HID_LED_CAPS_LOCK (1u << 1)
#define CAPS_ROW          3
#define CAPS_COL          0
#define CAPS_LEVEL        200

/*
 * Time for l65_tick(), which counts half milliseconds. A light step is 400 us; the
 * key scan between rounds is a guess, about 450 us (16 columns, two 10 us waits
 * each). Counted in 50 us units.
 */
#define STEP_UNITS 8
#define SCAN_UNITS 9
#define TICK_UNITS 10

/*
 * The edge light is the seventh light row: all of it, only the sides, or none.
 * The mode lives in user_settings.ul_effect, which the L65 does not use otherwise.
 * EDGE_SIDE_COLS are the columns whose edge LEDs sit on the ends. The board has 32 edge
 * LEDs, CLED1 to CLED32, numbered around the edge: CLED1-6 on the left end, CLED27-32
 * on the right. With two LEDs a column, in order, those are columns 0-2 and 13-15.
 * The pairing is read from the numbering, not traced, so it is not proven.
 */
#define EDGE_MODE      user_settings.ul_effect
#define EDGE_ALL       0
#define EDGE_SIDES     1
#define EDGE_OFF       2
#define EDGE_ROW       (L65_RGB_ROWS - 1)
#define EDGE_SIDE_COLS 0xE007u

/* sleep.c counts 21000 of these without a key: 57 half milliseconds, so ten minutes. */
#define TICKS_PER_FRAME 57

static __xdata uint8_t led_col;
static __xdata uint8_t paint_row;
static __xdata uint8_t paint_col;
static __xdata uint8_t phase;
static __xdata uint8_t time_units;
static __xdata uint8_t frame_ticks;

/* --------------------------------------------------------------- output */

void indicators_pwm_enable(void)
{
    l65_rgb_banks_on();
}

void indicators_pwm_disable(void)
{
    l65_rgb_banks_off();
    user_matrix_cols_deselect_all();
}

/*
 * Saving the settings erases a flash page with interrupts off for about 5 ms. The
 * column that was on would stay on for all of it, twelve times its usual share.
 */
void settings_save_pre(void)
{
    tick_pause();
    indicators_pwm_disable();
}

void settings_save_post(void)
{
    indicators_pwm_enable();
    tick_resume();
}

/* ------------------------------------------------------------- painting */

static bool edge_lit(uint8_t col)
{
    if (EDGE_MODE == EDGE_ALL) {
        return true;
    }
    return EDGE_MODE == EDGE_SIDES && (EDGE_SIDE_COLS >> col & 1u);
}

static void paint_one(bool caps_on)
{
    uint8_t rgb[3];

    if (caps_on && paint_row == CAPS_ROW && paint_col == CAPS_COL) {
        l65_rgb_set(paint_row, paint_col, CAPS_LEVEL, CAPS_LEVEL, CAPS_LEVEL);
    } else if (paint_row == EDGE_ROW && !edge_lit(paint_col)) {
        l65_rgb_set(paint_row, paint_col, 0, 0, 0);
    } else if (led_effect_rgb((led_effect_t)user_settings.led_effect, paint_row, paint_col, phase,
                              gain[user_settings.led_brightness], rgb)) {
        l65_rgb_set(paint_row, paint_col, rgb[0], rgb[1], rgb[2]);
    } else {
        l65_rgb_set(paint_row, paint_col, 0, 0, 0);
    }

    if (++paint_col < L65_RGB_COLS) {
        return;
    }
    paint_col = 0;
    if (++paint_row < L65_RGB_ROWS) {
        return;
    }
    paint_row = 0;
    phase     = (uint8_t)(phase + speeds[user_settings.led_speed]);
}

/* Returns true once a frame, for sleep.c. */
static bool keep_time(void)
{
    bool frame = false;

    time_units = (uint8_t)(time_units + STEP_UNITS);
    if (led_col == 0) {
        time_units = (uint8_t)(time_units + SCAN_UNITS); /* a key scan ran before this step */
    }
    while (time_units >= TICK_UNITS) {
        time_units = (uint8_t)(time_units - TICK_UNITS);
        l65_tick();
        if (++frame_ticks >= TICKS_PER_FRAME) {
            frame_ticks = 0;
            frame       = true;
        }
    }
    return frame;
}

void indicators_pre_update(void)
{
    indicators_pwm_disable();
}

bool indicators_update_step(keyboard_state_t *keyboard, uint8_t current_step)
{
    (void)current_step;

    const bool caps_on = (keyboard->led_state & HID_LED_CAPS_LOCK) != 0;
    const bool frame   = keep_time();

    if (caps_on || user_settings.led_effect < FX_OFF) {
        paint_one(caps_on);

        /* Values in while the banks are off, then the column, then the banks. */
        l65_rgb_load_column(led_col);
        user_matrix_col_select(led_col);
        indicators_pwm_enable();
    }

    if (++led_col >= L65_RGB_COLS) {
        led_col = 0;
    }
    return frame;
}

void indicators_post_update(void) {}
void indicators_render(void) {}

/* ------------------------------------------------------------- settings */

void indicators_init(void)
{
    led_col     = 0;
    paint_row   = 0;
    paint_col   = 0;
    phase       = 0;
    time_units  = 0;
    frame_ticks = 0;
    l65_rgb_init();
}

void indicators_start(void)
{
    indicators_validate_settings();
}

void indicators_apply_defaults(void)
{
    user_settings.led_effect     = EFFECT_DEFAULT;
    user_settings.led_brightness = BRIGHTNESS_DEFAULT;
    user_settings.led_speed      = SPEED_DEFAULT;
    EDGE_MODE                    = EDGE_ALL;
}

void indicators_validate_settings(void)
{
    if (user_settings.led_effect > FX_OFF) {
        user_settings.led_effect = EFFECT_DEFAULT;
    }
    if (user_settings.led_brightness >= LEVELS) {
        user_settings.led_brightness = BRIGHTNESS_DEFAULT;
    }
    if (user_settings.led_speed >= LEVELS) {
        user_settings.led_speed = SPEED_DEFAULT;
    }
    if (EDGE_MODE > EDGE_OFF) {
        EDGE_MODE = EDGE_ALL;
    }
}

/* ------------------------------------------------------------- Fn keys */

void indicators_next_effect(void)
{
    if (++user_settings.led_effect > FX_OFF) {
        user_settings.led_effect = 0;
    }
    l65_rgb_clear();
    settings_mark_dirty();
}

static void step_level(uint8_t *level, bool up)
{
    if (up) {
        if (*level + 1u >= LEVELS) {
            return;
        }
        (*level)++;
    } else {
        if (*level == 0) {
            return;
        }
        (*level)--;
    }
    settings_mark_dirty();
}

void indicators_brightness_up(void)
{
    step_level(&user_settings.led_brightness, true);
}

void indicators_brightness_down(void)
{
    step_level(&user_settings.led_brightness, false);
}

void indicators_speed_up(void)
{
    step_level(&user_settings.led_speed, true);
}

void indicators_speed_down(void)
{
    step_level(&user_settings.led_speed, false);
}

/* ----------------------------------------------------------------- VIA */

#ifdef VIA_ENABLE
#    include "via.h"

/* VIA's light menu: brightness and speed 0-4, effect 0-4 with 4 = off, edge light 0-2
 * (all, sides, off). See via/womier-l65.json. */
uint8_t via_light_get(uint8_t id)
{
    switch (id) {
        case id_light_brightness:
            return user_settings.led_brightness;
        case id_light_effect:
            return user_settings.led_effect;
        case id_light_edge:
            return EDGE_MODE;
        default:
            return user_settings.led_speed;
    }
}

bool via_light_set(uint8_t id, uint8_t value)
{
    switch (id) {
        case id_light_brightness:
            user_settings.led_brightness = value < LEVELS ? value : LEVELS - 1;
            return true;
        case id_light_effect:
            user_settings.led_effect = value <= FX_OFF ? value : FX_OFF;
            l65_rgb_clear();
            return true;
        case id_light_speed:
            user_settings.led_speed = value < LEVELS ? value : LEVELS - 1;
            return true;
        case id_light_edge:
            EDGE_MODE = value <= EDGE_OFF ? value : EDGE_OFF;
            return true;
        default:
            return false;
    }
}

void via_light_save(void)
{
    settings_mark_dirty();
}

void via_light_reset(void)
{
    indicators_apply_defaults();
    l65_rgb_clear();
    settings_mark_dirty();
}
#endif
