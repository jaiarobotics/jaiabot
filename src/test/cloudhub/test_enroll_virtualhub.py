#!/usr/bin/env python3
"""The root step enroll-virtualhub.sh runs on a CI VirtualHub, run with stub commands on
PATH. It writes the VirtualHub's WireGuard private key into the CloudHub's config, so the
key must reach only that root-only file: never a command line, where any local user can
read it from ps, nor the staging file."""

import base64
import json
import os
import pathlib
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parents[3] / "rootfs" / "cloud" / "aws" / "circleci" / "enroll-virtualhub.sh"
PROFILE = "wg_jaia_ch7"

RECORD = """#!{python}
import json, os, sys
with open(os.path.join(os.environ["STUB_DIR"], "argv.jsonl"), "a") as f:
    f.write(json.dumps([os.path.basename(sys.argv[0])] + sys.argv[1:]) + "\\n")
"""
PASS_THROUGH = RECORD + "os.execv({real!r}, [{real!r}] + sys.argv[1:])\n"
PASS_THROUGH_COMMANDS = ["awk", "sed", "grep", "cat", "rm", "cp", "mv", "install", "tee", "head", "tail",
                         "cut", "tr", "printf", "echo", "env", "chmod", "dd"]

CONF = """[Interface]
PrivateKey = PLACEHOLDER
Address = fd0f:77ac:4fdf:7::1/128

[Peer]
PublicKey = c2VydmVyIGtleSBzZXJ2ZXIga2V5IHNlcnZlciBrZXk=
AllowedIPs = fd0f:77ac:4fdf:7::/64
Endpoint = [fd00::1]:51821
"""


def hub_step():
    text = SCRIPT.read_text()
    start = text.index("<<'HUB'\n") + len("<<'HUB'\n")
    return text[start:text.index("\nHUB\n", start)]


class EnrollVirtualHubTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = self._tmp.name
        self.bin = os.path.join(self.dir, "bin")
        self.wireguard = os.path.join(self.dir, "etc", "wireguard")
        os.makedirs(self.bin)
        os.makedirs(self.wireguard)

        stubs = {"systemctl": RECORD.format(python=sys.executable)}
        for name in PASS_THROUGH_COMMANDS:
            real = shutil.which(name)
            if real:
                stubs[name] = PASS_THROUGH.format(python=sys.executable, real=real)
        for name, body in stubs.items():
            path = os.path.join(self.bin, name)
            pathlib.Path(path).write_text(body)
            os.chmod(path, 0o755)

        self.key = base64.b64encode(os.urandom(32)).decode()
        pathlib.Path(self.wireguard, "privatekey").write_text(self.key + "\n")
        self.staging = os.path.join(self.dir, "tmp.staging")
        self.step = hub_step().replace("/etc/wireguard", self.wireguard)

    def run_step(self, conf):
        pathlib.Path(self.staging).write_text(conf)
        env = dict(os.environ, PATH=self.bin + os.pathsep + os.environ["PATH"], STUB_DIR=self.dir)
        return subprocess.run(["bash", "-s", "--", PROFILE, self.staging], input=self.step, env=env,
                              capture_output=True, text=True, timeout=60)

    def calls(self):
        path = pathlib.Path(self.dir, "argv.jsonl")
        return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []

    def installed(self):
        return pathlib.Path(self.wireguard, PROFILE + ".conf")

    def assert_key_on_no_command_line(self):
        self.assertTrue(self.calls())
        for call in self.calls():
            self.assertFalse(any(self.key in arg for arg in call), call)

    def test_key_reaches_only_the_root_only_config(self):
        result = self.run_step(CONF)
        self.assertEqual(result.returncode, 0, result.stderr)

        lines = self.installed().read_text().splitlines()
        self.assertEqual([l for l in lines if l.startswith("PrivateKey")], ["PrivateKey = " + self.key])
        self.assertEqual([l for l in lines if not l.startswith("PrivateKey")],
                         [l for l in CONF.splitlines() if not l.startswith("PrivateKey")])
        self.assertEqual(stat.S_IMODE(self.installed().stat().st_mode), 0o600)
        self.assertFalse(os.path.exists(self.staging))
        self.assertIn(["systemctl", "enable", "--now", "wg-quick@" + PROFILE], self.calls())
        self.assert_key_on_no_command_line()

    def test_a_config_without_exactly_one_private_key_line_is_refused(self):
        for name, conf in {"none": CONF.replace("PrivateKey = PLACEHOLDER\n", ""),
                           "two": CONF.replace("[Peer]", "PrivateKey = other\n[Peer]")}.items():
            with self.subTest(name):
                pathlib.Path(self.dir, "argv.jsonl").unlink(missing_ok=True)
                result = self.run_step(conf)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(self.installed().exists())
                self.assertFalse(os.path.exists(self.staging))
                self.assertFalse([c for c in self.calls() if c[0] == "systemctl"])


if __name__ == "__main__":
    unittest.main()
