#!/usr/bin/env python3
"""jaia-wifi-chip-watchdog.py resets the Wi-Fi chip once per brcmfmac halt, within its limits."""

import importlib.util
import pathlib
import tempfile
import unittest

SOURCE_DIR = pathlib.Path(__file__).resolve().parents[3]
SCRIPT = SOURCE_DIR / "src" / "sh" / "system" / "jaia-wifi-chip-watchdog.py"

spec = importlib.util.spec_from_file_location("wifi_chip_watchdog", SCRIPT)
watchdog_module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(watchdog_module)
Watchdog = watchdog_module.Watchdog

SECOND = 1_000_000


def halt(timestamp_us):
    # as logged on bot2-fleet8 on 2026-12-09
    return (f"3,129554,{timestamp_us},-;brcmfmac: brcmf_sdio_dpc: failed backplane access "
            "over SDIO, halting operation\n").encode()


def other(timestamp_us):
    return f"4,129555,{timestamp_us},-;brcmfmac: brcmf_sdio_txfail: sdio error\n".encode()


class ParseKmsgRecord(unittest.TestCase):
    def test_reads_timestamp_and_first_line(self):
        record = b"6,17,4834716552,-;wlan0: link up\n SUBSYSTEM=net\n DEVICE=n3\n"
        self.assertEqual(watchdog_module.parse_kmsg_record(record), (4834716552, b"wlan0: link up"))

    def test_malformed_record(self):
        self.assertIsNone(watchdog_module.parse_kmsg_record(b"no header here"))
        self.assertIsNone(watchdog_module.parse_kmsg_record(b"6,17,notanumber,-;text\n"))


class ShouldReset(unittest.TestCase):
    def test_halt_resets(self):
        self.assertTrue(Watchdog(3, 120).should_reset(halt(10 * SECOND), 11 * SECOND))

    def test_other_messages_do_not(self):
        self.assertFalse(Watchdog(3, 120).should_reset(other(10 * SECOND), 11 * SECOND))

    def test_halts_logged_during_the_last_reset_are_ignored(self):
        watchdog = Watchdog(3, 120)
        watchdog.reset_done(20 * SECOND)
        self.assertFalse(watchdog.should_reset(halt(15 * SECOND), 500 * SECOND))

    def test_halt_soon_after_a_reset_waits_for_the_interval(self):
        watchdog = Watchdog(3, 120)
        watchdog.reset_done(20 * SECOND)
        self.assertFalse(watchdog.should_reset(halt(30 * SECOND), 30 * SECOND))
        self.assertTrue(watchdog.should_reset(halt(141 * SECOND), 141 * SECOND))

    def test_stops_after_max_resets(self):
        watchdog = Watchdog(2, 120)
        watchdog.reset_done(20 * SECOND)
        watchdog.reset_done(200 * SECOND)
        self.assertFalse(watchdog.should_reset(halt(500 * SECOND), 500 * SECOND))
        self.assertTrue(watchdog.gave_up)

    def test_restart_continues_from_the_marker(self):
        with tempfile.TemporaryDirectory() as d:
            marker = f"{d}/jaiabot/wifi_chip_reset"
            self.assertEqual(watchdog_module.read_marker(marker), (0, 0))
            watchdog_module.append_marker(marker, 20 * SECOND, "rejoined")

            watchdog = Watchdog(3, 120, *watchdog_module.read_marker(marker))
            self.assertEqual(watchdog.resets, 1)
            self.assertFalse(watchdog.should_reset(halt(15 * SECOND), 500 * SECOND))
            self.assertTrue(watchdog.should_reset(halt(400 * SECOND), 500 * SECOND))


if __name__ == "__main__":
    unittest.main()
