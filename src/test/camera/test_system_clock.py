#!/usr/bin/env python3

import os
import sys
import unittest
from datetime import datetime
from unittest import mock

SOURCE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
sys.path.insert(0, os.path.join(SOURCE_DIR, "src", "python", "camera"))

import system_clock


class TestParseCtime(unittest.TestCase):
    def test_accepts_ctime_output(self):
        self.assertEqual(system_clock.parse_ctime("Wed Jun  3 21:49:08 2026\n"),
                         datetime(2026, 6, 3, 21, 49, 8))
        self.assertEqual(system_clock.parse_ctime("Sat Dec 12 01:02:03 2026"),
                         datetime(2026, 12, 12, 1, 2, 3))

    def test_rejects_anything_else(self):
        for value in [
            "",
            "$(touch /tmp/pwned)",
            'Wed Jun  3 21:49:08 2026"; reboot; "',
            "Wed Jun  3 21:49:08 2026\n$(reboot)",
            "Wed Jun  3 21:49:08 2026\n\n",
            "Wed Jun 3 21:49:08 2026",
            "Wed  Jun  3 21:49:08 2026",
            "Wed\tJun  3 21:49:08 2026",
            "Wed Feb 30 21:49:08 2026",
            "Wed Jun  3 25:49:08 2026",
            "2026-06-03 21:49:08",
            "next tuesday",
        ]:
            with self.subTest(value=value):
                self.assertIsNone(system_clock.parse_ctime(value))


class TestSetSystemTime(unittest.TestCase):
    def test_runs_date_without_shell(self):
        with mock.patch.object(system_clock.subprocess, "run") as run:
            system_clock.set_system_time(datetime(2026, 6, 3, 21, 49, 8))
        run.assert_called_once_with(["date", "--set", "2026-06-03 21:49:08"], check=True)


if __name__ == "__main__":
    unittest.main()
