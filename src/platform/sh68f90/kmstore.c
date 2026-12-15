#include "kmstore.h"
#include "sh68f90.h"

#define KM_ADDR    FLASH_KM_ADDR
#define KM_END     (KM_ADDR + 2u * KM_SLOT_SIZE)
#define KM_MAGIC0  0x4Cu
#define KM_MAGIC1  0x36u
#define KM_VERSION 1u
#define KM_SECTOR  512u

_Static_assert((KM_ADDR & (KM_SECTOR - 1)) == 0, "the key map store must start on a flash sector");
_Static_assert(KM_END == FLASH_CFG_ADDR, "the key map store must end where the settings sector starts");

// IB_CON2..5 must receive this key, in order, to arm an SSP operation (as nvm.c).
#define SSP_KEY_2   0x05u
#define SSP_KEY_3   0x0Au
#define SSP_KEY_4   0x09u
#define SSP_KEY_5   0x06u
#define SSP_PROGRAM 0x6Eu
#define SSP_ERASE   0xE6u

static int8_t  current = -1; // the slot in use, -1 when neither is valid
static uint8_t current_seq;

static uint8_t flash_read(uint16_t addr)
{
    return *(__code uint8_t *)addr;
}

static uint16_t slot_addr(uint8_t slot)
{
    return KM_ADDR + (slot ? KM_SLOT_SIZE : 0u);
}

/* Not static: the tests stop here to cut the power part way through a save. */
void km_ssp(uint16_t addr, uint8_t op, uint8_t data)
{
    if (addr < KM_ADDR || addr >= KM_END) {
        return;
    }
    // a sector erase auto-IDLEs the CPU for ~5 ms with interrupts off.
    __critical
    {
        XPAGE     = (uint8_t)(addr >> 8);
        IB_OFFSET = (uint8_t)(addr & 0xFFu);
        IB_DATA   = data;
        IB_CON1   = op;
        IB_CON2   = SSP_KEY_2;
        IB_CON3   = SSP_KEY_3;
        IB_CON4   = SSP_KEY_4;
        IB_CON5   = SSP_KEY_5;
        // clang-format off
        __asm
            nop
            nop
            nop
            nop
            nop
        __endasm;
        // clang-format on
        XPAGE = 0;
    }
}

static uint16_t crc_byte(uint16_t crc, uint8_t b)
{
    crc ^= (uint16_t)b << 8;
    for (uint8_t i = 0; i < 8; i++) {
        crc = (crc & 0x8000u) ? (uint16_t)((crc << 1) ^ 0x1021u) : (uint16_t)(crc << 1);
    }
    return crc;
}

/* CRC over header bytes 2-5 and the payload, read from flash at base. */
static uint16_t slot_crc(uint16_t base, uint16_t len)
{
    uint16_t crc = 0xFFFFu;
    for (uint16_t i = 2; i < KM_HEADER_SIZE - 2u; i++) {
        crc = crc_byte(crc, flash_read(base + i));
    }
    for (uint16_t i = 0; i < len; i++) {
        crc = crc_byte(crc, flash_read(base + KM_HEADER_SIZE + i));
    }
    return crc;
}

static bool slot_valid(uint8_t slot, uint16_t len)
{
    const uint16_t base = slot_addr(slot);

    if (flash_read(base) != KM_MAGIC0 || flash_read(base + 1) != KM_MAGIC1 || flash_read(base + 2) != KM_VERSION) {
        return false;
    }
    if ((flash_read(base + 4) | (uint16_t)flash_read(base + 5) << 8) != len) {
        return false;
    }
    return slot_crc(base, len) == (flash_read(base + 6) | (uint16_t)flash_read(base + 7) << 8);
}

bool km_load(__xdata uint8_t *dst, uint16_t len)
{
    const bool a = slot_valid(0, len);
    const bool b = slot_valid(1, len);

    if (!a && !b) {
        current = -1;
        return false;
    }

    if (a && b) {
        const uint8_t seq0 = flash_read(slot_addr(0) + 3);
        const uint8_t seq1 = flash_read(slot_addr(1) + 3);
        current            = ((int8_t)(uint8_t)(seq1 - seq0) > 0) ? 1 : 0;
    } else {
        current = b ? 1 : 0;
    }

    const uint16_t base = slot_addr((uint8_t)current) + KM_HEADER_SIZE;
    current_seq         = flash_read(slot_addr((uint8_t)current) + 3);
    for (uint16_t i = 0; i < len; i++) {
        dst[i] = flash_read(base + i);
    }
    return true;
}

static bool current_holds(const __xdata uint8_t *src, uint16_t len)
{
    if (current < 0) {
        return false;
    }
    const uint16_t base = slot_addr((uint8_t)current) + KM_HEADER_SIZE;
    for (uint16_t i = 0; i < len; i++) {
        if (flash_read(base + i) != src[i]) {
            return false;
        }
    }
    return true;
}

void km_save(const __xdata uint8_t *src, uint16_t len)
{
    if (len > KM_PAYLOAD_MAX || current_holds(src, len)) {
        return;
    }

    const uint8_t  slot = (current == 0) ? 1 : 0;
    const uint16_t base = slot_addr(slot);
    const uint8_t  seq  = (uint8_t)(current_seq + 1u);

    // header bytes 2-5 first, so the CRC can be worked out as the payload goes in
    uint8_t head[4];
    head[0] = KM_VERSION;
    head[1] = seq;
    head[2] = (uint8_t)len;
    head[3] = (uint8_t)(len >> 8);
    uint16_t crc     = 0xFFFFu;

    for (uint16_t s = 0; s < KM_SLOT_SIZE; s += KM_SECTOR) {
        km_ssp(base + s, SSP_ERASE, 0);
    }
    for (uint8_t i = 0; i < 4; i++) {
        km_ssp(base + 2 + i, SSP_PROGRAM, head[i]);
        crc = crc_byte(crc, head[i]);
    }
    for (uint16_t i = 0; i < len; i++) {
        km_ssp(base + KM_HEADER_SIZE + i, SSP_PROGRAM, src[i]);
        crc = crc_byte(crc, src[i]);
    }
    km_ssp(base + 6, SSP_PROGRAM, (uint8_t)crc);
    km_ssp(base + 7, SSP_PROGRAM, (uint8_t)(crc >> 8));

    // the magic last: until both bytes are in, this slot does not count
    km_ssp(base + 1, SSP_PROGRAM, KM_MAGIC1);
    km_ssp(base + 0, SSP_PROGRAM, KM_MAGIC0);

    current     = (int8_t)slot;
    current_seq = seq;
}
