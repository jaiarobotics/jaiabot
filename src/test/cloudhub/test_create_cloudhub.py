#!/usr/bin/env python3

"""What create_cloudhub refuses before it creates anything in AWS.

LLDAP holds every email unique, so a bootstrap email that fleet_admin already
has stops the CloudHub's directory setup at first boot, and with it Authelia and
the firewall rules for its sites.
"""

import importlib.util
import io
import logging
import pathlib
import shutil
import sys
import tempfile
import types
import unittest
from unittest import mock

SOURCE_DIR = pathlib.Path(__file__).resolve().parents[3]
SCRIPT = SOURCE_DIR / "src" / "sh" / "fleet" / "jaia-create-cloudhub.py"


class PastTheChecks(Exception):
    pass


def load_script(install_dir):
    """As installed: in bin/, with the generated protobuf package under share/"""
    bin_dir = pathlib.Path(install_dir) / "bin"
    bin_dir.mkdir()
    (pathlib.Path(install_dir) / "share/jaiabot/python/pyjaiaprotobuf/src").mkdir(parents=True)
    script = bin_dir / SCRIPT.name
    shutil.copyfile(SCRIPT, script)

    text_format = types.ModuleType("google.protobuf.text_format")
    fleet_config_pb2 = types.ModuleType("jaiabot.messages.fleet_config_pb2")
    fleet_config_pb2.FleetConfig = object
    protobuf = types.ModuleType("google.protobuf")
    protobuf.text_format = text_format
    messages = types.ModuleType("jaiabot.messages")
    messages.fleet_config_pb2 = fleet_config_pb2
    stubs = {
        "google": types.ModuleType("google"),
        "google.protobuf": protobuf,
        "google.protobuf.text_format": text_format,
        "jaiabot": types.ModuleType("jaiabot"),
        "jaiabot.messages": messages,
        "jaiabot.messages.fleet_config_pb2": fleet_config_pb2,
    }
    with mock.patch.dict(sys.modules, stubs), mock.patch.object(sys, "path", list(sys.path)):
        spec = importlib.util.spec_from_file_location("jaia_create_cloudhub", script)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    return module


def fleet_config(admin_email):
    return types.SimpleNamespace(fleet=4000, hubs=[30], customer="test",
                                 cloudhub=types.SimpleNamespace(admin_email=admin_email, data_bucket=""))


class BootstrapEmailTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.install_dir = tempfile.mkdtemp()
        cls.tool = load_script(cls.install_dir)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.install_dir)

    def run_main(self, bootstrap_email, admin_email):
        """main() ends in an exception either way: the exit, or the first external call"""
        argv = ["jaia-create-cloudhub.py", "fleet.cfg", "--bootstrap-email", bootstrap_email,
                "--jaiabot-dir", str(SOURCE_DIR)]
        root = logging.getLogger()
        level = root.level
        stderr = io.StringIO()
        try:
            with mock.patch.object(sys, "argv", argv), \
                 mock.patch.object(sys, "stderr", stderr), \
                 mock.patch.object(root, "handlers", []), \
                 mock.patch.object(self.tool, "read_fleet_from_textproto", return_value=fleet_config(admin_email)), \
                 mock.patch.object(self.tool.subprocess, "run", side_effect=PastTheChecks), \
                 mock.patch.object(self.tool.subprocess, "Popen", side_effect=PastTheChecks):
                self.tool.main()
        except (SystemExit, PastTheChecks) as e:
            return e, stderr.getvalue()
        finally:
            root.setLevel(level)
        self.fail("main() returned")

    def test_the_admin_email_is_refused(self):
        exited, stderr = self.run_main("nick.marshall@jaia.tech", "nick.marshall@jaia.tech")
        self.assertIsInstance(exited, SystemExit)
        self.assertEqual(exited.code, 1)
        self.assertIn("cloudhub.admin_email", stderr)

    def test_the_admin_email_is_refused_in_any_case(self):
        """LLDAP compares emails lowercased"""
        exited, _ = self.run_main("Nick.Marshall@Jaia.tech", "nick.marshall@jaia.tech")
        self.assertIsInstance(exited, SystemExit)
        self.assertEqual(exited.code, 1)

    def test_another_address_gets_past_the_check(self):
        stopped, _ = self.run_main("matt.ferro@jaia.tech", "nick.marshall@jaia.tech")
        self.assertIsInstance(stopped, PastTheChecks)

    def test_support_is_still_refused(self):
        exited, stderr = self.run_main("support@jaia.tech", "nick.marshall@jaia.tech")
        self.assertIsInstance(exited, SystemExit)
        self.assertIn("jaia_support", stderr)


if __name__ == "__main__":
    unittest.main()
