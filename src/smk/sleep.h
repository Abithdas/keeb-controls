#pragma once

#include <stdbool.h>

#ifdef SLEEP_ENABLE

void sleep_init(void);

void sleep_note_frame(bool frame_completed);

void sleep_note_activity(void);

#    ifdef SLEEP_REQUEST_ENABLED
// Sleep at the next sleep_task() in USER_SLEEP_RF mode, unless a key comes first.
void sleep_request(void);
#    endif

void sleep_task(void);

#else

#    define sleep_init()           ((void)0)
#    define sleep_note_frame(done) ((void)(done))
#    define sleep_note_activity()  ((void)0)
#    define sleep_request()        ((void)0)
#    define sleep_task()           ((void)0)

#endif
