#include "via.h"
#include "usb.h"
#include "report.h"
#include "dynamic_keymap.h"
#include "layers.h"
#include "kbdef.h"

extern uint8_t matrix_previous[MATRIX_COLS];

void via_task(void)
{
    if (!usb_raw_ready) {
        return;
    }
    if (via_command(usb_raw_buf)) {
        usb_raw_send(usb_raw_buf);
    }
    usb_raw_ready = 0;
}

static void read_buffer(__xdata uint8_t *data, uint16_t base, uint16_t size)
{
    const uint16_t ofs = (uint16_t)data[1] << 8 | data[2];
    uint8_t        len = data[3];

    if (len > VIA_BUFFER_CHUNK) {
        len = VIA_BUFFER_CHUNK;
    }
    for (uint8_t i = 0; i < len; i++) {
        data[4 + i] = (ofs + i < size) ? dk_bytes[base + ofs + i] : 0; // nothing past the end
    }
}

static void write_buffer(__xdata uint8_t *data, uint16_t base, uint16_t size)
{
    const uint16_t ofs = (uint16_t)data[1] << 8 | data[2];
    uint8_t        len = data[3];

    if (len > VIA_BUFFER_CHUNK) {
        len = VIA_BUFFER_CHUNK;
    }
    for (uint8_t i = 0; i < len; i++) {
        if (ofs + i < size) { // nothing past the end
            dk_bytes[base + ofs + i] = data[4 + i];
        }
    }
    dk_mark_dirty();
}

static void switch_matrix_state(__xdata uint8_t *data)
{
    // per row, columns 15..8 then 7..0, as QMK packs a 16-column row
    for (uint8_t row = 0; row < MATRIX_ROWS; row++) {
        uint16_t bits = 0;
        for (uint8_t col = 0; col < MATRIX_COLS; col++) {
            if (matrix_previous[col] & (1u << row)) {
                bits |= (uint16_t)1u << col;
            }
        }
        data[2 + row * 2] = (uint8_t)(bits >> 8);
        data[3 + row * 2] = (uint8_t)bits;
    }
}

bool via_command(__xdata uint8_t *data)
{
    switch (data[0]) {
        case id_get_protocol_version:
            data[1] = VIA_PROTOCOL_VERSION >> 8;
            data[2] = VIA_PROTOCOL_VERSION & 0xFF;
            break;

        case id_get_keyboard_value:
            switch (data[1]) {
                case id_uptime:
                case id_layout_options:
                case id_firmware_version:
                    data[2] = data[3] = data[4] = data[5] = 0;
                    break;
                case id_switch_matrix_state:
                    switch_matrix_state(data);
                    break;
                default:
                    data[0] = id_unhandled;
                    break;
            }
            break;

        case id_set_keyboard_value:
            if (data[1] != id_layout_options && data[1] != id_device_indication) {
                data[0] = id_unhandled;
            }
            break;

        case id_dynamic_keymap_get_keycode: {
            const uint16_t code = dk_get(data[1], data[2], data[3]);
            data[4]             = (uint8_t)(code >> 8);
            data[5]             = (uint8_t)code;
            break;
        }

        case id_dynamic_keymap_set_keycode:
            dk_set(data[1], data[2], data[3], (uint16_t)data[4] << 8 | data[5]);
            break;

        case id_dynamic_keymap_reset:
            dk_reset();
            break;

        case id_custom_set_value:
            if (data[1] != VIA_CHANNEL_LIGHTS || !via_light_set(data[2], data[3])) {
                data[0] = id_unhandled;
            }
            break;

        case id_custom_get_value:
            if (data[1] == VIA_CHANNEL_LIGHTS && data[2] >= id_light_brightness && data[2] <= id_light_speed) {
                data[3] = via_light_get(data[2]);
            } else {
                data[0] = id_unhandled;
            }
            break;

        case id_custom_save:
            if (data[1] == VIA_CHANNEL_LIGHTS) {
                via_light_save();
            } else {
                data[0] = id_unhandled;
            }
            break;

        case id_eeprom_reset:
            dk_reset();
            dk_macro_reset();
            layers_init();
            via_light_reset();
            break;

        case id_bootloader_jump:
            usb_request_isp(); // usb_task() jumps; QMK sends no answer either
            return false;

        case id_dynamic_keymap_macro_get_count:
            data[1] = DK_MACRO_COUNT;
            break;

        case id_dynamic_keymap_macro_get_buffer_size:
            data[1] = (uint8_t)(DK_MACRO_SIZE >> 8);
            data[2] = (uint8_t)DK_MACRO_SIZE;
            break;

        case id_dynamic_keymap_macro_get_buffer:
            read_buffer(data, DK_MACRO_OFS, DK_MACRO_SIZE);
            break;

        case id_dynamic_keymap_macro_set_buffer:
            write_buffer(data, DK_MACRO_OFS, DK_MACRO_SIZE);
            break;

        case id_dynamic_keymap_macro_reset:
            dk_macro_reset();
            break;

        case id_dynamic_keymap_get_layer_count:
            data[1] = DK_LAYERS;
            break;

        case id_dynamic_keymap_get_buffer:
            read_buffer(data, 0, DK_KEYMAP_SIZE);
            break;

        case id_dynamic_keymap_set_buffer:
            write_buffer(data, 0, DK_KEYMAP_SIZE);
            break;

        case id_dynamic_keymap_get_encoder: {
            const uint16_t code = data[2] == 0 ? dk_encoder_get(data[1], data[3] != 0) : KC_NO;
            data[4]             = (uint8_t)(code >> 8);
            data[5]             = (uint8_t)code;
            break;
        }

        case id_dynamic_keymap_set_encoder:
            if (data[2] == 0) {
                dk_encoder_set(data[1], data[3] != 0, (uint16_t)data[4] << 8 | data[5]);
            }
            break;

        default:
            data[0] = id_unhandled;
            break;
    }
    return true;
}
