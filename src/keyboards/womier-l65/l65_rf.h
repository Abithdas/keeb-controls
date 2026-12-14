#pragma once

#include "report.h"
#include <stdbool.h>
#include <stdint.h>

/*
 * Wireless: a BK3632 module on EUART0. It speaks the same language as the AULA F75's
 * (src/keyboards/aula-f75/aula_rf.c); what differs is listed in docs/keyboards/womier-l65.md.
 */

typedef enum {
    RF_LINK_WIRED = 0,
    RF_LINK_24G   = 1,
    RF_LINK_BT    = 2,
} rf_link_t;

/* What a link key asks for. The first three are the Bluetooth slots as sent to the module. */
#define RF_KEY_BT1 1
#define RF_KEY_BT2 2
#define RF_KEY_BT3 3
#define RF_KEY_24G 4

/* Reads the mode switch and starts on that link. After usb_init(). */
void rf_init(void);

/* Main loop only. */
void rf_task(void);

rf_link_t rf_link(void);
bool      rf_is_wireless(void);

/* A short press picks the Bluetooth slot, three seconds start pairing. Only for the link the switch is on. */
void rf_link_key(uint8_t key, bool pressed);

/* Any key: puts off the sleep of an unconnected keyboard. */
void rf_note_activity(void);

void rf_send_report(__xdata report_keyboard_t *report);
void rf_send_nkro(__xdata report_nkro_t *report);
void rf_send_extra(__xdata report_extra_t *report);

/* Around the chip's power-down. They do nothing in the cable position. */
void rf_sleep_prepare(void);
void rf_sleep_wake(void);
