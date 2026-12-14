#pragma once

/* Reads the knob. Timer interrupt only. */
void l65_encoder_sample(void);

/* Sends the volume steps the knob collected. Main loop only. */
void l65_encoder_task(void);
