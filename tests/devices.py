"""Test-side models of the *board* hardware wired to the SH68F90's pins.

The simulator (tools/ucsim/sh68f90.cc) models only the MCU: it exposes the GPIO
ports as plain SFR cells and knows nothing about what is soldered to them. The
board-level hardware -- here, the key matrix -- is emulated HERE, in the test,
by reacting to the firmware driving columns and reading rows.

Mechanism: uCsim is driven interactively over its command socket (`-Z <port>`),
which flushes immediately (a block-buffered stdout pipe would not) and, with
`-b`, is free of ANSI-color noise. The `-P` null prompt terminates every reply,
so each command round-trips in well under a millisecond. We set a breakpoint at
`user_matrix_read_rows`; on every hit we look at which column the firmware is
driving low and pull the matching rows low for the keys staged as pressed --
exactly what the physical matrix would do -- then continue. No matrix knowledge
lives in the simulator.
"""
import unittest
import re
import socket
import subprocess
import threading
import time

from sim import find_firmware, find_sim, load_symbols, read_intel_hex
from pathlib import Path

# --- Air60 matrix wiring (src/keyboards/nuphy-air60/kbdef.h) ----------------
# P-register SFR addresses (src/platform/sh68f90/sh68f90.h).
P1, P2, P3, P5, P7 = 0x90, 0x98, 0xa0, 0x88, 0xf8

# Columns are driven low one at a time; each pressed key shorts its column to
# its row, so the row reads low while that column is driven.
COL_PIN = {0: (P5, 0), 1: (P5, 1), 2: (P5, 2),
           3: (P3, 5), 4: (P3, 4), 5: (P3, 3), 6: (P3, 2), 7: (P3, 1), 8: (P3, 0),
           9: (P2, 5), 10: (P2, 4), 11: (P2, 3), 12: (P2, 2), 13: (P2, 1), 14: (P2, 0),
           15: (P1, 5)}
ROW_PIN = {0: (P7, 1), 1: (P7, 2), 2: (P7, 3), 3: (P5, 3), 4: (P5, 4)}


class UcsimSession:
    """Interactive uCsim over its command socket, framed on the `-P` null prompt.

    The SIE model logs endpoint traffic to the simulator's stderr; a background
    thread drains it into `self.serr` so reports can be read back without ever
    blocking the command channel.
    """
    def __init__(self, firmware=None, sim=None, cpu="sh68f90"):
        self.sim = sim or find_sim()
        self.firmware = firmware or find_firmware()
        # A per-session port (not a fixed one), so independent sessions -- e.g. a
        # parallel test runner -- never collide on it. There is a tiny race
        # between picking a free port and uCsim binding it, so retry on a fresh
        # port if the launch never comes up.
        last_err = None
        for _ in range(5):
            self.port = self._free_port()
            self.proc = subprocess.Popen(
                [self.sim, "-b", "-P", "-Z", str(self.port), "-t", cpu],
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE)
            self.serr = []
            self._serr_lock = threading.Lock()
            self._serr_thread = threading.Thread(target=self._drain_stderr, daemon=True)
            self._serr_thread.start()

            self.sock = None
            end = time.time() + 5
            while self.sock is None and time.time() < end and self.proc.poll() is None:
                try:
                    self.sock = socket.create_connection(("127.0.0.1", self.port), timeout=0.3)
                except OSError as e:
                    last_err = e
                    time.sleep(0.02)
            if self.sock is not None:
                break
            self.proc.kill()                 # this port did not come up; try another
            self._serr_thread.join(timeout=1)
        if self.sock is None:
            raise RuntimeError("uCsim command socket never opened (last: %r)" % last_err)
        # Without this every tiny command/reply pays ~40 ms of Nagle +
        # delayed-ACK latency -- crippling for the per-row-read reactive loop.
        # TCP_NODELAY disables our Nagle; uCsim sends its reply in several small
        # writes, so we also disable delayed-ACK (TCP_QUICKACK, re-armed after
        # every recv since it is one-shot) to keep its sends flowing. ~41 ms ->
        # ~0 ms per command.
        self.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        self._quickack = getattr(socket, "TCP_QUICKACK", None)
        self.sock.settimeout(10)
        self._drain_startup()
        self.cmd('file "%s"' % self.firmware)

    # --- plumbing ---------------------------------------------------------
    @staticmethod
    def _free_port():
        """An OS-assigned free TCP port to hand to uCsim's -Z (closed again right
        away, so it is free for uCsim to bind)."""
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind(("127.0.0.1", 0))
            return s.getsockname()[1]

    def _drain_stderr(self):
        for line in iter(self.proc.stderr.readline, b""):
            with self._serr_lock:
                self.serr.append(line.decode("latin1"))

    def _drain_startup(self):
        """Consume the telnet handshake + banner (several NULs) until idle."""
        self.sock.settimeout(0.3)
        try:
            while True:
                if not self.sock.recv(4096):
                    break
        except OSError:
            pass
        self.sock.settimeout(10)

    def cmd(self, c):
        """Send one command; return its reply text up to the NUL prompt."""
        self.sock.sendall((c + "\n").encode())
        buf = bytearray()
        while b"\x00" not in buf:
            chunk = self.sock.recv(4096)
            if self._quickack is not None:
                self.sock.setsockopt(socket.IPPROTO_TCP, self._quickack, 1)
            if not chunk:
                break
            buf += chunk
        # strip the echoed command line and \r; drop everything past the NUL
        text = buf.split(b"\x00", 1)[0].decode("latin1").replace("\r", "")
        return text

    def stderr_text(self):
        with self._serr_lock:
            return "".join(self.serr)

    def close(self):
        try:
            self.cmd("quit")
        except OSError:
            pass
        try:
            self.proc.wait(timeout=3)
        except Exception:
            self.proc.kill()
            try:
                self.proc.wait(timeout=2)
            except Exception:
                pass
        try:
            self.sock.close()
        except OSError:
            pass
        try:
            self.proc.stderr.close()
        except Exception:
            pass
        if self._serr_thread.is_alive():
            self._serr_thread.join(timeout=1)

    # --- typed accessors --------------------------------------------------
    def get_sfr(self, addr):
        # uCsim labels SFRs it knows with a verbose line and dumps the rest bare
        # (its 8051 names don't match the SH68F90 remapping -- e.g. 0x88 is really
        # P5, 0xf8 is P7 -- so only the value matters):
        #   0x88 TCON:            0b00000000 0x00 '.'   0     <- named
        #   0xf8                  00 .                        <- bare (P7)
        # Skip the echo, then read the named "0x<HH>" after the binary field,
        # falling back to the bare hex byte after the address.
        out = self.cmd("dump sfr 0x%02x 0x%02x" % (addr, addr))
        data = out.split("\n", 1)[1] if "\n" in out else out
        m = (re.search(r"0b[01]+\s+0x([0-9a-fA-F]{2})", data)
             or re.search(r"^\s*0x[0-9a-fA-F]+\s+([0-9a-fA-F]{2})\b", data, re.M))
        return int(m.group(1), 16) if m else None

    def set_sfr(self, addr, val):
        self.cmd("set mem sfr 0x%02x 0x%02x" % (addr, val))

    # Staging cells the SH68F90 model reads as the external pin level of P5 / P7
    # (see sh68f90.cc). Writing here drives the pins the board would drive.
    PIN_STAGE = {P5: 0x1F15, P7: 0x1F17}

    def set_pin(self, port, level):
        """Set the external level the board presents on `port`'s pins (input bits
        read this; idle high == pull-ups). `port` is the SFR address (P5/P7)."""
        self.cmd("set mem xram 0x%x 0x%02x" % (self.PIN_STAGE[port], level))

    def get_xram(self, addr, n=1):
        out = self.cmd("dump xram 0x%x 0x%x" % (addr, addr + n - 1))
        vals = []
        for line in out.splitlines():
            m = re.match(r"\s*0x[0-9a-fA-F]+\s+((?:[0-9a-fA-F]{2} )+)", line)
            if m:
                vals += [int(x, 16) for x in m.group(1).split()]
        return vals[:n]

    def brk(self, addr):
        self.cmd("break 0x%x" % addr)

    def run(self):
        return self.cmd("run")

    @staticmethod
    def stopped_at(out):
        m = re.findall(r"Stop at 0x([0-9a-fA-F]+)", out)
        return int(m[-1], 16) if m else None


class Air60Sim(UcsimSession):
    """A UcsimSession wired up as the Air60 board: the CONN_MODE switch and the
    key matrix (KeyMatrix) are driven test-side, so the simulator stays a pure
    SH68F90. Resolves the firmware addresses it needs from the SDCC `.map`."""

    def __init__(self, firmware=None, sim=None):
        super().__init__(firmware, sim)
        self.sym = load_symbols(Path(self.firmware).with_suffix(".map"))
        self.matrix = KeyMatrix()
        # Stack base = linker stack-start (__start__stack) minus 1 (SP reset),
        # matching the firmware's derived STACK_BASE so the high-water numbers
        # agree and don't drift as globals move SSEG. (__start__stack has no
        # area-letter prefix, so load_symbols doesn't see it.)
        self.stack_base = self._linker_sym("__start__stack") - 1

    def _a(self, name):
        # Firmware built before this symbol exists cannot exercise the path that
        # needs it; skip rather than fail so the harness can land ahead of it.
        if name not in self.sym:
            raise unittest.SkipTest(f"firmware has no {name} yet")
        return self.sym[name]

    def _linker_sym(self, name):
        pat = re.compile(r"^\s*([0-9A-Fa-f]+)\s+%s\b" % re.escape(name))
        with open(Path(self.firmware).with_suffix(".map")) as f:
            for line in f:
                m = pat.match(line)
                if m:
                    return int(m.group(1), 16)
        raise KeyError("%s not found in .map" % name)

    def mark_usb_configured(self):
        """Force usb_device_state = CONFIGURED (2). boot() stops at the main loop
        without driving real enumeration, so the firmware sits in DEFAULT; since
        usb_send_* gates on CONFIGURED, report-path tests must mark it first."""
        self.cmd("set mem xram 0x%x 0x02" % self._a("usb_device_state"))

    def boot(self, usb=True):
        """Boot from reset to the main loop. Only the real-time delays are
        skipped (they are calibrated busy-loops that would otherwise spin for
        millions of sim cycles). No matrix-buffer wipe is needed: the SH68F90
        model reads idle input pins high (pull-ups), so the boot-time scans see
        no keys. The CONN_MODE switch (P5.5) likewise idles high == USB; for RF
        we pull it low before kb_init samples it."""
        self.matrix.usb_mode = usb
        self.cmd("reset")
        self.cmd("set mem rom 0x%x 0x22" % self._a("delay_us"))   # RET
        self.cmd("set mem rom 0x%x 0x22" % self._a("delay_ms"))   # RET
        if not usb:
            self.set_pin(P5, 0xff & ~0x20)       # CONN_MODE = RF
        self.brk(self._a("kb_update_switches"))
        self.run()
        self.cmd("delete")

    def scan_for_report(self, max_hits=200):
        """Run the matrix scan, servicing every row read from the test-side
        KeyMatrix, until the firmware emits a new EP1 keyboard report (or
        max_hits row reads elapse). Returns all EP1 reports seen so far."""
        rr = self._a("user_matrix_read_rows")
        self.brk(rr)
        before = len(self.ep1_reports())
        for _ in range(max_hits):
            self.run()
            self.matrix.inject(self)
            if len(self.ep1_reports()) > before:
                break
        self.cmd("delete")
        return self.ep1_reports()

    def send_report_direct(self, keys):
        """Cold-invoke send_keyboard_report() with a staged 6KRO report and
        return the EP1 reports captured. This tests the report path itself,
        independent of the matrix; must be booted in USB mode first (so the
        report goes to EP1, not the RF link). Stages a return frame on the
        firmware's stack so the function returns onto a NOP sled at 0x9000."""
        report = [0x00, 0x00] + (list(keys) + [0] * 6)[:6]
        base = 0x85
        self.cmd("set mem rom 0x9000 " + " ".join(["0x00"] * 16))
        self.cmd("set mem xram 0x%x %s"
                 % (self._a("keyboard_report"), " ".join("0x%02x" % b for b in report)))
        self.cmd("set mem iram 0x%x 0x00" % (base + 1))
        self.cmd("set mem iram 0x%x 0x90" % (base + 2))     # return high byte -> 0x90xx
        self.set_sfr(0x81, base + 2)                        # SP
        self.cmd("pc 0x%x" % self._a("send_keyboard_report"))
        self.brk(0x9000)
        self.run()
        self.cmd("delete")
        return self.ep1_reports()

    def ep1_reports(self):
        """Every EP1 (keyboard) report the SIE has logged, as byte lists."""
        return [[int(x, 16) for x in m.split()]
                for m in re.findall(r"\[SIE\] EP1 IN \d+ bytes:((?: [0-9a-f]{2})*)",
                                    self.stderr_text())]

    def _xdata_static(self, module, name):
        """Address of a module-static __xdata symbol (SDCC mangles statics as
        F<module>$<name>$..., which load_symbols' `_name` match skips)."""
        pat = re.compile(r"^[A-Z]:\s+([0-9A-Fa-f]+)\s+F%s\$%s\$"
                         % (re.escape(module), re.escape(name)))
        with open(Path(self.firmware).with_suffix(".map")) as f:
            for line in f:
                m = pat.match(line)
                if m:
                    return int(m.group(1), 16)
        raise KeyError("%s$%s not found in .map" % (module, name))

    def console_text(self):
        """Decode the console ring buffer to text. dprint_str() (the boot banner,
        key logs, ...) writes here; on hardware it is drained over USB EP2. Read
        at the main loop -- before console_task() first runs -- it still holds the
        boot banner."""
        cb = self._xdata_static("console", "console_buf")
        raw = self.get_xram(cb, 128)
        return "".join(chr(b) if 32 <= b < 127 else " " for b in raw)

    def fire_usb_vector(self):
        """Park on a NOP sled, raise USBIF1.SETUPIF, and let the CPU accept the
        USB interrupt. Returns (sp_before, sp_after, stopped_addr) so a test can
        check the 2-byte return-address push and the vector target (0x3b). Must
        be booted first (so EA / IEN1.EUSB are set by usb_init)."""
        self.cmd("set mem rom 0x9000 " + " ".join(["0x00"] * 16))   # NOP sled
        self.cmd("pc 0x9000")
        pre = self.get_sfr(0x81)                       # SP before the IRQ
        self.set_sfr(0x92, 0x10)                       # USBIF1.SETUPIF
        self.brk(0x3b)
        out = self.run()
        self.cmd("delete")
        post = self.get_sfr(0x81)                      # SP after the push
        return pre, post, self.stopped_at(out)

    def get_iram(self, addr, n):
        out = self.cmd("dump iram 0x%x 0x%x" % (addr, addr + n - 1))
        vals = []
        for line in out.splitlines():
            m = re.match(r"\s*0x[0-9a-fA-F]+\s+((?:[0-9a-fA-F]{2} )+)", line)
            if m:
                vals += [int(x, 16) for x in m.group(1).split()]
        return vals[:n]

    def nest_usb_descriptor(self):
        """Fire a GET_DESCRIPTOR(device) control transfer so the USB ISR (the
        deepest interrupt handler) runs nested over the main loop -- used to push
        the stack to its deepest reachable point. Leaves the EP0 IN packets in
        the SIE log."""
        setup = [0x80, 0x06, 0x00, 0x01, 0x00, 0x00, 0x40, 0x00]  # GET_DESCRIPTOR device
        self.cmd("set mem xram 0x1100 " + " ".join("0x%02x" % b for b in setup))
        self.set_sfr(0x92, 0x10)                       # USBIF1.SETUPIF
        self.brk(self._a("kb_update_switches"))
        self.run()                                     # ISR fires during this run
        self.cmd("delete")

    # Top of the SH68F90's 256-byte internal RAM (stack base is per-build, see
    # self.stack_base, derived from __start__stack to match the firmware).
    STACK_TOP = 0xFF

    def stack_highwater(self, base=None, sentinel=0xAA):
        """Bytes of the painted stack (base+1 .. 0xFF) used at the peak: the
        highest address still overwritten from its boot-time sentinel."""
        if base is None:
            base = self.stack_base
        vals = self.get_iram(base + 1, self.STACK_TOP - base)
        used = 0
        for i, b in enumerate(vals):
            if b != sentinel:
                used = i + 1
        return used


class KeyMatrix:
    """The Air60 key matrix, emulated test-side. Holds the set of pressed
    (col, row) keys and, whenever the firmware is reading the rows, drives the
    external pin levels: each row idles high (pull-up) and is pulled low only if
    a pressed key on the currently-scanned column shorts it there. Also presents
    the CONN_MODE switch (P5.5: 1=USB, 0=RF) via `usb_mode`."""

    def __init__(self):
        self.pressed = set()
        self.usb_mode = True

    def press(self, col, row):
        self.pressed.add((col, row))

    def release(self, col, row):
        self.pressed.discard((col, row))

    def clear(self):
        self.pressed.clear()

    def _col_driven_low(self, sess, col, port_cache):
        sfr, bit = COL_PIN[col]
        v = port_cache.get(sfr)
        if v is None:
            v = port_cache[sfr] = sess.get_sfr(sfr) or 0
        return (v & (1 << bit)) == 0

    def inject(self, sess):
        """Drive the external pin levels of P5/P7 for the column being scanned:
        idle rows high, pull a pressed key's row low only while its column is
        driven (so the multiplexed scan never sees a phantom)."""
        port_cache = {}
        low_rows = set()
        for (c, r) in self.pressed:
            if self._col_driven_low(sess, c, port_cache):
                low_rows.add(r)
        # P7 pin level: rows R0-R2 = bits 1-3 (rest float high)
        p7 = 0xFF
        for r in (0, 1, 2):
            if r in low_rows:
                p7 &= ~(1 << ROW_PIN[r][1])
        sess.set_pin(P7, p7)
        # P5 pin level: rows R3-R4 = bits 3-4; bit5 = CONN_MODE (1=USB, 0=RF)
        p5 = 0xFF
        if not self.usb_mode:
            p5 &= ~0x20
        for r in (3, 4):
            if r in low_rows:
                p5 &= ~(1 << ROW_PIN[r][1])
        sess.set_pin(P5, p5)


# --- Womier L65 ---------------------------------------------------------------
P0, P4, P6 = 0x80, 0xb0, 0xc0
PORT_DIR = {P0: 0xe1, P1: 0xe2, P2: 0xe3, P3: 0xe4, P4: 0xe5, P5: 0xe6, P6: 0xe7, P7: 0xd1}
PORT_PULLUP = {P0: 0xe9, P1: 0xea, P2: 0xeb, P3: 0xec, P4: 0xed, P5: 0xee, P6: 0xef, P7: 0xd9}

L65_COL_PIN = ([(P6, bit) for bit in range(8)]
               + [(P5, 0), (P5, 1), (P5, 2), (P5, 7), (P4, 0), (P4, 2), (P4, 3), (P4, 5)])
L65_ROW_PIN = [(P7, 0), (P7, 1), (P7, 2), (P7, 3), (P5, 3), (P5, 4)]
BOOTLOADER = 0xff00


def board_firmware(name):
    """The .hex of one board, next to the firmware the other tests use."""
    reference = find_firmware()
    if reference is None:
        raise unittest.SkipTest("no firmware built")
    path = Path(reference).with_name(f"{name}_default_smk.hex")
    if not path.exists():
        raise unittest.SkipTest(f"{path.name} is not built")
    return str(path)


class L65Matrix:
    """The L65's keys and knob. A pressed key pulls its row low only while its
    column is an output and low. The knob sits on P7.4 and P4.6."""

    def __init__(self):
        self.pressed = set()
        self.knob = (1, 1)
        self.driven = {}

    def press(self, col, row):
        self.pressed.add((col, row))

    def release(self, col, row):
        self.pressed.discard((col, row))

    def inject(self, sess):
        cache = {}

        def port(addr):
            if addr not in cache:
                cache[addr] = sess.get_sfr(addr) or 0
            return cache[addr]

        pins = {P5: 0xff, P7: 0xff if self.knob[0] else 0xef}
        for col, row in self.pressed:
            col_port, col_bit = L65_COL_PIN[col]
            if port(PORT_DIR[col_port]) >> col_bit & 1 and not port(col_port) >> col_bit & 1:
                row_port, row_bit = L65_ROW_PIN[row]
                pins[row_port] &= ~(1 << row_bit)
        for addr, level in pins.items():
            if self.driven.get(addr) != level:
                self.driven[addr] = level
                sess.set_pin(addr, level)


class WomierL65Sim(Air60Sim):
    """The Womier L65, or its probe. The simulator has no outside level for P4, so
    the tests write P4's inputs into the port register, which reads back the same."""

    BOARD = "womier-l65"

    def __init__(self, firmware=None, sim=None):
        super().__init__(firmware or board_firmware(self.BOARD), sim)
        self.matrix = L65Matrix()
        self.mode = "cable"

    def set_mode_switch(self, mode):
        """Slide the mode switch. P0.6 low = 2.4G, P0.5 low = Bluetooth. P0 has no outside
        level either, so this goes into the port register too."""
        self.mode = mode
        self.set_latch_bit(P0, 5, mode != "bluetooth")
        self.set_latch_bit(P0, 6, mode != "2.4G")

    def start(self, release_after=None):
        """Boot with the keys in `self.matrix` held. They are let go after
        `release_after` reads of the rescue key. Returns where it ended up:
        "bootloader" or "main"."""
        rescue, main = self._a("rescue_key_down"), self._a("kb_update_switches")
        self.cmd("reset")
        self.cmd("set mem rom 0x%x 0x22" % self._a("delay_us"))   # RET
        self.cmd("set mem rom 0x%x 0x22" % self._a("delay_ms"))   # RET
        wireless = self.sym.get("rf_init")                        # the probe has none
        for addr in filter(None, (rescue, main, BOOTLOADER, wireless)):
            self.brk(addr)
        self.rescue_reads = 0
        for _ in range(100):
            at = self.stopped_at(self.run())
            if at == rescue:
                if self.rescue_reads == release_after:
                    self.matrix.pressed.clear()
                self.rescue_reads += 1
                self.matrix.inject(self)
            elif at in (main, BOOTLOADER):
                self.cmd("delete")
                return "main" if at == main else "bootloader"
            elif at == wireless:
                self.set_mode_switch(self.mode)
                self.set_latch_bit(P4, 7, 1)                      # the module is ready
                self.set_latch_bit(P4, 6, self.matrix.knob[1])    # the knob rests
            else:
                raise AssertionError("stopped at %r" % at)
        raise AssertionError("start-up did not finish")

    def boot(self, usb=True):
        if self.start() != "main":
            raise AssertionError("did not reach the main loop")

    def scan(self, times=3):
        """Run whole matrix scans (two reads for each of the 16 columns) with the keys held."""
        self.brk(self._a("user_matrix_read_rows"))
        for _ in range(32 * times):
            self.run()
            self.matrix.inject(self)
        self.cmd("delete")

    def run_to(self, name, times=1):
        self.brk(self._a(name))
        for _ in range(times):
            self.run()
        self.cmd("delete")

    def set_latch_bit(self, port, bit, level):
        value = self.get_sfr(port)
        self.set_sfr(port, value | 1 << bit if level else value & ~(1 << bit))

    def turn_knob(self, *phases):
        """Step the knob through (P7.4, P4.6) levels, two samples each."""
        for a, b in phases:
            self.run_to("l65_encoder_sample")
            self.matrix.knob = (a, b)
            self.matrix.inject(self)
            self.set_latch_bit(P4, 6, b)
            self.run_to("l65_encoder_sample", 2)

    # --- USB, which VIA changes (src/smk/usb.c) ------------------------------
    REPORT_ID_KEYBOARD = 3
    USBIF1, USBIF2 = 0x92, 0x93
    SETUPIF, OEP0IF = 0x10, 0x10

    def has_via(self):
        return "via_task" in self.sym

    def endpoint_reports(self, ep):
        """Every report the SIE logged on an IN endpoint, as byte lists."""
        return [[int(x, 16) for x in m.split()]
                for m in re.findall(r"\[SIE\] EP%d IN \d+ bytes:((?: [0-9a-f]{2})*)" % ep, self.stderr_text())]

    def ep1_reports(self):
        """The 8-byte keyboard reports. With VIA they go out with report ID 3, which is taken off here."""
        reports = self.endpoint_reports(1)
        if not self.has_via():
            return reports
        return [r[1:] for r in reports if r and r[0] == self.REPORT_ID_KEYBOARD]

    def ep2_reports(self, report_id):
        """Media and system reports with the given ID. With VIA they share endpoint 1 with the keyboard."""
        reports = self.endpoint_reports(1 if self.has_via() else 2)
        return [r for r in reports if r and r[0] == report_id]

    def control_out(self, setup, data=()):
        """A control transfer from the PC: the SETUP packet, then the data in 8-byte packets."""
        self.cmd("set mem xram 0x1100 " + " ".join("0x%02x" % b for b in setup))
        self.set_sfr(self.USBIF1, self.SETUPIF)
        self.run_to("kb_update_switches")
        for i in range(0, len(data), 8):
            self.cmd("set mem xram 0x1100 " + " ".join("0x%02x" % b for b in data[i:i + 8]))
            self.set_sfr(self.USBIF2, self.OEP0IF)
            self.run_to("kb_update_switches")

    def via_send(self, *data):
        """Send one 32-byte raw report to interface 0, as VIA does (SET_REPORT, output, no ID)."""
        packet = (list(data) + [0] * 32)[:32]
        self.control_out([0x21, 0x09, 0x00, 0x02, 0x00, 0x00, 0x20, 0x00], packet)

    def via(self, *data):
        """Send a VIA command and return the keyboard's 32-byte answer, or None."""
        before = len(self.endpoint_reports(2))
        self.via_send(*data)
        for _ in range(10):
            got = self.endpoint_reports(2)
            if len(got) > before:
                return got[before]
            self.run_to("kb_update_switches")
        return None

    def get_rom(self, addr, n):
        vals = []
        for start in range(addr, addr + n, 256):
            end = min(start + 256, addr + n) - 1
            out = self.cmd("dump rom 0x%x 0x%x" % (start, end))
            for line in out.splitlines():
                m = re.match(r"\s*0x[0-9a-fA-F]+\s+((?:[0-9a-fA-F]{2} )+)", line)
                if m:
                    vals += [int(x, 16) for x in m.group(1).split()]
        return vals[:n]

    def set_rom(self, addr, data):
        for i in range(0, len(data), 16):
            self.cmd("set mem rom 0x%x %s" % (addr + i, " ".join("0x%02x" % b for b in data[i:i + 16])))

    def set_word(self, name, value):
        a = self._a(name)
        self.cmd("set mem xram 0x%x 0x%02x 0x%02x" % (a, value & 0xff, value >> 8))

    def wait_ticks(self, n):
        """Let n half-millisecond ticks pass, main loop included."""
        self.run_to("l65_tick", n)
        self.run_to("kb_update_switches", 2)


class WomierL65ProbeSim(WomierL65Sim):
    BOARD = "womier-l65-probe"


class WomierL65WirelessSim(WomierL65Sim):
    """The L65 with its wireless module: collects what goes to the module and sends replies.
    The simulator passes the raw serial bytes through on stderr."""

    UART_RX = 0x1f18
    LENGTHS = {0x01: 6, 0x02: 30, 0x03: 13, 0x06: 6, 0x09: 32, 0x0b: 6, 0x0c: 6, 0x0e: 6, 0xf0: 6}

    def __init__(self, mode="2.4G"):
        self.taken = 0
        self.asleep = False
        super().__init__()
        self.mode = mode
        self.scan_code = read_intel_hex(self.firmware)[self._a("matrix_scan_full")]

    def freeze_keys(self, frozen):
        """Keys only count while scan() answers each row read, so stop the firmware's own
        scans in between: the keys stay as the last scan() left them."""
        self.cmd("set mem rom 0x%x 0x%02x" % (
            self._a("matrix_scan_full"), 0x22 if frozen else self.scan_code))

    def boot(self, usb=True):
        super().boot(usb)
        self.freeze_keys(True)

    def scan(self, times=1):
        self.freeze_keys(False)
        super().scan(times)
        self.freeze_keys(True)                                    # lets the running scan finish
        super().run_to("matrix_task", 2)

    def run_to(self, name, times=1):
        """Stops early, and for good, when the firmware switches the chip off."""
        asleep = self._a("power_enter_powerdown")
        if self.asleep:
            return
        self.brk(self._a(name))
        self.brk(asleep)
        for _ in range(times):
            if self.stopped_at(self.run()) == asleep:
                self.asleep = True
                break
        self.cmd("delete")

    def wake(self):
        """Wake up by a key, without the chip's own power-down."""
        self.cmd("set mem rom 0x%x 0x22" % self._a("power_enter_powerdown"))
        self.asleep = False
        self.brk(self._a("user_sleep_wake"))
        self.run()
        self.cmd("delete")

    def cmd(self, c):
        try:
            return super().cmd(c)
        except TimeoutError:
            raise AssertionError("the firmware hangs: " + self.where()) from None

    def where(self):
        """Where a hanging firmware spends its time, and the registers that could explain it."""
        def talk(line, pause):
            self.sock.sendall(line)
            time.sleep(pause)
            self.sock.settimeout(0.5)
            data = b""
            try:
                while True:
                    data += self.sock.recv(65536)
            except OSError:
                pass
            return data.decode("latin1").replace("\0", "").replace("\r", "")

        code = []
        with open(Path(self.firmware).with_suffix(".map")) as f:
            for line in f:
                m = re.match(r"C:\s+([0-9A-Fa-f]+)\s+(\S+)", line)
                if m:
                    code.append((int(m.group(1), 16), m.group(2)))
        code.sort()
        places = []
        for _ in range(8):
            out = talk(b"stop\n", 0.2) + talk(b"pc\n", 0.1)
            at = [int(x, 16) for x in re.findall(r"0x0*([0-9a-fA-F]{1,4})\b", out)]
            near = [(a, n) for a, n in code if at and a <= at[-1]]
            places.append("%s+%x" % (near[-1][1], at[-1] - near[-1][0]) if near else repr(out[-80:]))
            self.sock.sendall(b"run\n")
            time.sleep(0.05)
        registers = talk(b"stop\n", 0.2) + "".join(
            talk(b"dump sfr 0x%x 0x%x\n" % (a, a), 0.1) for a in (0x81, 0x87, 0xa8, 0xa9, 0xc8, 0xd8, 0xb5, 0xb9))
        self.sock.settimeout(10)
        return "\n".join([", ".join(places), registers[-1500:]])

    def _drain_stderr(self):
        # Serial bytes come without line ends, so do not wait for one.
        for data in iter(lambda: self.proc.stderr.read1(4096), b""):
            with self._serr_lock:
                self.serr.append(data.decode("latin1"))

    def all_messages(self):
        """Every message so far, without its header and its (checked) sum."""
        time.sleep(0.02)                                          # let the last bytes arrive
        raw = re.sub(r"\[SIE\][^\n]*\n", "", self.stderr_text()).encode("latin1")
        at = raw.find(bytes([0x01, 0x09, 0x00, 0x0f]))
        out = []
        while 0 <= at < len(raw):
            size = self.LENGTHS.get(raw[at + 1]) if raw[at] == 1 and at + 1 < len(raw) else None
            if size is None or at + size > len(raw):
                raise AssertionError("bad message: %s" % raw[at:at + 40].hex(" "))
            message = raw[at:at + size]
            if (0x55 - sum(message[:-1])) & 0xff != message[-1]:
                raise AssertionError("bad sum: %s" % message.hex(" "))
            out.append(list(message[1:-1]))
            at += size
        return out

    def messages(self, *commands):
        """The messages since the last call, only those with the given commands if any."""
        everything = self.all_messages()
        new, self.taken = everything[self.taken:], len(everything)
        return [m for m in new if not commands or m[0] in commands]

    def loops(self, times=1):
        self.run_to("rf_task", times)

    def wait_ms(self, ms):
        self.run_to("l65_power_sample", -(-ms // 10))
        self.loops(2)

    def module_sends(self, data, with_sum=True):
        data = list(data)
        if with_sum:
            data.append((0x55 - sum(data)) & 0xff)
        self.loops()
        for byte in data:
            self.cmd("set mem xram 0x%x 0x%02x" % (self.UART_RX, byte))
            self.loops()
        self.loops(2)

    def module_status(self, slot=0, state=3, leds=0, battery=900):
        self.module_sends([0x02, 0x06, 0, leds, slot, state, battery & 0xff, battery >> 8, 0])

    def set_variable(self, name, value, size=1):
        self.cmd("set mem xram 0x%x %s" % (
            self._a(name), " ".join("0x%02x" % b for b in value.to_bytes(size, "little"))))
