#pragma once

/*
 * Ways into the factory bootloader that do not depend on a working USB link.
 * Built only for boards with 'rescue_key' in meson.build.
 */

/* Enters the bootloader if Esc is held while the keyboard starts. Call after clock_init(). */
void rescue_check(void);

/* Is the rescue key pressed right now? Only meaningful while rescue_check() drives its column. */
unsigned char rescue_key_down(void);

/* Enters the bootloader from inside an interrupt handler. Never returns. */
void rescue_jump_from_isr(void);
