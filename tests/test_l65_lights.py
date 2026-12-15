#!/usr/bin/env python3
"""Womier L65 lights: the PWM set-up, one column at a time, dark during key scans,
the Fn light keys, Caps Lock, the timer's clock and the stack."""

import re
import unittest
from pathlib import Path

from sim import Sim
from devices import P4, P6, WomierL65Sim, WomierL65WirelessSim

PERIOD = 0x04B0
CHANNELS = 21
# Channel = row * 3 + colour, in the order the original loads them.
CHANNEL_PWM = ["PWM20", "PWM21", "PWM22", "PWM23", "PWM24", "PWM25",
               "PWM10", "PWM11", "PWM12", "PWM13", "PWM14", "PWM15",
               "PWM03", "PWM04", "PWM05", "PWM00", "PWM01", "PWM02",
               "PWM30", "PWM31", "PWM32"]
BANKS = ["PWM00CON", "PWM10CON", "PWM20CON", "PWM30CON"]
BANK_ON, BANK_PARKED = 0x89, 0x02

FX_RADIAL, FX_HORIZONTAL, FX_VERTICAL, FX_SOLID, FX_OFF = range(5)
GAIN = [51, 102, 153, 204, 255]

FN = (9, 5)
BACKSLASH, UP, DOWN, LEFT, RIGHT = (13, 2), (14, 4), (14, 5), (13, 5), (15, 5)


def registers():
    header = Path(__file__).resolve().parent.parent / "src/platform/sh68f90/sh68f90.h"
    found = {}
    for name, addr in re.findall(r"SFRX\((\w+),\s*(0x[0-9a-fA-F]+)\)", header.read_text()):
        found[name] = int(addr, 16)
    return found


REG = registers()


def phase(channel):
    return 0xB4 + channel


def duty(channel, value):
    return min(PERIOD, phase(channel) + (value << 2))


def setUpModule():
    reason = Sim().available()
    if reason:
        raise unittest.SkipTest(reason)


class LightsTest(unittest.TestCase):
    SIM = WomierL65Sim

    def setUp(self):
        self.kb = self.SIM()
        self.addCleanup(self.kb.close)
        self.kb.boot()
        self.kb.mark_usb_configured()
        self.settings = self.kb._a("user_settings")

    def reg(self, name):
        return self.kb.get_xram(REG[name])[0]

    def reg16(self, high, low):
        return self.reg(high) << 8 | self.reg(low)

    def duty1(self, ch):
        return self.reg16(CHANNEL_PWM[ch] + "DUTY1H", CHANNEL_PWM[ch] + "DUTY1L")

    def duty2(self, ch):
        return self.reg16(CHANNEL_PWM[ch] + "DUTY2H", CHANNEL_PWM[ch] + "DUTY2L")

    def setting(self, offset):
        return self.kb.get_xram(self.settings + offset)[0]

    def set_setting(self, offset, value):
        self.kb.cmd("set mem xram 0x%x 0x%02x" % (self.settings + offset, value))

    def steps(self, n):
        """Run n light steps; stops after the banks went back on (or stayed off)."""
        self.kb.run_to("indicators_post_update", n)

    def lit_column(self):
        """The one column among 0-7 that is driven low, or None."""
        low = [c for c in range(8) if not self.kb.get_sfr(P6) >> c & 1]
        self.assertLessEqual(len(low), 1, "more than one column on: P6=%02x" % self.kb.get_sfr(P6))
        return low[0] if low else None

    def until_column(self, col):
        for _ in range(17):
            self.steps(1)
            if self.lit_column() == col:
                return
        self.fail("column %d never lit" % col)

    def press(self, *keys):
        """Press the keys for one scan, let them go for one, and let the main loop act."""
        for key in keys:
            self.kb.matrix.press(*key)
        self.kb.scan(1)
        for key in keys:
            self.kb.matrix.release(*key)
        self.kb.scan(1)
        self.kb.run_to("kb_update_switches", 3)


class TestSetUp(LightsTest):
    def test_period_and_phases_are_the_originals(self):
        for bank in "0123":
            self.assertEqual(self.reg16("PWM%sPERDH" % bank, "PWM%sPERDL" % bank), PERIOD, "bank " + bank)
        for ch in range(CHANNELS):
            self.assertEqual(self.duty1(ch), phase(ch), CHANNEL_PWM[ch])

    def test_defaults(self):
        self.assertEqual([self.setting(i) for i in range(3)], [FX_HORIZONTAL, 2, 2])


class TestColumns(LightsTest):
    def test_one_column_at_a_time_with_its_values(self):
        self.set_setting(0, FX_SOLID)
        self.steps(7 * 16 + 1)                       # every position painted
        value = GAIN[2]
        seen = set()
        for _ in range(16):
            self.steps(1)
            self.assertEqual([self.reg(b) for b in BANKS], [BANK_ON] * 4)
            col = self.lit_column()
            if col is not None:
                seen.add(col)
            for ch in range(CHANNELS):
                self.assertEqual(self.duty2(ch), duty(ch, value), CHANNEL_PWM[ch])
        self.assertEqual(seen, set(range(8)))

    def test_dark_while_the_keys_are_read(self):
        self.set_setting(0, FX_SOLID)
        self.steps(20)
        self.kb.run_to("user_matrix_read_rows")
        self.assertEqual([self.reg(b) for b in BANKS], [BANK_PARKED] * 4)

    def test_off_leaves_every_column_and_bank_off(self):
        self.set_setting(0, FX_OFF)
        for _ in range(20):
            self.steps(1)
            self.assertIsNone(self.lit_column())
            self.assertEqual([self.reg(b) for b in BANKS], [BANK_PARKED] * 4)

    def test_caps_lock_lights_its_key_with_the_lights_off(self):
        self.set_setting(0, FX_OFF)
        self.kb.cmd("set mem xram 0x%x 0x02" % self.kb._a("keyboard_state"))
        self.steps(7 * 16 + 1)
        self.until_column(0)
        for ch in range(CHANNELS):
            want = duty(ch, 200) if ch in (9, 10, 11) else phase(ch)
            self.assertEqual(self.duty2(ch), want, CHANNEL_PWM[ch])


class TestEdgeLight(LightsTest):
    """The seventh light row: all of it, only the side columns (0-2 and 13-15), or none."""
    EDGE_MODE = 3                                    # user_settings.ul_effect
    ALL, SIDES, OFF = range(3)

    def edge_columns(self, mode):
        self.set_setting(0, FX_SOLID)
        self.set_setting(self.EDGE_MODE, mode)
        self.steps(2 * 7 * 16 + 1)                   # every position painted after the change
        table = self.kb.get_xram(self.kb._a("l65_rgb_duty"), 16 * CHANNELS * 2)
        lit = set()
        for col in range(16):
            values = [table[(col * CHANNELS + ch) * 2] | table[(col * CHANNELS + ch) * 2 + 1] << 8
                      for ch in range(CHANNELS)]
            self.assertEqual(values[:18], [duty(ch, GAIN[2]) for ch in range(18)], "key rows, column %d" % col)
            if values[18:] == [duty(ch, GAIN[2]) for ch in range(18, 21)]:
                lit.add(col)
            else:
                self.assertEqual(values[18:], [phase(ch) for ch in range(18, 21)], "edge, column %d" % col)
        return lit

    def test_all(self):
        self.assertEqual(self.setting(self.EDGE_MODE), self.ALL, "the default")
        self.assertEqual(self.edge_columns(self.ALL), set(range(16)))

    def test_sides_only(self):
        self.assertEqual(self.edge_columns(self.SIDES), {0, 1, 2, 13, 14, 15})

    def test_off(self):
        self.assertEqual(self.edge_columns(self.OFF), set())


class TestFnKeys(LightsTest):
    def test_effect_brightness_and_speed(self):
        self.press(FN, BACKSLASH)
        self.assertEqual(self.setting(0), FX_VERTICAL)
        self.press(FN, UP)
        self.assertEqual(self.setting(1), 3)
        self.press(FN, DOWN)
        self.assertEqual(self.setting(1), 2)
        self.press(FN, RIGHT)
        self.assertEqual(self.setting(2), 3)
        self.press(FN, LEFT)
        self.assertEqual(self.setting(2), 2)

    def test_ends_wrap_or_stop(self):
        self.set_setting(0, FX_OFF)
        self.set_setting(1, 4)
        self.set_setting(2, 0)
        self.press(FN, BACKSLASH)
        self.press(FN, UP)
        self.press(FN, LEFT)
        self.assertEqual([self.setting(i) for i in range(3)], [FX_RADIAL, 4, 0])


class TestClock(LightsTest):
    def test_half_milliseconds_per_round(self):
        """16 steps of 400 us and a scan of about 450 us: 13 or 14 ticks of 500 us."""
        ticks = self.kb._a("l65_ticks")
        self.kb.run_to("matrix_scan_full")
        counts = []
        for _ in range(4):
            before = self.kb.get_xram(ticks)[0]
            self.kb.run_to("matrix_scan_full")
            counts.append((self.kb.get_xram(ticks)[0] - before) & 0xff)
        for n in counts:
            self.assertIn(n, (13, 14), counts)
        self.assertIn(sum(counts), (54, 55), counts)


class TestStack(LightsTest):
    SIM = WomierL65WirelessSim

    def test_lights_and_the_module_fit_the_stack(self):
        self.set_setting(0, FX_RADIAL)
        # Release builds don't fill the stack at start; fill what is free above SP here.
        sp = self.kb.get_sfr(0x81)
        for addr in range(sp + 1, 0x100, 16):
            n = min(16, 0x100 - addr)
            self.kb.cmd("set mem iram 0x%x %s" % (addr, " ".join(["0xaa"] * n)))
        for _ in range(6):
            self.kb.module_status(slot=0, state=3)
            self.kb.wait_ms(30)
        size = 0xFF - self.kb.stack_base
        peak = self.kb.stack_highwater()
        self.assertNotIn("Stack overflow", self.kb.stderr_text())
        self.assertLess(peak, size - 8, "stack peak %d of %d" % (peak, size))
        print("L65 stack peak with lights: %d of %d bytes" % (peak, size))


if __name__ == "__main__":
    unittest.main()
