#!/usr/bin/env python3

import importlib.util
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src"))

from pyjaia.log_names import InvalidLogName, validate_log_name

HAVE_STORE_DEPENDENCIES = all(importlib.util.find_spec(m) is not None
                              for m in ("h5py", "numpy", "dataclasses_json", "jaiabot"))

LOG_1 = "bot1_fleet2_20240101T000000"
LOG_2 = "bot2_fleet2_20240101T000000"

INVALID_NAMES = ["", ".", "..", "../x", "x/../../etc/passwd", "/etc/passwd", "a/b", "a\\b", "*", "bot*",
                 "b?t", "[ab]", "nul\0byte", ".hidden", f"{LOG_1}/..", None, [LOG_1]]


class TestValidateLogName(unittest.TestCase):
    def test_invalid_names_refused(self):
        for name in INVALID_NAMES:
            with self.assertRaises(InvalidLogName, msg=repr(name)):
                validate_log_name(name)

    def test_log_names_accepted(self):
        for name in [LOG_1, "bot10_fleet30_20261203T235959", "log.with.dots"]:
            self.assertEqual(validate_log_name(name), name)

    def test_invalid_log_name_is_value_error(self):
        self.assertTrue(issubclass(InvalidLogName, ValueError))


@unittest.skipUnless(HAVE_STORE_DEPENDENCIES, "h5py, numpy, dataclasses_json or the jaiabot messages are not installed")
class TestJaialogStore(unittest.TestCase):
    def setUp(self):
        from pyjaia import jaialog_store
        self.jaialog_store = jaialog_store

        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        # glob metacharacters in the directory itself must not widen a delete
        self.log_dir = os.path.join(self.tmp.name, "logs[1]")
        self.store = jaialog_store.JaialogStore(self.log_dir)

        self.files = [f"{LOG_1}.goby", f"{LOG_1}.ubx", f"{LOG_2}.goby", "other.txt"]
        for filename in self.files:
            with open(os.path.join(self.log_dir, filename), "w") as f:
                f.write("x")
        with open(os.path.join(self.tmp.name, "outside.goby"), "w") as f:
            f.write("x")

    def remaining(self):
        return sorted(os.listdir(self.log_dir))

    def test_logs_listed(self):
        self.assertEqual(sorted(log.filename for log in self.store.getLogs().logs), [LOG_1, LOG_2])

    def test_delete_log(self):
        self.store.deleteLog(LOG_1)
        self.assertEqual(self.remaining(), sorted([f"{LOG_2}.goby", "other.txt"]))

    def test_delete_wildcards_refused(self):
        for name in ["*", "bot*", f"{LOG_1[:-1]}?", "[bo]*"]:
            with self.assertRaises(InvalidLogName, msg=name):
                self.store.deleteLog(name)
        self.assertEqual(self.remaining(), sorted(self.files))

    def test_delete_traversal_refused(self):
        for name in ["../outside", "..", f"../logs[1]/{LOG_1}"]:
            with self.assertRaises(InvalidLogName, msg=name):
                self.store.deleteLog(name)
        self.assertTrue(os.path.exists(os.path.join(self.tmp.name, "outside.goby")))
        self.assertEqual(self.remaining(), sorted(self.files))

    def test_delete_unlisted_refused(self):
        with self.assertRaises(FileNotFoundError):
            self.store.deleteLog("other")
        self.assertEqual(self.remaining(), sorted(self.files))

    def test_paths_stay_in_log_dir(self):
        self.assertEqual(self.store.fullPathForLog(LOG_1), f"{self.log_dir}/{LOG_1}.h5")
        for name in INVALID_NAMES:
            with self.assertRaises(InvalidLogName, msg=repr(name)):
                self.store.fullPathForLog(name)

    def test_readers_refuse_invalid_names(self):
        readers = [
            lambda names: self.store.getFields(names),
            lambda names: self.store.getAllSeriesDescriptors(names),
            lambda names: self.store.getSeries(names, ["path"]),
            lambda names: self.store.getObjects(names, "path"),
            lambda names: self.store.getMap(names),
            lambda names: self.store.getTaskPacketDicts(names),
            lambda names: self.store.getCommands(names),
            lambda names: self.store.getActiveGoals(names),
            lambda names: self.store.getTaskPacketsJSON(names),
            lambda names: self.store.getH5File(names[0]),
            lambda names: self.store.getMOOSMessages(names),
        ]
        for read in readers:
            for name in ["../outside", "/etc/passwd", "*"]:
                with self.assertRaises(InvalidLogName, msg=name):
                    read([name])

    def test_convert_refuses_invalid_names(self):
        with mock.patch.object(self.store.log_conversion_manager, "addLogName") as add_log_name:
            with self.assertRaises(InvalidLogName):
                self.store.convertIfNeeded(["../outside"])
        add_log_name.assert_not_called()

    def test_ubx_refuses_invalid_names(self):
        with mock.patch.object(self.jaialog_store.subprocess, "run") as run:
            with self.assertRaises(InvalidLogName):
                self.store.getUBXFile(["../outside"])
        run.assert_not_called()

    def test_moos_messages_read_from_log_dir(self):
        with mock.patch.object(self.jaialog_store, "get_moos_messages", return_value="csv") as get_moos_messages:
            self.assertEqual(self.store.getMOOSMessages([LOG_1, LOG_2], 1, 2), "csv")
        get_moos_messages.assert_called_once_with(
            [f"{self.log_dir}/{LOG_1}.h5", f"{self.log_dir}/{LOG_2}.h5"], 1, 2)


if __name__ == "__main__":
    unittest.main()
