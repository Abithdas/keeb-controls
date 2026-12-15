#pragma once

#include <stdint.h>
#include <stdbool.h>

/* VIA's raw HID protocol, version 12 (QMK's quantum/via.h). */
#define VIA_PROTOCOL_VERSION 0x000C

enum via_command_id {
    id_get_protocol_version              = 0x01,
    id_get_keyboard_value                = 0x02,
    id_set_keyboard_value                = 0x03,
    id_dynamic_keymap_get_keycode        = 0x04,
    id_dynamic_keymap_set_keycode        = 0x05,
    id_dynamic_keymap_reset              = 0x06,
    id_custom_set_value                  = 0x07,
    id_custom_get_value                  = 0x08,
    id_custom_save                       = 0x09,
    id_eeprom_reset                      = 0x0A,
    id_bootloader_jump                   = 0x0B,
    id_dynamic_keymap_macro_get_count    = 0x0C,
    id_dynamic_keymap_macro_get_buffer_size = 0x0D,
    id_dynamic_keymap_macro_get_buffer   = 0x0E,
    id_dynamic_keymap_macro_set_buffer   = 0x0F,
    id_dynamic_keymap_macro_reset        = 0x10,
    id_dynamic_keymap_get_layer_count    = 0x11,
    id_dynamic_keymap_get_buffer         = 0x12,
    id_dynamic_keymap_set_buffer         = 0x13,
    id_dynamic_keymap_get_encoder        = 0x14,
    id_dynamic_keymap_set_encoder        = 0x15,
    id_unhandled                         = 0xFF,
};

enum via_keyboard_value_id {
    id_uptime              = 0x01,
    id_layout_options      = 0x02,
    id_switch_matrix_state = 0x03,
    id_firmware_version    = 0x04,
    id_device_indication   = 0x05,
};

/* The lights are VIA channel 3, as QMK's RGB matrix: brightness 1, effect 2, speed 3;
 * then the board's edge light, 4. */
#define VIA_CHANNEL_LIGHTS 3
enum via_light_value_id {
    id_light_brightness = 1,
    id_light_effect     = 2,
    id_light_speed      = 3,
    id_light_edge       = 4,
};

/* Most bytes a buffer read or write carries. */
#define VIA_BUFFER_CHUNK 28

/* Answers the PC's last raw report, if one is waiting. Main loop. */
void via_task(void);

/* Handles one command in place. False when nothing is to be sent back. */
bool via_command(__xdata uint8_t *data);

/* The board's lights. via_light_set returns false for a value it does not know. */
uint8_t via_light_get(uint8_t id);
bool    via_light_set(uint8_t id, uint8_t value);
void    via_light_save(void);
void    via_light_reset(void);
