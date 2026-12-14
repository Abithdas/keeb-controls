#pragma once

#include <stdbool.h>

/* Main loop: samples the power input every 10 ms. */
void l65_power_task(void);

/* One sample. Split out for the tests. */
void l65_power_sample(void);

/* Is the cable supplying power? */
bool l65_usb_power(void);
