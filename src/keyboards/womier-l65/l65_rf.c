#include "kbdef.h"
#include "l65_rf.h"
#include "l65_power.h"
#include "interrupts.h"
#include "delay.h"
#include "usb.h"
#include "usbhw.h"
#include "keyboard.h"
#include "settings.h"
#include "sleep.h"
#include <string.h>

/*
 * Messages to the module:    01 <command> <payload> <sum>     sum = 0x55 - all bytes before it
 * Messages from the module:  <type> <command> ... <sum>       same sum
 *
 * P0.2 is held low while this chip sends. P4.7 is high while the module can listen.
 */
#define SUM_SEED 0x55
#define HEADER   0x01

#define CMD_LINK     0x01 /* pairing?, slot (0 = 2.4G, 1-3 = Bluetooth) */
#define CMD_KEYS     0x02 /* modifiers, five keys, 0, bitmap of any further keys */
#define CMD_EXTRA    0x03 /* consumer usage, system keys, mouse */
#define CMD_STATUS   0x06
#define CMD_NAME     0x09
#define CMD_POWER    0x0B /* 1 = off, 0 = stay reachable */
#define CMD_SLEEP    0x0C
#define CMD_WIRED    0x0E
#define CMD_ANNOUNCE 0xF0 /* the answer to TYPE_ANNOUNCE */

#define TYPE_REPLY    0x02
#define TYPE_ANNOUNCE 0x03
#define TYPE_SETTINGS 0x08 /* from the settings app through the receiver: not supported yet */

#define LEN_SHORT 6
#define LEN_KEYS  30
#define LEN_EXTRA 13
#define LEN_NAME  32

#define LEN_REPLY        6
#define LEN_STATUS_REPLY 10
#define LEN_SETTINGS     22

/* Fourth and fifth byte of a status reply: slot and state */
#define STATE_PAIRING   1
#define STATE_CONNECTED 3

/* Milliseconds */
#define SWITCH_SAMPLE  10
#define PROBE_PERIOD   100
#define PAIR_HOLD      3000
#define READY_PATIENCE 50 /* then link commands and status requests go out to a module that is not ready */
#define RX_PATIENCE    10 /* the rest of a message has to follow within this time */
#define WAKE_HOLD      10
#define NAME_PAUSE     50
#define GAP_24G        1
#define GAP_BT         4

#define SWITCH_SAMPLES 10
#define PROBE_MISSES   3

/* Seconds without a connection before the keyboard sleeps */
#define IDLE_PAIRING      60
#define IDLE_DISCONNECTED 20

/* Raw battery readings, as the module sends them */
#define BATTERY_EMPTY   715
#define BATTERY_LOW     758
#define BATTERY_FULL    935
#define BATTERY_SAMPLES 200

#define P0_REQUEST 0x04 /* P0.2 */

/* ------------------------------------------------------------- serial port */

__xdata uint8_t          l65_tx[LEN_NAME];
static volatile uint8_t  tx_len;
static volatile uint8_t  tx_pos;
static volatile __bit    tx_busy;

#define RX_SIZE 64 /* a power of two */
#define RX_MASK (RX_SIZE - 1)
static __xdata uint8_t  rx_buf[RX_SIZE];
static volatile uint8_t rx_head; /* interrupt only */
static uint8_t          rx_tail; /* main loop only */

/* Calls nothing: it may interrupt the timer interrupt, see uart_setup(). */
void rf_euart0_interrupt_handler(void) __interrupt(_INT_EUART0)
{
    if (RI) {
        const uint8_t next = (uint8_t)((rx_head + 1) & RX_MASK);

        RI              = 0;
        rx_buf[rx_head] = SBUF;
        if (next != rx_tail) {
            rx_head = next;
        }
    }
    if (TI) {
        TI = 0;
        if (tx_pos < tx_len) {
            SBUF = l65_tx[tx_pos];
            tx_pos++;
        } else {
            P0CR &= (uint8_t)~P0_REQUEST;
            P0_2    = 1;
            tx_busy = 0;
        }
    }
}

static void tx_release(void)
{
    P0CR &= (uint8_t)~P0_REQUEST;
    P0_2    = 1;
    tx_busy = 0;
}

static void uart_setup(void)
{
    SCON  = 0x50;
    SBRTH = 0xff; /* 24 MHz / 92 = about 260870 baud */
    SBRTL = 0xfb;
    SFINE = 0x0c;
    PCON |= _SSTAT;

    /* The key scan in the timer interrupt lasts longer than a byte, so this one has to come first. */
    IPH1 |= _ES0;
    IPL1 |= _ES0;

    TI      = 0;
    RI      = 0;
    rx_tail = rx_head;
    tx_release();
}

/* Adds the sum and sends l65_tx. Not static: the tests stop here. */
void l65_rf_transmit(uint8_t len)
{
    uint8_t sum = SUM_SEED;
    uint8_t i;

    len--;
    for (i = 0; i < len; i++) {
        sum -= l65_tx[i];
    }
    l65_tx[len] = sum;

    tx_len  = len + 1;
    tx_pos  = 1;
    tx_busy = 1;

    P0_2 = 0;
    P0CR |= P0_REQUEST;
    P0_2 = 0;
    SBUF = l65_tx[0];
}

static void frame_begin(uint8_t command)
{
    memset(l65_tx, 0, sizeof(l65_tx));
    l65_tx[0] = HEADER;
    l65_tx[1] = command;
}

static void send_short(uint8_t command, uint8_t a, uint8_t b)
{
    frame_begin(command);
    l65_tx[2] = a;
    l65_tx[3] = b;
    l65_rf_transmit(LEN_SHORT);
}

/* The longest message takes 1.3 ms; this waits for 5 ms or more. */
static void tx_wait(void)
{
    uint16_t i;

    for (i = 0; tx_busy && i < 10000; i++) {
    }
    if (tx_busy) {
        tx_release();
    }
}

/* For the moments when the main loop does not run. */
static void send_now(uint8_t command, uint8_t a, uint8_t b)
{
    uint8_t i;

    tx_wait();
    for (i = 0; !P4_7 && i < 10; i++) {
        delay_ms(1);
    }
    send_short(command, a, b);
    tx_wait();
}

/* ------------------------------------------------------------------- state */

static __xdata rf_link_t link;
static __xdata uint8_t   bt_slot;
static __xdata uint8_t   link_state; /* of the last status reply; 0 = none yet */
static __bit             was_connected;

static __bit           link_due;
static __xdata uint8_t link_pairing;
static __bit           announce_due;
static __bit           probe_due;
static __bit           probe_answered;
static __xdata uint8_t probe_misses;
static __bit           settings_read;

static __xdata uint8_t  last_tick;
static __xdata uint8_t  half_ms;
static __xdata uint8_t  switch_ms;
static __xdata uint8_t  switch_count;
static __xdata uint8_t  switch_seen;
static __xdata uint8_t  probe_ms;
static __xdata uint8_t  not_ready_ms;
static __xdata uint8_t  rx_stuck_ms;
static __xdata uint8_t  gap_ms;
static __xdata uint8_t  pair_key;

/* Not static: the tests shorten the waits. */
__xdata uint16_t l65_rf_pair_ms;
__xdata uint8_t  l65_rf_idle_s;
__xdata uint16_t l65_rf_second_ms;
__xdata uint8_t  l65_rf_low_battery;

rf_link_t rf_link(void)
{
    return link;
}

bool rf_is_wireless(void)
{
    return link != RF_LINK_WIRED;
}

void rf_note_activity(void)
{
    l65_rf_idle_s    = 0;
    l65_rf_second_ms = 0;
}

static uint8_t link_slot(void)
{
    return (link == RF_LINK_BT) ? bt_slot : 0;
}

static bool link_connected(void)
{
    return link_state == STATE_CONNECTED;
}

/* ----------------------------------------------------------------- reports */

/* A queue entry starts with the command and is sent as it is after the header. */
#define QUEUE_SLOTS 6
#define KEYS_SIZE   24
#define EXTRA_SIZE  4
#define HELD_KEYS   5
#define BITMAP_SIZE 16

static __xdata uint8_t queue[QUEUE_SLOTS][KEYS_SIZE];
static __xdata uint8_t queue_tail;
static __xdata uint8_t queue_count;

/* What the keyboard sends right now. Keys stay where they are until they are released. */
static __xdata uint8_t keys_now[KEYS_SIZE];
#define NOW_MODS keys_now[1]
#define NOW_HELD (keys_now + 2)
#define NOW_BITS (keys_now + 8)
static __xdata uint8_t extra_now[EXTRA_SIZE];
static __xdata uint8_t wanted[BITMAP_SIZE];

/* The original repeats "no keys" three times, with a key that means nothing in between. */
#define RELEASE_REPEATS 6
static __xdata uint8_t release_repeats;

static void reports_reset(void)
{
    queue_count = 0;
    memset(keys_now, 0, sizeof(keys_now));
    memset(extra_now, 0, sizeof(extra_now));
    keys_now[0]     = CMD_KEYS;
    extra_now[0]    = CMD_EXTRA;
    release_repeats = 0;
}

static void queue_add(uint8_t command)
{
    const uint8_t    slot = (uint8_t)((queue_tail + queue_count) % QUEUE_SLOTS);
    __xdata uint8_t *to   = queue[slot];

    if (command == CMD_KEYS) {
        memcpy(to, keys_now, KEYS_SIZE);
    } else {
        memset(to, 0, KEYS_SIZE);
        memcpy(to, extra_now, EXTRA_SIZE);
    }
    queue_count++;
}

/* A full queue means the module is not listening. Only the latest state matters then. */
static void queue_report(uint8_t command)
{
    if (queue_count == QUEUE_SLOTS) {
        queue_count = 0;
        queue_add(command == CMD_KEYS ? CMD_EXTRA : CMD_KEYS);
    }
    queue_add(command);
}

static uint8_t bit_of(uint8_t key)
{
    return (uint8_t)(1 << (key & 7));
}

/* Turns `wanted`, the keys held now, into five keys and a bitmap for the rest. */
static void queue_keys(uint8_t mods)
{
    uint8_t held = 0;
    uint8_t i;
    uint8_t key;

    for (i = 0; i < HELD_KEYS; i++) {
        key         = NOW_HELD[i];
        NOW_HELD[i] = 0;
        if (key != 0 && (wanted[key >> 3] & bit_of(key))) {
            wanted[key >> 3] &= (uint8_t)~bit_of(key);
            NOW_HELD[held++] = key;
        }
    }
    for (i = 0; i < BITMAP_SIZE; i++) {
        NOW_BITS[i] &= wanted[i];
        wanted[i] &= (uint8_t)~NOW_BITS[i];
    }
    for (key = 1; key < BITMAP_SIZE * 8; key++) {
        if (wanted[key >> 3] & bit_of(key)) {
            if (held < HELD_KEYS) {
                NOW_HELD[held++] = key;
            } else {
                NOW_BITS[key >> 3] |= bit_of(key);
            }
        }
    }
    NOW_MODS = mods;

    release_repeats = (held == 0 && mods == 0) ? RELEASE_REPEATS : 0;
    queue_report(CMD_KEYS);
}

void rf_send_report(__xdata report_keyboard_t *report)
{
    uint8_t i;
    uint8_t key;

    memset(wanted, 0, sizeof(wanted));
    for (i = 0; i < KEYBOARD_REPORT_KEYS; i++) {
        key = report->keys[i];
        if (key != 0 && key < BITMAP_SIZE * 8) {
            wanted[key >> 3] |= bit_of(key);
        }
    }
    queue_keys(report->mods);
}

void rf_send_nkro(__xdata report_nkro_t *report)
{
    memcpy(wanted, report->bits, sizeof(wanted));
    queue_keys(report->mods);
}

void rf_send_extra(__xdata report_extra_t *report)
{
    if (report->report_id == REPORT_ID_CONSUMER) {
        extra_now[1] = (uint8_t)(report->usage & 0xff);
        extra_now[2] = (uint8_t)(report->usage >> 8);
    } else if (report->report_id == REPORT_ID_SYSTEM) {
        extra_now[3] = (uint8_t)(report->usage & 0xff);
    } else {
        return;
    }
    rf_note_activity();
    sleep_note_activity(); /* the knob is no key, so nobody else counts it */
    queue_report(CMD_EXTRA);
}

/* ----------------------------------------------------------------- sending */

/* Paired devices know the keyboard by these names. */
static const __code char module_names[2][16] = {"Womier-L65 5.0 ", "Womier-L65 3.0 "};

static void send_names(void)
{
    uint8_t which;
    uint8_t i;

    for (which = 0; which < 2; which++) {
        frame_begin(CMD_NAME);
        l65_tx[2] = which;
        l65_tx[3] = 15;
        for (i = 0; i < 15; i++) {
            l65_tx[4 + i] = module_names[which][i];
        }
        l65_rf_transmit(LEN_NAME);
        tx_wait();
        delay_ms(NAME_PAUSE);
    }
}

static void send_queued(void)
{
    const __xdata uint8_t *from = queue[queue_tail];
    const uint8_t          len  = (from[0] == CMD_KEYS) ? LEN_KEYS : LEN_EXTRA;

    frame_begin(0);
    memcpy(l65_tx + 1, from, (from[0] == CMD_KEYS) ? KEYS_SIZE : EXTRA_SIZE);
    queue_tail = (uint8_t)((queue_tail + 1) % QUEUE_SLOTS);
    queue_count--;
    l65_rf_transmit(len);
}

static void send_release_repeat(void)
{
    frame_begin(CMD_KEYS);
    if ((release_repeats & 1) == 0) {
        l65_tx[3] = 1; /* ErrorRollOver: hosts ignore it */
    }
    release_repeats--;
    l65_rf_transmit(LEN_KEYS);
}

/* At most one message per pass. */
static void send_task(void)
{
    const bool ready = P4_7;

    if (tx_busy || gap_ms != 0) {
        return;
    }
    if (announce_due) {
        announce_due = 0;
        send_short(CMD_ANNOUNCE, 0, 0);
    } else if (!ready && not_ready_ms < READY_PATIENCE) {
        return;
    } else if (link_due) {
        link_due = 0;
        send_short(CMD_LINK, link_pairing, link_slot());
    } else if (probe_due) {
        probe_due = 0;
        send_short(CMD_STATUS, 0, 0);
    } else if (!ready) {
        return;
    } else if (queue_count != 0) {
        send_queued();
    } else if (release_repeats != 0) {
        send_release_repeat();
    } else {
        return;
    }
    gap_ms = (link == RF_LINK_BT) ? GAP_BT : GAP_24G;
}

static void ask_for_link(uint8_t pairing)
{
    /* A pairing request that still waits must not be replaced. */
    if (!link_due || pairing) {
        link_pairing = pairing;
    }
    link_due = 1;
}

/* --------------------------------------------------------------- receiving */

static uint8_t rx_at(uint8_t i)
{
    return rx_buf[(rx_tail + i) & RX_MASK];
}

static uint8_t rx_length(void)
{
    switch (rx_at(0)) {
        case TYPE_REPLY:
            return (rx_at(1) == CMD_STATUS) ? LEN_STATUS_REPLY : LEN_REPLY;
        case TYPE_ANNOUNCE:
            return LEN_REPLY;
        case TYPE_SETTINGS:
            return LEN_SETTINGS;
        default:
            return 0;
    }
}

static bool rx_sum_ok(uint8_t len)
{
    uint8_t sum = SUM_SEED;
    uint8_t i;

    len--;
    for (i = 0; i < len; i++) {
        sum -= rx_at(i);
    }
    return sum == rx_at(len);
}

static void battery_update(uint16_t raw)
{
    uint8_t level = 7;

    if (raw <= BATTERY_EMPTY) {
        level = 0;
    } else if (raw < BATTERY_FULL) {
        level = (uint8_t)((raw - BATTERY_EMPTY) * 7 / (BATTERY_FULL - BATTERY_EMPTY));
    }
    keyboard_state.battery_level = level;

    if (raw >= BATTERY_LOW || l65_usb_power()) {
        l65_rf_low_battery       = 0;
        keyboard_state.low_power = 0;
    } else if (++l65_rf_low_battery >= BATTERY_SAMPLES) {
        /* Like the original: an empty battery switches the keyboard off. */
        l65_rf_low_battery       = 0;
        keyboard_state.low_power = 1;
        sleep_request();
    }
}

static void status_received(void)
{
    const uint8_t slot  = rx_at(4);
    uint8_t       state = rx_at(5);

    if (slot != link_slot()) {
        state = 0;
    }
    if (state == 0) {
        ask_for_link(0);
    }
    if (state != link_state) {
        link_state = state;
        rf_note_activity();
    }
    if (link_connected()) {
        was_connected = 1;
        keyboard_set_led_state(rx_at(3));
    } else {
        keyboard_set_led_state(0);
    }
    battery_update((uint16_t)((uint16_t)rx_at(7) << 8) | rx_at(6));
}

static void rx_task(void)
{
    const uint8_t have = (uint8_t)((rx_head - rx_tail) & RX_MASK);
    uint8_t       len;
    uint8_t       done = 1; /* bytes to drop: one, unless a whole message is there */

    if (have < 2) {
        rx_stuck_ms = 0;
        return;
    }
    len = rx_length();
    if (len > have) {
        if (rx_stuck_ms < RX_PATIENCE) {
            return;
        }
    } else if (len != 0 && rx_sum_ok(len)) {
        done           = len;
        probe_answered = 1;
        if (rx_at(0) == TYPE_ANNOUNCE) {
            announce_due = 1;
        } else if (len == LEN_STATUS_REPLY && rx_at(2) == 0) {
            status_received();
        }
    }
    rx_tail     = (uint8_t)((rx_tail + done) & RX_MASK);
    rx_stuck_ms = 0;
}

/* ------------------------------------------------------------- mode switch */

static rf_link_t switch_read(void)
{
    if (!P0_6) {
        return RF_LINK_24G;
    }
    return P0_5 ? RF_LINK_WIRED : RF_LINK_BT;
}

static void link_state_reset(void)
{
    link_state         = 0;
    was_connected      = 0;
    link_due           = 0;
    announce_due       = 0;
    probe_due          = 0;
    probe_answered     = 0;
    probe_misses       = 0;
    probe_ms           = 0;
    pair_key           = 0;
    l65_rf_low_battery = 0;
    reports_reset();
    rf_note_activity();
}

static void enter_wireless(rf_link_t next)
{
    if (link == RF_LINK_WIRED) {
        delay_ms(20);
    }
    link = next;
    link_state_reset();
    keyboard_set_led_state(0);

    IEN1 |= _ES0;
    usb_hw_deinit();
    delay_ms(20);
    ask_for_link(0);
}

static void module_wired(void)
{
    send_now(CMD_WIRED, 0, 0);
    delay_ms(10);
    send_now(CMD_POWER, 0, 0);
    delay_ms(10);
    IEN1 &= (uint8_t)~_ES0;
}

static void enter_wired(void)
{
    delay_ms(20);
    module_wired();

    link = RF_LINK_WIRED;
    link_state_reset();
    keyboard_set_led_state(0);
    usb_init();
    delay_ms(200);
}

static void switch_task(void)
{
    const rf_link_t now = switch_read();

    if ((uint8_t)now != switch_seen) {
        switch_seen  = (uint8_t)now;
        switch_count = 0;
    }
    if (switch_count < SWITCH_SAMPLES) {
        switch_count++;
        return;
    }
    if (now == link) {
        return;
    }
    if (now == RF_LINK_WIRED) {
        enter_wired();
    } else {
        enter_wireless(now);
    }
    last_tick = l65_ticks;
}

/* --------------------------------------------------------------- link keys */

void rf_link_key(uint8_t key, bool pressed)
{
    if (link != ((key == RF_KEY_24G) ? RF_LINK_24G : RF_LINK_BT)) {
        return;
    }
    if (pressed) {
        if (key != RF_KEY_24G && key != bt_slot) {
            reports_reset();
            bt_slot               = key;
            link_state            = 0;
            user_settings.rf_link = key;
            settings_mark_dirty();
        }
        pair_key       = key;
        l65_rf_pair_ms = 0;
    } else if (pair_key == key) {
        pair_key = 0;
        if (key != RF_KEY_24G) {
            ask_for_link(0);
        }
    }
}

static void pair_task(uint8_t ms)
{
    if (pair_key == 0) {
        return;
    }
    l65_rf_pair_ms += ms;
    if (l65_rf_pair_ms >= PAIR_HOLD) {
        pair_key      = 0;
        was_connected = 0;
        link_state    = 0;
        ask_for_link(1);
        rf_note_activity();
    }
}

/* ------------------------------------------------------------------- tasks */

static void probe_task(uint8_t ms)
{
    probe_ms += ms;
    if (probe_ms < PROBE_PERIOD) {
        return;
    }
    probe_ms = 0;

    if (probe_answered) {
        probe_misses = 0;
    } else if (++probe_misses >= PROBE_MISSES) {
        probe_misses = 0;
        link_state   = 0;
        tx_release();
    }
    probe_answered = 0;
    probe_due      = 1;
}

/* While connected, the general ten-minute timer in sleep.c decides. */
static void idle_task(uint8_t ms)
{
    l65_rf_second_ms += ms;
    if (l65_rf_second_ms < 1000) {
        return;
    }
    l65_rf_second_ms -= 1000;

    if (link_connected()) {
        l65_rf_idle_s = 0;
    } else if (++l65_rf_idle_s >= (link_state == STATE_PAIRING ? IDLE_PAIRING : IDLE_DISCONNECTED)) {
        l65_rf_idle_s = 0;
        sleep_request();
    }
}

static uint8_t count_down(uint8_t value, uint8_t ms)
{
    return (value > ms) ? (uint8_t)(value - ms) : 0;
}

static uint8_t count_up(uint8_t value, uint8_t ms)
{
    return (value > 100) ? value : (uint8_t)(value + ms);
}

/* Milliseconds since the last call, from the timer interrupt's half milliseconds. At most 100. */
static uint8_t elapsed(void)
{
    const uint8_t now = l65_ticks;
    uint8_t       ms  = (uint8_t)(now - last_tick);

    last_tick = now;
    if (ms > 199) {
        ms = 199;
    }
    ms += half_ms;
    half_ms = ms & 1;
    return ms >> 1;
}

void rf_task(void)
{
    const uint8_t ms = elapsed();

    /* The settings are loaded after rf_init(). */
    if (!settings_read) {
        settings_read = 1;
        if (user_settings.rf_link >= RF_KEY_BT1 && user_settings.rf_link <= RF_KEY_BT3) {
            bt_slot = user_settings.rf_link;
        }
    }

    switch_ms += ms;
    if (switch_ms >= SWITCH_SAMPLE) {
        switch_ms = 0;
        switch_task();
    }

    keyboard_state.rf_link   = (uint8_t)link;
    keyboard_state.connected = link_connected() ? 1 : 0;

    if (!rf_is_wireless()) {
        return;
    }

    if (ms != 0) {
        gap_ms       = count_down(gap_ms, ms);
        rx_stuck_ms  = count_up(rx_stuck_ms, ms);
        not_ready_ms = P4_7 ? 0 : count_up(not_ready_ms, ms);
        pair_task(ms);
        probe_task(ms);
        idle_task(ms);
    }
    rx_task();
    send_task();
}

void rf_init(void)
{
    rf_link_t start = switch_read();
    uint8_t   same  = 0;
    uint8_t   tries;

    /* Ten equal readings, but never longer than 100 ms. */
    for (tries = 0; same < SWITCH_SAMPLES && tries < 100; tries++) {
        const rf_link_t now = switch_read();

        if (now == start) {
            same++;
        } else {
            start = now;
            same  = 0;
        }
        delay_ms(1);
    }

    link          = RF_LINK_WIRED;
    bt_slot       = RF_KEY_BT1;
    settings_read = 0;
    queue_tail    = 0;
    gap_ms        = 0;
    half_ms       = 0;
    switch_ms     = 0;
    switch_count  = 0;
    switch_seen   = (uint8_t)start;
    not_ready_ms  = 0;
    rx_stuck_ms   = 0;
    rx_head       = 0;

    IEN1 &= (uint8_t)~_ES0;
    uart_setup();
    link_state_reset();

    IEN1 |= _ES0;
    send_names();
    if (start == RF_LINK_WIRED) {
        module_wired();
    } else {
        enter_wireless(start);
    }
    last_tick = l65_ticks;
}

/* ------------------------------------------------------------------- sleep */

void rf_sleep_prepare(void)
{
    if (!rf_is_wireless()) {
        return;
    }
    if (was_connected) {
        send_now(CMD_SLEEP, 8, 7);
        delay_ms(20);
        send_now(CMD_POWER, 0, 0);
    } else {
        send_now(CMD_POWER, 1, 0);
    }
    delay_ms(20);

    IEN1 &= (uint8_t)~_ES0;
    SCON = 0;
}

void rf_sleep_wake(void)
{
    if (!rf_is_wireless()) {
        return;
    }
    usb_hw_deinit(); /* leaving power-down switched it on */

    uart_setup();
    link_state_reset();
    switch_count = 0;
    IEN1 |= _ES0;

    /* P0.2 low wakes the module. The first message keeps it low and lets go of it at its end. */
    P0_2 = 0;
    P0CR |= P0_REQUEST;
    P0_2      = 0;
    gap_ms    = WAKE_HOLD;
    probe_due = 1;
    last_tick = l65_ticks;
}
