#!/usr/bin/env python3
"""Womier L65 bring-up probe: it appears on USB, returns to the bootloader, and drives nothing."""

import unittest

from sim import DESC_DEVICE, DESC_STRING, Sim, get_descriptor
from devices import PORT_DIR, PORT_PULLUP, WomierL65ProbeSim, board_firmware


class TestProbe(unittest.TestCase):
    def setUp(self):
        self.sim = Sim(firmware=board_firmware(WomierL65ProbeSim.BOARD))
        reason = self.sim.available()
        if reason:
            self.skipTest(reason)

    def test_usb_identity(self):
        desc = self.sim.reassemble(self.sim.control_in(get_descriptor(DESC_DEVICE)))
        self.assertEqual(desc[8:12], [0x8a, 0x25, 0x0c, 0x01])

    def test_product_name(self):
        desc = self.sim.reassemble(self.sim.control_in(get_descriptor(DESC_STRING, index=2)))
        self.assertEqual(bytes(desc[2:]).decode("utf-16-le"), "Womier L65 SMK probe")

    def test_bootloader_request(self):
        out = self.sim.trigger_isp_jump()
        self.assertEqual(self.sim.stopped_at(out), self.sim.ISP_BOOTLOADER)
        self.assertEqual((self.sim.acc(out), self.sim.reg_b(out)), (0x5a, 0xa5))

    def test_wrong_confirm_bytes_do_not_jump(self):
        out = self.sim.trigger_isp_jump(confirm=(0, 0), run_task=False)
        self.assertEqual(self.sim.stopped_at(out), self.sim.SLED_END)

    def test_drives_no_pin(self):
        kb = WomierL65ProbeSim()
        self.addCleanup(kb.close)
        kb.boot()
        for _ in range(5):
            kb.run_to("kb_update_switches", 20)
            self.assertEqual([kb.get_sfr(r) for r in PORT_DIR.values()], [0] * 8)
            self.assertEqual([kb.get_sfr(r) for r in PORT_PULLUP.values()], [0] * 8)


if __name__ == "__main__":
    unittest.main()
