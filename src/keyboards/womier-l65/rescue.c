#include "rescue.h"
#include "sh68f90.h"
#include "gpio.h"
#include "delay.h"
#include "isp.h"
#include <stdbool.h>
#include <stdint.h>

/* Esc sits on column P6.0 and row P7.1, both active low. */
#define RESCUE_COL _P6_0
#define RESCUE_ROW _P7_1

#define RESCUE_READS 20

unsigned char rescue_key_down(void)
{
    return (P7 & RESCUE_ROW) == 0;
}

void rescue_check(void)
{
    const uint8_t col_dir    = P6CR;
    const uint8_t row_dir    = P7CR;
    const uint8_t row_pullup = P7PCR;
    bool          held       = true;

    GPIO_INPUT(7, RESCUE_ROW);
    GPIO_PULLUP_ON(7, RESCUE_ROW);
    GPIO_LOW(6, RESCUE_COL);
    GPIO_OUTPUT(6, RESCUE_COL);
    delay_us(20);

    for (uint8_t i = 0; i < RESCUE_READS; i++) {
        if (!rescue_key_down()) {
            held = false;
            break;
        }
        delay_ms(1);
    }

    P6CR  = col_dir;
    P7PCR = row_pullup;
    P7CR  = row_dir;

    if (held) {
        isp_jump();
    }
}

/*
 * The bootloader reboots by jumping and never executes RETI. Entered straight
 * from a handler, the chip would keep treating that interrupt as still running
 * and hold back the bootloader's own USB interrupt. So return from the interrupt
 * first, to a place that then jumps.
 */
void rescue_jump_from_isr(void) __naked
{
    // clang-format off
    __asm
        clr     IE.7
        mov     dptr, #00001$
        push    dpl
        push    dph
        reti
    00001$:
        ljmp    _isp_jump
    __endasm;
    // clang-format on
}
