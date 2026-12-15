#include "kbdef.h"
#include "l65_encoder.h"
#include "host.h"
#ifdef VIA_ENABLE
#    include "layers.h"

/* The code the knob sent, so that its release matches even if the layer changed. */
static __xdata uint16_t knob_code;
#endif

#define USAGE_VOLUME_UP   0x00E9
#define USAGE_VOLUME_DOWN 0x00EA

/* In samples of about 500 us: how long a volume key stays down, and the gap before the next one. */
#define KNOB_GAP  4
#define KNOB_HOLD (KNOB_GAP + 8)

#define KNOB_PENDING_MAX 8

static volatile __data uint8_t hold;
static volatile __data int8_t  pending;
static volatile __bit          release_due;

static __xdata uint8_t phase;
static __xdata uint8_t history; /* the last three phases, two bits each, newest lowest */

void l65_encoder_sample(void)
{
    uint8_t now = 0;

    if (hold != 0) {
        hold--;
        if (hold == KNOB_GAP) {
            release_due = 1;
        }
    }

    if (P7 & KNOB_A_P7) {
        now = 2;
    }
    if (P4 & KNOB_B_P4) {
        now |= 1;
    }
    if (now == phase) {
        return;
    }
    phase   = now;
    history = (uint8_t)(((history << 2) & 0x3c) | now);

    /* One click runs through all three phases, from both high to both low or back. */
    if (history == 0x07 || history == 0x38) {
        if (pending < KNOB_PENDING_MAX) pending++;
    } else if (history == 0x0b || history == 0x34) {
        if (pending > -KNOB_PENDING_MAX) pending--;
    }
}

void l65_encoder_task(void)
{
    int8_t step;

    if (release_due) {
        release_due = 0;
#ifdef VIA_ENABLE
        layers_code(knob_code, false);
#else
        host_consumer_send(0);
#endif
        return;
    }
    if (hold != 0) {
        return;
    }

    ET2  = 0; /* the interrupt changes `pending` too */
    step = pending;
    if (step > 0) {
        pending--;
    } else if (step < 0) {
        pending++;
    }
    ET2 = 1;

    if (step == 0) {
        return;
    }
#ifdef VIA_ENABLE
    knob_code = layers_encoder_lookup(step > 0);
    layers_code(knob_code, true);
#else
    host_consumer_send(step > 0 ? USAGE_VOLUME_UP : USAGE_VOLUME_DOWN);
#endif
    hold = KNOB_HOLD;
}
