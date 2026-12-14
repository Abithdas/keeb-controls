#!/usr/bin/env python3
"""Womier L65: the ways into the bootloader that work without a working USB link."""

import unittest

from sim import Sim
from devices import BOOTLOADER, P6, P7, PORT_DIR, PORT_PULLUP, WomierL65ProbeSim, WomierL65Sim

ACC, B = 0xe0, 0xf0
ESC = (0, 1)
FN, KEY_B = (9, 5), (5, 4)


def setUpModule():
    reason = Sim().available()
    if reason:
        raise unittest.SkipTest(reason)


class RescueKey:
    def setUp(self):
        self.kb = self.SIM()
        self.addCleanup(self.kb.close)

    def test_esc_held_reaches_bootloader(self):
        self.kb.matrix.press(*ESC)
        self.assertEqual(self.kb.start(), "bootloader")
        self.assertEqual((self.kb.get_sfr(ACC), self.kb.get_sfr(B)), (0x5a, 0xa5))

    def test_no_key_boots_normally(self):
        self.assertEqual(self.kb.start(), "main")
        self.assertEqual(self.kb.rescue_reads, 1)

    def test_esc_released_early_boots_normally(self):
        self.kb.matrix.press(*ESC)
        self.assertEqual(self.kb.start(release_after=19), "main")

    def test_other_keys_boot_normally(self):
        for key in ((0, 0), (0, 2), (0, 3), (0, 4), (0, 5), (1, 1), (15, 1)):
            self.kb.matrix.press(*key)
        self.assertEqual(self.kb.start(), "main")


class TestRescueKeyBoard(RescueKey, unittest.TestCase):
    SIM = WomierL65Sim

    def test_fn_b_reaches_bootloader_outside_the_interrupt(self):
        kb = self.kb
        kb.boot()
        kb.matrix.press(*FN)
        kb.matrix.press(*KEY_B)
        kb.scan()
        hold = kb._a("l65_rescue_hold")
        self.assertGreater(kb.get_xram(hold)[0], 0, "the wait has not started")
        kb.cmd("set mem xram 0x%x 0x6e 0x17" % hold)   # 5998 of 6000
        kb.brk(BOOTLOADER)
        kb.brk(kb._a("user_matrix_read_rows"))
        at = None
        for _ in range(200):
            at = kb.stopped_at(kb.run())
            if at == BOOTLOADER:
                break
            kb.matrix.inject(kb)
        self.assertEqual(at, BOOTLOADER)
        self.assertEqual((kb.get_sfr(ACC), kb.get_sfr(B)), (0x5a, 0xa5))
        self.assertEqual(kb.get_sfr(0xa8) & 0x80, 0, "interrupts must be off")
        # The timer interrupt must count as finished, or the bootloader's USB interrupt never runs.
        kb.cmd("delete")
        kb.set_sfr(0xa8, 0x80)
        self.assertEqual(kb.fire_usb_vector()[2], 0x3b)

    def test_fn_alone_does_not_count(self):
        kb = self.kb
        kb.boot()
        kb.matrix.press(*FN)
        kb.scan()
        self.assertEqual(kb.get_xram(kb._a("l65_rescue_hold"), 2), [0, 0])


class TestRescueKeyProbe(RescueKey, unittest.TestCase):
    SIM = WomierL65ProbeSim

    def test_pins_are_put_back(self):
        self.kb.start()
        for port in (P6, P7):
            self.assertEqual(self.kb.get_sfr(PORT_DIR[port]), 0)
            self.assertEqual(self.kb.get_sfr(PORT_PULLUP[port]), 0)


if __name__ == "__main__":
    unittest.main()
