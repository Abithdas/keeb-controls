#include "kbdef.h"
#include "user_sleep.h"

#ifdef SLEEP_ENABLE

/* No wake source is set up on this board, so it must never sleep. */
user_sleep_mode_t user_sleep_supported(void)
{
    return USER_SLEEP_NONE;
}

void user_sleep_prepare(void) {}
void user_sleep_wake(void) {}

bool user_sleep_ready(void)
{
    return true;
}

void user_sleep_cancel(void) {}

#endif
