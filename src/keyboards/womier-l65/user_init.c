#include "kbdef.h"
#include "user_init.h"
#include "gpio.h"

/*
 * The original firmware's pin set-up, taken over whole. Some pins have a purpose
 * that is still unknown (P0.7, P4.1, P7.5-P7.7); leaving them as the original does
 * is safer than guessing. Levels come before directions, so that no output starts
 * at the wrong level.
 */
void user_gpio_init(void)
{
    GPIO_WRITE(0, 0x04);
    GPIO_WRITE(1, 0x00);
    GPIO_WRITE(2, 0x00);
    GPIO_WRITE(3, 0x00);
    GPIO_WRITE(4, 0x2d);
    GPIO_WRITE(5, 0x87);
    GPIO_WRITE(6, 0xff);
    GPIO_WRITE(7, 0x00);

    GPIO_PULLUP_WRITE(0, 0xf8);
    GPIO_PULLUP_WRITE(1, 0x3f);
    GPIO_PULLUP_WRITE(2, 0x3f);
    GPIO_PULLUP_WRITE(3, 0x3f);
    GPIO_PULLUP_WRITE(4, 0x6f);
    GPIO_PULLUP_WRITE(5, 0x9f);
    GPIO_PULLUP_WRITE(6, 0xff);
    GPIO_PULLUP_WRITE(7, 0xff);

    GPIO_DIR_WRITE(0, 0x0c);
    GPIO_DIR_WRITE(1, 0x3f);
    GPIO_DIR_WRITE(2, 0x3f);
    GPIO_DIR_WRITE(3, 0x3f);
    GPIO_DIR_WRITE(4, 0x2f);
    GPIO_DIR_WRITE(5, 0x87);
    GPIO_DIR_WRITE(6, 0xff);
    GPIO_DIR_WRITE(7, 0xe0);
}

void user_init(void)
{
    user_gpio_init();
}
