#pragma once

#include "sh68f90.h"
#include "keycodes.h"

/*
 * Womier L65 bring-up probe.
 *
 * Proves the round trip to the bootloader on real hardware: start, appear on USB,
 * go back to the bootloader on request or when Esc is held at start-up.
 *
 * It configures no pin. Only the rescue check at start-up drives one column for a
 * moment. It has no sleep either, so do not leave it running on the battery.
 */
#define USB_MANUFACTURER "SMK"
#define USB_PRODUCT      "Womier L65 SMK probe"

#define MATRIX_ROWS 6
#define MATRIX_COLS 16
