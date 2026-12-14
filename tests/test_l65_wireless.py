#!/usr/bin/env python3
"""Womier L65: the mode switch, 2.4G and Bluetooth messages, sleep and wake-up."""

import unittest

from sim import Sim
from devices import P0, P4, P5, P6, P7, PORT_DIR, PORT_PULLUP, WomierL65WirelessSim

IEN1, IPH1, IPL1 = 0xa9, 0xb5, 0xb9
EUSB, ES0 = 0x01, 0x40

LINK, KEYS, EXTRA, STATUS, NAME, POWER, SLEEP, WIRED, ANNOUNCE = (
    0x01, 0x02, 0x03, 0x06, 0x09, 0x0b, 0x0c, 0x0e, 0xf0)

A, S, D, F, G, H = (1, 3), (2, 3), (3, 3), (4, 3), (5, 3), (6, 3)
SHIFT, FN = (0, 4), (9, 5)
Q, W, E, R = (1, 2), (2, 2), (3, 2), (4, 2)


def link(slot, pairing=0):
    return [LINK, pairing, slot, 0]


def keys(*held, mods=0, more=()):
    bitmap = [0] * 16
    for key in more:
        bitmap[key >> 3] |= 1 << (key & 7)
    return [KEYS, mods] + (list(held) + [0] * 5)[:5] + [0] + bitmap + [0] * 4


def setUpModule():
    reason = Sim().available()
    if reason:
        raise unittest.SkipTest(reason)


class WirelessTest(unittest.TestCase):
    MODE = "2.4G"

    def setUp(self):
        self.kb = WomierL65WirelessSim(self.MODE)
        self.addCleanup(self.kb.close)
        self.kb.boot()

    def connect(self, slot=0, **status):
        self.kb.loops(3)
        self.kb.module_status(slot, **status)
        self.kb.wait_ms(10)
        self.kb.messages()

    def tap(self, key):
        self.kb.matrix.press(*key)
        self.kb.scan()
        self.kb.matrix.release(*key)
        self.kb.scan()


class TestStart(unittest.TestCase):
    def start(self, mode):
        kb = WomierL65WirelessSim(mode)
        self.addCleanup(kb.close)
        kb.boot()
        kb.loops(4)
        messages = kb.messages()
        self.assertEqual([bytes(m[3:18]) for m in messages[:2]], [b"Womier-L65 5.0 ", b"Womier-L65 3.0 "])
        self.assertEqual([m[:3] for m in messages[:2]], [[NAME, 0, 15], [NAME, 1, 15]])
        return kb, messages[2:]

    def test_cable(self):
        kb, messages = self.start("cable")
        self.assertEqual(messages, [[WIRED, 0, 0, 0], [POWER, 0, 0, 0]])
        self.assertEqual(kb.get_sfr(IEN1) & (EUSB | ES0), EUSB)
        kb.wait_ms(150)
        self.assertEqual(kb.messages(), [], "the module is left alone")

    def test_24g(self):
        kb, messages = self.start("2.4G")
        self.assertEqual(messages, [link(0)])
        self.assertEqual(kb.get_sfr(IEN1) & (EUSB | ES0), ES0)
        self.assertEqual(kb.get_sfr(PORT_DIR[P0]) & 4, 0, "P0.2 is let go after a message")
        self.assertEqual(kb.get_sfr(IPH1) & kb.get_sfr(IPL1) & ES0, ES0, "bytes come before the key scan")

    def test_bluetooth(self):
        _, messages = self.start("bluetooth")
        self.assertEqual(messages, [link(1)])


class TestTyping(WirelessTest):
    def test_one_key(self):
        self.connect()
        self.kb.matrix.press(*A)
        self.kb.scan()
        self.kb.wait_ms(10)
        self.assertEqual(self.kb.messages(KEYS), [keys(4)])
        self.assertEqual(self.kb.ep1_reports(), [], "nothing over USB")
        self.kb.matrix.release(*A)
        self.kb.scan()
        self.kb.wait_ms(20)
        self.assertEqual(self.kb.messages(KEYS), [keys()] + [keys(1), keys()] * 3)

    def test_six_keys_and_shift(self):
        self.connect()
        held = []
        for position, key in ((A, 4), (S, 22), (D, 7), (F, 9), (G, 10)):
            self.kb.matrix.press(*position)
            self.kb.scan()
            held.append(key)
        self.kb.wait_ms(10)
        self.assertEqual(self.kb.messages(KEYS)[-1], keys(*held))

        self.kb.matrix.press(*H)
        self.kb.scan()
        self.kb.wait_ms(10)
        self.assertEqual(self.kb.messages(KEYS), [keys(*held, more=[11])])

        self.kb.matrix.release(*S)               # the sixth key stays where it is
        self.kb.scan()
        self.kb.wait_ms(10)
        self.assertEqual(self.kb.messages(KEYS), [keys(4, 7, 9, 10, more=[11])])

        self.kb.matrix.press(*SHIFT)
        self.kb.scan()
        self.kb.wait_ms(10)
        self.assertEqual(self.kb.messages(KEYS), [keys(4, 7, 9, 10, more=[11], mods=2)])

    def test_knob(self):
        self.kb.turn_knob((1, 1))
        self.connect()
        self.kb.turn_knob((1, 0), (0, 0))
        self.kb.wait_ms(20)
        self.assertEqual(self.kb.messages(EXTRA), [[EXTRA, 0xe9] + [0] * 9, [EXTRA] + [0] * 10])

    def test_busy_module(self):
        """Keys wait until the module can listen. If they pile up, the latest state counts."""
        self.connect()
        self.kb.set_latch_bit(P4, 7, 0)
        for _ in range(4):
            self.tap(A)
        self.kb.matrix.press(*S)
        self.kb.scan()
        self.kb.wait_ms(20)
        self.assertEqual(self.kb.messages(KEYS), [])
        self.kb.set_latch_bit(P4, 7, 1)
        self.kb.wait_ms(30)
        self.assertEqual(self.kb.messages(KEYS)[-1], keys(22))


class TestModule(WirelessTest):
    def test_status_request(self):
        self.kb.wait_ms(250)
        self.assertEqual(self.kb.messages(STATUS), [[STATUS, 0, 0, 0]] * 2)

    def test_lock_lights(self):
        self.connect(leds=2)
        self.assertEqual(self.kb.get_xram(self.kb._a("keyboard_state"), 1), [2])
        self.kb.module_status(state=2, leds=2)
        self.assertEqual(self.kb.get_xram(self.kb._a("keyboard_state"), 1), [0], "only while connected")

    def test_link_is_asked_for_again(self):
        self.connect()
        self.kb.module_status(state=2)
        self.assertEqual(self.kb.messages(LINK), [], "it is reconnecting by itself")
        self.kb.module_status(state=0)
        self.kb.wait_ms(10)
        self.assertEqual(self.kb.messages(LINK), [link(0)])
        self.kb.module_status(slot=1)
        self.kb.wait_ms(10)
        self.assertEqual(self.kb.messages(LINK), [link(0)], "it is on the wrong link")

    def test_announcement_is_answered(self):
        self.connect()
        self.kb.set_latch_bit(P4, 7, 0)
        self.kb.module_sends([0x03, 0, 0, 0, 0])
        self.kb.wait_ms(10)
        self.assertEqual(self.kb.messages(ANNOUNCE), [[ANNOUNCE, 0, 0, 0]])

    def test_noise(self):
        self.connect()
        self.kb.module_sends([0xff, 0x02, 0x06, 0x55], with_sum=False)
        self.kb.wait_ms(30)
        self.kb.module_status(state=0)
        self.kb.wait_ms(10)
        self.assertEqual(self.kb.messages(LINK), [link(0)])
        self.kb.module_sends([0x02, 0x06, 0, 0, 0, 0, 0, 0, 0, 0x11], with_sum=False)
        self.kb.wait_ms(30)
        self.assertEqual(self.kb.messages(LINK), [], "a wrong sum counts for nothing")

    def test_silent_module_still_gets_link_and_status(self):
        self.kb.loops(4)
        self.kb.messages()
        self.kb.set_latch_bit(P4, 7, 0)
        self.kb.wait_ms(250)
        self.assertIn([STATUS, 0, 0, 0], self.kb.messages())


class TestSwitch(WirelessTest):
    def test_round_trip(self):
        self.connect()
        self.kb.set_mode_switch("cable")
        self.kb.wait_ms(80)
        self.assertEqual(self.kb.messages(LINK, WIRED, POWER), [], "not before ten equal samples")
        self.kb.wait_ms(60)
        self.assertEqual(self.kb.messages(LINK, WIRED, POWER), [[WIRED, 0, 0, 0], [POWER, 0, 0, 0]])
        self.assertEqual(self.kb.get_sfr(IEN1) & (EUSB | ES0), EUSB)
        self.kb.mark_usb_configured()
        self.kb.matrix.press(*A)
        self.kb.scan()
        self.assertEqual(self.kb.ep1_reports(), [[0, 0, 4, 0, 0, 0, 0, 0]])
        self.assertEqual(self.kb.messages(KEYS), [])

        self.kb.set_mode_switch("bluetooth")
        self.kb.wait_ms(140)
        self.assertEqual(self.kb.messages(LINK), [link(1)])
        self.assertEqual(self.kb.get_sfr(IEN1) & (EUSB | ES0), ES0)


class TestLinkKeys(WirelessTest):
    MODE = "bluetooth"

    def test_pick_and_pair(self):
        self.connect(slot=1)
        self.kb.matrix.press(*FN)
        self.kb.scan()
        self.tap(W)
        self.kb.wait_ms(10)
        self.assertEqual(self.kb.messages(LINK), [link(2)])
        self.assertEqual(self.kb.messages(KEYS), [])

        self.kb.matrix.press(*E)
        self.kb.scan()
        self.kb.set_variable("l65_rf_pair_ms", 2900, 2)
        self.kb.wait_ms(80)
        self.assertEqual(self.kb.messages(LINK), [])
        self.kb.wait_ms(40)
        self.assertEqual(self.kb.messages(LINK), [link(3, pairing=1)])
        self.kb.matrix.release(*E)
        self.kb.scan()
        self.kb.wait_ms(10)
        self.assertEqual(self.kb.messages(LINK), [], "letting go does not end the pairing")

        self.tap(R)
        self.kb.wait_ms(10)
        self.assertEqual(self.kb.messages(LINK), [], "2.4G is not where the switch is")

    def test_24g_pairs_on_its_own_link_only(self):
        self.kb.set_mode_switch("2.4G")
        self.kb.wait_ms(140)
        self.connect()
        self.kb.matrix.press(*FN)
        self.kb.matrix.press(*R)
        self.kb.scan()
        self.kb.set_variable("l65_rf_pair_ms", 2990, 2)
        self.kb.wait_ms(30)
        self.assertEqual(self.kb.messages(LINK), [link(0, pairing=1)])
        self.tap(Q)
        self.kb.wait_ms(10)
        self.assertEqual(self.kb.messages(LINK), [])


class TestSleep(WirelessTest):
    def fall_asleep(self):
        self.kb.set_variable("l65_rf_second_ms", 950, 2)
        self.kb.brk(self.kb._a("power_enter_powerdown"))
        self.kb.brk(self.kb._a("l65_power_sample"))
        for _ in range(12):
            if self.kb.stopped_at(self.kb.run()) == self.kb._a("power_enter_powerdown"):
                self.kb.cmd("delete")
                return True
        self.kb.cmd("delete")
        return False

    def test_without_connection(self):
        self.kb.module_status(state=2)
        self.kb.messages()
        self.kb.set_variable("l65_rf_idle_s", 18)
        self.assertFalse(self.fall_asleep(), "nineteen seconds")
        self.assertTrue(self.fall_asleep(), "twenty seconds")
        self.assertEqual(self.kb.messages(POWER, SLEEP), [[POWER, 1, 0, 0]])

    def test_pairing_gets_a_minute(self):
        self.kb.module_status(state=1)
        self.kb.set_variable("l65_rf_idle_s", 30)
        self.assertFalse(self.fall_asleep())
        self.kb.set_variable("l65_rf_idle_s", 59)
        self.assertTrue(self.fall_asleep())

    def test_connected_and_wake(self):
        self.connect()
        self.kb.set_variable("l65_rf_idle_s", 59)
        self.assertFalse(self.fall_asleep(), "while connected only the long timer counts")

        self.kb.set_variable("l65_rf_low_battery", 199)
        self.kb.module_status(battery=700)
        self.assertTrue(self.fall_asleep(), "the battery is empty")
        self.assertEqual(self.kb.messages(POWER, SLEEP), [[SLEEP, 8, 7, 0], [POWER, 0, 0, 0]])

        def outputs_low(port, mask):
            self.assertEqual(self.kb.get_sfr(PORT_DIR[port]) & mask, mask)
            self.assertEqual(self.kb.get_sfr(port) & mask, 0)
        outputs_low(P0, 0xfb)                    # all but P0.2
        outputs_low(P4, 0x6d)                    # columns and the knob
        outputs_low(P5, 0x87)
        outputs_low(P6, 0xff)
        outputs_low(P7, 0x10)
        self.assertEqual(self.kb.get_sfr(P4) & 2, 2, "P4.1")
        self.assertEqual(self.kb.get_sfr(PORT_DIR[P7]) & 0x0f, 0)
        self.assertEqual(self.kb.get_sfr(PORT_PULLUP[P7]) & 0x1f, 0x0f)
        self.assertEqual(self.kb.get_sfr(PORT_DIR[P5]) & 0x18, 0)
        self.assertEqual(self.kb.get_sfr(PORT_PULLUP[P5]) & 0x18, 0x18)
        self.assertEqual(self.kb.get_sfr(PORT_PULLUP[P0]) & 0xf3, 0)
        self.assertEqual(self.kb.get_sfr(0xa8) & 2, 2, "a key can wake it")
        self.assertEqual(self.kb.get_sfr(IEN1) & ES0, 0)

        # Wake up: skip the chip's own power-down, which the simulator cannot leave by a key.
        self.kb.cmd("set mem rom 0x%x 0x22" % self.kb._a("power_enter_powerdown"))
        self.kb.run_to("user_sleep_wake")
        self.kb.run_to("kb_update_switches")
        self.assertEqual(self.kb.get_sfr(PORT_DIR[P0]) & 4, 4, "P0.2 low wakes the module")
        self.assertEqual(self.kb.get_sfr(P0) & 4, 0)
        self.assertEqual(self.kb.get_sfr(PORT_DIR[P6]), 0xff)
        self.assertEqual(self.kb.get_sfr(IEN1) & (EUSB | ES0), ES0)
        self.kb.set_mode_switch("2.4G")
        self.kb.set_latch_bit(P4, 7, 1)
        self.kb.wait_ms(30)
        self.assertEqual(self.kb.messages(), [[STATUS, 0, 0, 0]])
        self.kb.module_status()
        self.kb.matrix.press(*A)
        self.kb.scan()
        self.kb.wait_ms(10)
        self.assertEqual(self.kb.messages(KEYS), [keys(4)])


class TestCableSleep(WirelessTest):
    MODE = "cable"

    def asleep(self):
        self.kb.brk(self.kb._a("power_enter_powerdown"))
        self.kb.brk(self.kb._a("l65_power_sample"))
        for _ in range(4):
            if self.kb.stopped_at(self.kb.run()) == self.kb._a("power_enter_powerdown"):
                self.kb.cmd("delete")
                return True
        self.kb.cmd("delete")
        return False

    def test_on_battery(self):
        self.kb.loops(2)
        self.kb.messages()
        self.assertFalse(self.asleep())
        self.kb.set_variable("l65_power_gone_samples", 999, 2)
        self.assertTrue(self.asleep())
        self.assertEqual(self.kb.messages(), [], "the module is off already")
        self.assertEqual(self.kb.get_sfr(P6), 0)
        self.assertEqual(self.kb.get_sfr(P4) & 2, 2)

    def test_with_cable_power(self):
        self.kb.set_latch_bit(P4, 4, 1)
        self.kb.wait_ms(40)
        self.kb.set_variable("l65_power_gone_samples", 999, 2)
        self.assertFalse(self.asleep())


if __name__ == "__main__":
    unittest.main()
