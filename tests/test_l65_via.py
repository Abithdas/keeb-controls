#!/usr/bin/env python3
"""Womier L65: VIA over raw HID, the stored key map, layers and macros.

Each command goes in the way VIA sends it: SET_REPORT (output, no report ID) on
interface 0, as four 8-byte packets. The answer comes back on endpoint 2.
"""

import json
import unittest
from pathlib import Path

from sim import Sim
from devices import WomierL65Sim

KM_ADDR = 0xE400          # two 1 KB slots below the settings sector at 0xEC00
SLOT = 1024
PAYLOAD = 1016
KEYMAP_SIZE = 4 * 6 * 16 * 2

ESC = (0, 1)              # (column, row)
KEY_A = (1, 3)
KEY_Q = (1, 2)
KEY_W = (2, 2)
KEY_E = (3, 2)

KC_A, KC_B, KC_C, KC_W, KC_1, KC_2, KC_ENTER, KC_ESC = 0x04, 0x05, 0x06, 0x1A, 0x1E, 0x1F, 0x28, 0x29
KC_TRNS, KC_VOLU, KC_VOLD = 0x0001, 0x00A9, 0x00AA
QK_MACRO, QK_KB = 0x7700, 0x7E00


def TG(n): return 0x5260 | n
def MO(n): return 0x5220 | n
def LCTL(kc): return 0x0100 | kc


def setUpModule():
    reason = Sim().available()
    if reason:
        raise unittest.SkipTest(reason)


class ViaTest(unittest.TestCase):
    def setUp(self):
        self.kb = WomierL65Sim()
        self.addCleanup(self.kb.close)
        if not self.kb.has_via():
            raise unittest.SkipTest("this firmware has no VIA")
        self.kb.boot()
        self.kb.mark_usb_configured()

    def via(self, *data):
        answer = self.kb.via(*data)
        self.assertIsNotNone(answer, "no answer to %r" % (data,))
        self.assertEqual(len(answer), 32)
        return answer

    def keycode(self, layer, col, row):
        a = self.via(0x04, layer, row, col)
        return a[4] << 8 | a[5]

    def set_keycode(self, layer, col, row, code):
        self.via(0x05, layer, row, col, code >> 8, code & 0xff)

    def freeze_scans(self, frozen):
        """Between the tests' own scans the firmware's scans would see no key, so stop them
        while a key is held: it stays as the last scan left it."""
        scan = self.kb._a("matrix_scan_full")
        if not hasattr(self, "scan_code"):
            self.scan_code = self.kb.get_rom(scan, 1)[0]
        self.kb.cmd("set mem rom 0x%x 0x%02x" % (scan, 0x22 if frozen else self.scan_code))

    def hold(self, key):
        self.kb.matrix.press(*key)
        self.kb.scan(1)
        self.kb.run_to("kb_update_switches", 2)
        self.freeze_scans(True)

    def let_go(self, key):
        self.kb.matrix.release(*key)
        self.freeze_scans(False)
        self.kb.scan(1)
        self.kb.run_to("kb_update_switches", 2)

    def scan_once(self):
        """One scan with the keys in the model, then the main loop that turns it into reports."""
        self.kb.scan(1)
        self.kb.run_to("kb_update_switches", 2)

    def tap(self, key):
        self.kb.matrix.press(*key)
        self.scan_once()
        self.kb.matrix.release(*key)
        self.scan_once()

    def keys_sent(self, since):
        """The keys of each keyboard report since `since`, without empty slots."""
        return [sorted(k for k in r[2:] if k) for r in self.kb.ep1_reports()[since:]]


class TestCommands(ViaTest):
    def test_protocol_and_sizes(self):
        self.assertEqual(self.via(0x01)[:3], [0x01, 0x00, 0x0C])
        self.assertEqual(self.via(0x11)[:2], [0x11, 4], "layers")
        self.assertEqual(self.via(0x0C)[:2], [0x0C, 16], "macros")
        self.assertEqual(self.via(0x0D)[:3], [0x0D, 0, 232], "macro buffer")

    def test_unknown_commands_answer_ff(self):
        self.assertEqual(self.via(0x55, 1, 2, 3)[:4], [0xFF, 1, 2, 3])
        self.assertEqual(self.via(0x02, 0x77)[0], 0xFF, "unknown keyboard value")
        self.assertEqual(self.via(0x07, 0, 1, 1)[0], 0xFF, "unknown channel")

    def test_factory_keys(self):
        self.assertEqual(self.keycode(0, *ESC), KC_ESC)
        self.assertEqual(self.keycode(1, *ESC), 0x35, "Fn + Esc is `")
        self.assertEqual(self.keycode(2, *ESC), KC_TRNS)
        self.assertEqual(self.via(0x14, 0, 0, 1)[4:6], [0x00, KC_VOLU], "knob clockwise")
        self.assertEqual(self.via(0x14, 0, 0, 0)[4:6], [0x00, KC_VOLD], "knob anticlockwise")
        self.assertEqual(self.keycode(1, 13, 2), QK_KB + 4, "Fn + \\ is the definition's fifth key")

    def test_set_and_read_back(self):
        self.set_keycode(0, *ESC, KC_A)
        self.assertEqual(self.keycode(0, *ESC), KC_A)
        self.via(0x15, 0, 0, 1, 0x00, KC_B)
        self.assertEqual(self.via(0x14, 0, 0, 1)[4:6], [0x00, KC_B])
        self.assertEqual(self.via(0x14, 0, 0, 0)[4:6], [0x00, KC_VOLD], "the other way is unchanged")

    def test_buffer_read_and_write(self):
        ofs = (1 * 16 + 0) * 2                                    # layer 0, row 1, column 0: Esc
        self.assertEqual(self.via(0x12, 0, ofs, 2)[4:6], [0x00, KC_ESC])
        self.via(0x13, 0, ofs, 2, 0x00, KC_C)
        self.assertEqual(self.keycode(0, *ESC), KC_C)

    def test_buffers_stop_at_their_end(self):
        end = KEYMAP_SIZE - 8
        answer = self.via(0x12, end >> 8, end & 0xff, 28)
        self.assertEqual(answer[4:12], [0x00, 0x01] * 4, "the last four keys of layer 3")
        self.assertEqual(answer[12:32], [0] * 20, "nothing past the end")
        self.via(0x13, end >> 8, end & 0xff, 28, *([0xAA] * 28))
        self.assertEqual(self.via(0x14, 0, 0, 1)[4:6], [0x00, KC_VOLU], "the knob after the key map is untouched")
        answer = self.via(0x0E, 0, 228, 28)
        self.assertEqual(answer[8:32], [0] * 24, "macro reads stop at 232")

    def test_lights(self):
        self.assertEqual(self.via(0x08, 3, 1)[3], 2, "brightness")
        self.assertEqual(self.via(0x08, 3, 2)[3], 1, "effect: horizontal wave")
        self.via(0x07, 3, 2, 3)
        self.assertEqual(self.via(0x08, 3, 2)[3], 3)
        self.via(0x07, 3, 1, 200)
        self.assertEqual(self.via(0x08, 3, 1)[3], 4, "brightness stops at the top level")
        self.assertEqual(self.via(0x08, 3, 4)[3], 0, "edge light: all")
        self.via(0x07, 3, 4, 1)
        self.assertEqual(self.via(0x08, 3, 4)[3], 1, "edge light: sides only")
        self.via(0x07, 3, 4, 7)
        self.assertEqual(self.via(0x08, 3, 4)[3], 2, "edge light stops at off")
        self.assertEqual(self.via(0x08, 3, 5)[0], 0xFF, "no value 5")
        self.assertEqual(self.via(0x09, 3)[0], 0x09, "save")

    def test_switch_matrix_state(self):
        self.hold(KEY_A)
        answer = self.via(0x02, 0x03)
        self.let_go(KEY_A)
        self.assertEqual(answer[2 + 3 * 2:4 + 3 * 2], [0x00, 0x02], "row 3, column 1")
        self.assertEqual(sum(answer[2:14]), 2)

    def test_factory_reset(self):
        self.set_keycode(0, *ESC, KC_A)
        self.via(0x0F, 0, 0, 2, ord("x"), 0)
        self.via(0x07, 3, 2, 4)
        self.via(0x0A)
        self.assertEqual(self.keycode(0, *ESC), KC_ESC)
        self.assertEqual(self.via(0x0E, 0, 0, 2)[4:6], [0, 0], "no macros")
        self.assertEqual(self.via(0x08, 3, 2)[3], 1, "lights back to their default")

    def test_bootloader(self):
        before = len(self.kb.endpoint_reports(2))
        self.kb.via_send(0x0B)
        self.kb.brk(0xFF00)
        self.assertEqual(self.kb.stopped_at(self.kb.run()), 0xFF00)
        self.assertEqual(len(self.kb.endpoint_reports(2)), before, "no answer, as QMK")


class TestUsbLayout(ViaTest):
    def test_keys_go_out_with_report_id_3(self):
        self.tap(KEY_A)
        reports = self.kb.endpoint_reports(1)
        self.assertEqual(reports[-2], [3, 0, 0, KC_A, 0, 0, 0, 0, 0])
        self.assertEqual(reports[-1], [3] + [0] * 8)

    def test_boot_protocol_sends_plain_reports(self):
        self.kb.control_out([0x21, 0x0B, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00])  # SET_PROTOCOL(boot), interface 1
        self.tap(KEY_A)
        self.assertEqual(self.kb.endpoint_reports(1)[-2], [0, 0, KC_A, 0, 0, 0, 0, 0])

    def test_caps_lock_led_report(self):
        self.kb.control_out([0x21, 0x09, 0x00, 0x02, 0x01, 0x00, 0x02, 0x00], [3, 0x02])
        self.assertEqual(self.kb.get_xram(self.kb._a("keyboard_state"))[0], 0x02)

    def test_raw_report_during_typing_loses_no_key(self):
        self.hold(KEY_A)
        self.assertEqual(self.via(0x01)[:3], [0x01, 0x00, 0x0C])
        self.let_go(KEY_A)
        self.assertEqual(self.keys_sent(0), [[KC_A], []])


class TestLayers(ViaTest):
    def test_remapped_while_held_releases_the_old_code(self):
        self.hold(KEY_A)
        self.set_keycode(0, *KEY_A, KC_B)
        self.let_go(KEY_A)
        self.assertEqual(self.keys_sent(0), [[KC_A], []])
        self.tap(KEY_A)
        self.assertEqual(self.keys_sent(2), [[KC_B], []])

    def test_mo_inside_tg(self):
        self.set_keycode(0, *KEY_Q, TG(2))
        self.set_keycode(2, *KEY_W, KC_1)
        self.set_keycode(2, *KEY_E, MO(3))
        self.set_keycode(3, *KEY_W, KC_2)

        self.tap(KEY_Q)                                           # layer 2 on
        start = len(self.kb.ep1_reports())
        self.tap(KEY_W)
        self.assertEqual(self.keys_sent(start), [[KC_1], []])

        self.kb.matrix.press(*KEY_E)                              # hold MO(3)
        self.scan_once()
        start = len(self.kb.ep1_reports())
        self.tap(KEY_W)
        self.kb.matrix.release(*KEY_E)
        self.scan_once()
        self.assertEqual(self.keys_sent(start), [[KC_2], []])

        start = len(self.kb.ep1_reports())
        self.tap(KEY_W)
        self.assertEqual(self.keys_sent(start), [[KC_1], []], "back on layer 2")

        self.tap(KEY_Q)                                           # layer 2 off
        start = len(self.kb.ep1_reports())
        self.tap(KEY_W)
        self.assertEqual(self.keys_sent(start), [[KC_W], []])

    def test_modifier_with_key(self):
        self.set_keycode(0, *KEY_A, LCTL(KC_C))
        self.tap(KEY_A)
        reports = self.kb.ep1_reports()
        self.assertEqual(reports[-2], [0x01, 0, KC_C, 0, 0, 0, 0, 0])
        self.assertEqual(reports[-1], [0] * 8)

    def test_knob_follows_the_key_map(self):
        self.via(0x15, 0, 0, 1, 0x00, KC_A)
        self.kb.turn_knob((1, 1))
        self.kb.turn_knob((1, 0), (0, 0))
        self.kb.run_to("l65_encoder_sample", 20)
        self.assertEqual(self.keys_sent(0)[-2:], [[KC_A], []])


class TestMacros(ViaTest):
    def test_text_keys_and_delay(self):
        macro = [ord("a"), ord("B"), 1, 4, ord("1"), ord("0"), ord("|"), 1, 1, KC_ENTER, 0]
        self.via(0x0F, 0, 0, len(macro), *macro)
        self.set_keycode(0, *KEY_A, QK_MACRO + 0)
        self.tap(KEY_A)
        self.kb.wait_ticks(120)
        reports = self.kb.ep1_reports()
        keys = [sorted(k for k in r[2:] if k) for r in reports]
        self.assertEqual([k for k in keys if k], [[KC_A], [KC_B], [KC_ENTER]], "the delay types nothing")
        b = keys.index([KC_B])
        self.assertEqual(reports[b][0], 0x02, "B with Shift")

    def test_second_macro_and_unfinished_buffer(self):
        self.via(0x0F, 0, 0, 4, ord("a"), 0, ord("c"), 0)
        self.set_keycode(0, *KEY_A, QK_MACRO + 1)
        self.tap(KEY_A)
        self.kb.wait_ticks(40)
        self.assertEqual([k for k in self.keys_sent(0) if k], [[KC_C]])

        self.via(0x0F, 0, 231, 1, 1)                              # VIA's "still writing" mark
        start = len(self.kb.ep1_reports())
        self.tap(KEY_A)
        self.kb.wait_ticks(40)
        self.assertEqual([k for k in self.keys_sent(start) if k], [], "a buffer being written does not play")


class TestStore(ViaTest):
    def setUp(self):
        super().setUp()
        self.kb.set_word("dk_save_delay", 40)                     # 2 s would take minutes here

    def slots(self):
        return [self.kb.get_rom(KM_ADDR + s * SLOT, 8) for s in (0, 1)]

    def newest_seq(self):
        valid = [h[3] for h in self.slots() if h[:3] == [0x4C, 0x36, 0x01]]
        return max(valid) if valid else None

    def save_now(self):
        self.kb.run_to("km_save")
        self.kb.run_to("kb_update_switches", 2)

    def reload(self):
        """dk_init() as at power-on, called from the top of the main loop."""
        kb = self.kb
        kb.run_to("kb_update_switches")
        ret, sp = kb._a("kb_update_switches"), kb.get_sfr(0x81)
        kb.cmd("set mem iram 0x%x 0x%02x 0x%02x" % (sp + 1, ret & 0xff, ret >> 8))
        kb.set_sfr(0x81, sp + 2)
        kb.cmd("pc 0x%x" % kb._a("dk_init"))
        kb.brk(ret)
        kb.run()
        kb.cmd("delete")

    def test_first_start_uses_the_factory_map(self):
        self.assertIsNone(self.newest_seq())
        self.assertEqual(self.keycode(0, *ESC), KC_ESC)

    def test_saved_map_survives_a_restart(self):
        self.set_keycode(0, *ESC, KC_A)
        self.save_now()
        self.assertIsNotNone(self.newest_seq())
        self.assertEqual(self.kb.start(), "main")
        self.kb.mark_usb_configured()
        self.assertEqual(self.keycode(0, *ESC), KC_A)

    def test_ten_changes_make_one_save(self):
        for i in range(10):
            self.set_keycode(0, *ESC, KC_A + i)
        self.assertIsNone(self.newest_seq(), "no save straight after a change")
        self.save_now()
        first = self.newest_seq()
        self.kb.wait_ticks(60)
        self.assertEqual(self.newest_seq(), first, "one save only")
        self.reload()
        self.assertEqual(self.keycode(0, *ESC), KC_A + 9)

    def test_no_save_while_a_key_is_held(self):
        self.kb.set_word("dk_save_delay", 8)
        scan = self.kb._a("matrix_scan_full")
        code = self.kb.get_rom(scan, 1)[0]
        self.kb.cmd("set mem rom 0x%x 0x22" % scan)              # no scans: the key stays down
        held = self.kb._a("matrix_previous") + KEY_W[0]
        self.kb.cmd("set mem xram 0x%x 0x%02x" % (held, 1 << KEY_W[1]))
        self.kb.cmd("set mem xram 0x%x 0x%02x" % (self.kb._a("matrix") + KEY_W[0], 1 << KEY_W[1]))
        self.set_keycode(0, *ESC, KC_A)
        self.kb.wait_ticks(40)
        self.assertIsNone(self.newest_seq())
        self.kb.cmd("set mem xram 0x%x 0x00" % held)
        self.kb.cmd("set mem xram 0x%x 0x00" % (self.kb._a("matrix") + KEY_W[0]))
        self.kb.cmd("set mem rom 0x%x 0x%02x" % (scan, code))
        self.kb.wait_ticks(40)
        self.assertIsNotNone(self.newest_seq())

    def test_power_cut_keeps_the_old_map(self):
        self.kb.set_word("dk_save_delay", 8)
        self.set_keycode(0, *ESC, KC_A)                           # the old map
        self.save_now()
        old = 0 if self.slots()[0][:2] == [0x4C, 0x36] else 1
        target = KM_ADDR + (1 - old) * SLOT

        self.set_keycode(0, *ESC, KC_B)                           # the new one, cut part way
        ssp = self.kb._a("km_ssp")
        total = 2 + 4 + PAYLOAD + 2 + 2                           # erases, header, payload, CRC, magic
        self.kb.run_to("km_save")
        self.kb.brk(ssp)
        self.kb.run()                                             # at the first flash operation
        snapshots, done = {}, 0
        while True:                                               # stopped before operation done + 1
            if done % 64 == 0 or done >= total - 2:
                snapshots[done] = self.kb.get_rom(target, SLOT)
            if done == total - 1:
                break
            self.kb.run()
            done += 1
        self.kb.cmd("delete")
        self.kb.run_to("kb_update_switches", 2)
        snapshots[total] = self.kb.get_rom(target, SLOT)

        for written, image in sorted(snapshots.items()):
            with self.subTest(bytes_written=written):
                self.kb.set_rom(target, image)
                self.reload()
                self.assertEqual(self.keycode(0, *ESC), KC_B if written == total else KC_A)

    def test_both_slots_damaged_gives_the_factory_map(self):
        self.set_keycode(0, *ESC, KC_A)
        self.save_now()
        self.set_keycode(0, *ESC, KC_B)
        self.save_now()
        for s in (0, 1):
            byte = self.kb.get_rom(KM_ADDR + s * SLOT + 100, 1)[0]
            self.kb.set_rom(KM_ADDR + s * SLOT + 100, [byte ^ 0xFF])
        self.reload()
        self.assertEqual(self.keycode(0, *ESC), KC_ESC)


class TestDefinition(unittest.TestCase):
    """via/womier-l65.json against the firmware's matrix and keys."""

    FILE = Path(__file__).resolve().parents[1] / "via" / "womier-l65.json"
    SLOTS = {1, 7, 13, 19, 25, 31, 37, 43, 49, 55, 61, 67, 73, 79, 91, 2, 8, 14, 20, 26, 32, 38, 44, 50, 56,
             62, 68, 74, 80, 92, 3, 9, 15, 21, 27, 33, 39, 45, 51, 57, 63, 69, 81, 93, 4, 10, 16, 22, 28,
             34, 40, 46, 52, 58, 64, 82, 88, 94, 5, 11, 17, 35, 53, 59, 83, 89, 95}

    def test_definition(self):
        d = json.loads(self.FILE.read_text(encoding="utf8"))
        self.assertEqual((d["name"], d["vendorId"], d["productId"]), ("Womier L65 SMK", "0x258A", "0x010C"))
        self.assertEqual(d["matrix"], {"rows": 6, "cols": 16})
        keys, encoders = [], []
        for row in d["layouts"]["keymap"]:
            for item in row:
                if isinstance(item, str):
                    legends = item.split("\n")
                    (encoders if len(legends) > 9 and legends[9] == "e" else keys).append(legends[0])
        positions = [tuple(map(int, k.split(","))) for k in keys]
        self.assertEqual(len(positions), len(set(positions)), "a matrix position twice")
        self.assertEqual({r * 1 + c * 6 for r, c in positions}, self.SLOTS, "every switch, nothing else")
        self.assertEqual(sorted(encoders), ["0,0", "0,1"], "the knob, both ways")
        names = [k["shortName"] for k in d["customKeycodes"]]
        self.assertEqual(names, ["BT1", "BT2", "BT3", "2.4G", "FX", "BR+", "BR-", "SP+", "SP-"],
                         "in the order of kbdef.h, from QK_KB_0")
        controls = d["menus"][0]["content"][0]["content"]
        self.assertEqual([c["content"][1:] for c in controls], [[3, 1], [3, 2], [3, 3], [3, 4]])
        self.assertEqual(controls[3]["options"], [["All", 0], ["Sides only", 1], ["Off", 2]])


if __name__ == "__main__":
    unittest.main()
