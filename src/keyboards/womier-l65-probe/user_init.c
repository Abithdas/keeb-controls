#include "kbdef.h"
#include "user_init.h"

/* Every pin stays in its reset state: an input. */
void user_gpio_init(void) {}

void user_init(void)
{
    user_gpio_init();
}
