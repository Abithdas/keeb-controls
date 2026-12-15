#pragma once

#include <stdint.h>
#include <stdbool.h>

/*
 * The VIA key map in flash: two 1,024-byte slots, written in turn, just below the
 * settings sector. Each slot holds an 8-byte header and the payload:
 *
 *   0-1  magic 4C 36, written last, so a slot is valid only once it is complete
 *   2    version
 *   3    sequence number: the newer of two valid slots wins
 *   4-5  payload length, low byte first
 *   6-7  CRC-16/CCITT of bytes 2-5 and the payload, low byte first
 *
 * A power cut during a save leaves the other slot, and with it the last map, intact.
 */
#define KM_SLOT_SIZE    1024u
#define KM_HEADER_SIZE  8u
#define KM_PAYLOAD_MAX  (KM_SLOT_SIZE - KM_HEADER_SIZE)

/* Copies the newest valid slot into dst. False if neither slot is valid. */
bool km_load(__xdata uint8_t *dst, uint16_t len);

/* Writes src into the slot not in use. Does nothing if the slot in use already holds it. */
void km_save(const __xdata uint8_t *src, uint16_t len);
