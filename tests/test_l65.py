#!/usr/bin/env python3
"""Womier L65: every key, the knob, the power pin and the pin set-up."""

import unittest

from sim import Sim
from devices import P0, P1, P2, P3, P4, P5, P6, P7, PORT_DIR, PORT_PULLUP, WomierL65Sim

# (matrix slot, modifiers, key) of the factory keys; column = slot // 6, row = slot % 6
BASE = [
    (1, 0, 41), (7, 0, 30), (13, 0, 31), (19, 0, 32), (25, 0, 33), (31, 0, 34), (37, 0, 35), (43, 0, 36),
    (49, 0, 37), (55, 0, 38), (61, 0, 39), (67, 0, 45), (73, 0, 46), (79, 0, 42), (2, 0, 43), (8, 0, 20),
    (14, 0, 26), (20, 0, 8), (26, 0, 21), (32, 0, 23), (38, 0, 28), (44, 0, 24), (50, 0, 12), (56, 0, 18),
    (62, 0, 19), (68, 0, 47), (74, 0, 48), (80, 0, 49), (92, 0, 76), (3, 0, 57), (9, 0, 4), (15, 0, 22),
    (21, 0, 7), (27, 0, 9), (33, 0, 10), (39, 0, 11), (45, 0, 13), (51, 0, 14), (57, 0, 15), (63, 0, 51),
    (69, 0, 52), (81, 0, 40), (93, 0, 75), (4, 2, 0), (10, 0, 29), (16, 0, 27), (22, 0, 6), (28, 0, 25),
    (34, 0, 5), (40, 0, 17), (46, 0, 16), (52, 0, 54), (58, 0, 55), (64, 0, 56), (82, 32, 0), (88, 0, 82),
    (94, 0, 78), (5, 1, 0), (11, 8, 0), (17, 4, 0), (35, 0, 44), (53, 64, 0), (83, 0, 80), (89, 0, 81),
    (95, 0, 79),
]
FN_LAYER = [
    (1, 0, 53), (7, 0, 58), (13, 0, 59), (19, 0, 60), (25, 0, 61), (31, 0, 62), (37, 0, 63), (43, 0, 64),
    (49, 0, 65), (55, 0, 66), (61, 0, 67), (67, 0, 68), (73, 0, 69), (57, 0, 70), (63, 0, 71), (69, 0, 72),
    (52, 0, 73), (58, 0, 74), (64, 0, 77),
]
FN = (9, 5)
KNOB = (15, 1)
REPORT_ID_CONSUMER = 2


def position(slot):
    return slot // 6, slot % 6


def setUpModule():
    reason = Sim().available()
    if reason:
        raise unittest.SkipTest(reason)


class L65Test(unittest.TestCase):
    def setUp(self):
        self.kb = WomierL65Sim()
        self.addCleanup(self.kb.close)
        self.kb.boot()
        self.kb.mark_usb_configured()


class TestKeys(L65Test):
    def check(self, keys):
        """Press and release the keys in groups. A scan finds them column by column, so each
        report adds exactly one key and every key is checked on its own."""
        waiting = sorted(keys)
        while waiting:
            group = []
            for entry in list(waiting):
                if len(group) < 6 and all(entry[0] // 6 != other[0] // 6 for other in group):
                    group.append(entry)
                    waiting.remove(entry)
            before = len(self.kb.ep1_reports())
            for slot, _, _ in group:
                self.kb.matrix.press(*position(slot))
            self.kb.scan()
            expected, mods, held = [], 0, []
            for _, mod, key in group:
                mods |= mod
                held += [key] if key else []
                expected.append((mods, sorted(held)))
            seen = [(r[0], sorted(k for k in r[2:] if k)) for r in self.kb.ep1_reports()[before:]]
            self.assertEqual(seen, expected)
            for slot, _, _ in group:
                self.kb.matrix.release(*position(slot))
            self.kb.scan()
            self.assertEqual(self.kb.ep1_reports()[-1], [0] * 8)

    def test_every_key(self):
        self.assertEqual(len(BASE), 65)          # 67 switches less Fn and the knob
        # A long simulator session answers each command 0.1 s late, so start a fresh one now and then.
        for start in range(0, len(BASE), 22):
            if start:
                self.kb.close()
                self.setUp()
            self.check(BASE[start:start + 22])

    def test_fn_layer(self):
        self.kb.matrix.press(*FN)
        self.kb.scan()
        self.assertEqual(self.kb.ep1_reports(), [], "Fn itself sends nothing")
        self.check(FN_LAYER)

    def test_three_keys_in_one_column(self):
        for row in (2, 3, 4):                    # T, G, B
            self.kb.matrix.press(5, row)
        self.kb.scan()
        self.assertEqual(set(self.kb.ep1_reports()[-1][2:]) - {0}, {0x17, 0x0a, 0x05})


class TestKnob(L65Test):
    def consumer(self):
        self.kb.run_to("l65_encoder_sample", 20)
        return [r[1] | r[2] << 8 for r in self.kb.ep2_reports(REPORT_ID_CONSUMER)]

    def setUp(self):
        super().setUp()
        self.kb.turn_knob((1, 1))
        self.assertEqual(self.consumer(), [])

    def test_up(self):
        self.kb.turn_knob((1, 0), (0, 0))
        self.assertEqual(self.consumer(), [0xe9, 0])
        self.kb.turn_knob((0, 1), (1, 1))
        self.assertEqual(self.consumer(), [0xe9, 0, 0xe9, 0])

    def test_down(self):
        self.kb.turn_knob((0, 1), (0, 0))
        self.assertEqual(self.consumer(), [0xea, 0])
        self.kb.turn_knob((1, 0), (1, 1))
        self.assertEqual(self.consumer(), [0xea, 0, 0xea, 0])

    def test_contact_bounce_sends_nothing(self):
        self.kb.turn_knob((1, 0), (1, 1), (1, 0), (1, 1))
        self.assertEqual(self.consumer(), [])

    def test_press_mutes(self):
        self.kb.matrix.press(*KNOB)
        self.kb.scan()
        self.assertEqual(self.consumer(), [0xe2])


class TestPower(L65Test):
    def levels(self, samples):
        """P0.3 after each of the next samples."""
        out = []
        for _ in range(samples):
            self.kb.run_to("l65_power_sample")
            self.kb.run_to("kb_update_switches")
            out.append(self.kb.get_sfr(P0) >> 3 & 1)
        return out

    def test_follows_cable_after_three_samples(self):
        self.assertEqual(self.levels(3), [1, 1, 1])
        self.kb.set_latch_bit(P4, 4, 1)
        self.assertEqual(self.levels(4), [1, 1, 0, 0])
        self.kb.set_latch_bit(P4, 4, 0)
        self.assertEqual(self.levels(4), [0, 0, 1, 1])

    def test_short_pulse_is_ignored(self):
        self.levels(3)
        self.kb.set_latch_bit(P4, 4, 1)
        self.assertEqual(self.levels(2), [1, 1])
        self.kb.set_latch_bit(P4, 4, 0)
        self.assertEqual(self.levels(3), [1, 1, 1])


class TestPins(unittest.TestCase):
    """The pin set-up equals the original firmware's."""

    PORTS = (P0, P1, P2, P3, P4, P5, P6, P7)

    def setUp(self):
        self.kb = WomierL65Sim()
        self.addCleanup(self.kb.close)
        self.kb.cmd("reset")
        self.kb.cmd("set mem rom 0x%x 0x22" % self.kb._a("delay_us"))
        self.kb.cmd("set mem rom 0x%x 0x22" % self.kb._a("delay_ms"))
        self.kb.run_to("matrix_init")

    def registers(self, table):
        return bytes(self.kb.get_sfr(table[port]) for port in self.PORTS).hex()

    def test_directions(self):
        self.assertEqual(self.registers(PORT_DIR), "0c3f3f3f2f87ffe0")

    def test_pullups(self):
        self.assertEqual(self.registers(PORT_PULLUP), "f83f3f3f6f9fffff")

    def test_output_levels(self):
        levels = [self.kb.get_sfr(p) & self.kb.get_sfr(PORT_DIR[p]) for p in self.PORTS]
        self.assertEqual(bytes(levels).hex(), "040000002d87ff00")


if __name__ == "__main__":
    unittest.main()
