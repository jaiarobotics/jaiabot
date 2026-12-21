#!/usr/bin/env python3

"""Every Goby application must be handed a configuration it can parse.

bot.py and hub.py build each application's configuration by text
substitution, so a value that is not in the application's schema is only
found when the application refuses to start. These tests run the generators
for every application and check the values they substitute.
"""

import re
import subprocess
import sys
import unittest

import gen_harness

# goby.util.protobuf.GLogConfig.Verbosity
GLOG_VERBOSITIES = {"QUIET", "WARN", "VERBOSE", "DEBUG1", "DEBUG2", "DEBUG3"}

HEALTH_CONFIG_PROTO = gen_harness.SOURCE_DIR / "src" / "bin" / "health" / "config.proto"

# bot.py does not supply the macros of this template
UNGENERATED_TEMPLATES = {"frontseat"}


def templated_apps(node_type):
    """The Goby apps bot.py or hub.py has a configuration template for."""
    templates = list(gen_harness.TEMPLATES_DIR.glob("*.pb.cfg.in"))
    templates += (gen_harness.TEMPLATES_DIR / node_type).glob("*.pb.cfg.in")
    apps = {path.name[:-len(".pb.cfg.in")] for path in templates
            if "$app_block" in path.read_text()}
    return sorted(apps - UNGENERATED_TEMPLATES)


def glog_verbosities(config):
    return re.findall(r"(?:tty_)?verbosity: (\S+)", config)


class AppConfigTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.gen = gen_harness.GenEnv()
        cls.addClassCleanup(cls.gen.cleanup)

    def assert_valid_verbosities(self, result, description):
        self.assertEqual(result.returncode, 0, description + "\n" + result.stderr)
        verbosities = glog_verbosities(result.stdout)
        self.assertTrue(verbosities, description + " has no glog_config")
        for verbosity in verbosities:
            self.assertIn(verbosity, GLOG_VERBOSITIES, description)

    def test_every_templated_app_has_valid_verbosities(self):
        node_ids = {"bot": dict(jaia_bot_id=3), "hub": dict(jaia_hub_id=1)}
        for node_type, node_id in node_ids.items():
            for mode in ("runtime", "simulation"):
                for app in templated_apps(node_type):
                    with self.subTest(node_type=node_type, mode=mode, app=app):
                        result = self.gen.app_config(node_type, app, jaia_mode=mode,
                                                     jaia_comms_mode="wifi", jaia_fleet_id=7,
                                                     **node_id)
                        self.assert_valid_verbosities(result, f"{node_type}.py {app} ({mode})")

    def test_every_app_systemd_configures_has_valid_verbosities(self):
        for node, units in gen_harness.all_units(self.gen).items():
            # every unit of a node carries the same environment
            configured = dict()
            for unit in units.values():
                for generator_and_app in gen_harness.apps_configured_by(unit):
                    configured[generator_and_app] = gen_harness.jaia_environment(unit)
            self.assertTrue(configured, node)
            for (node_type, app), environment in configured.items():
                with self.subTest(node=node, app=app):
                    result = self.gen.app_config(node_type, app, **environment)
                    self.assert_valid_verbosities(result, f"{app} on {node}")

    def test_app_missing_from_verbosities_logs_warnings(self):
        for mode in ("runtime", "simulation"):
            with self.subTest(mode=mode):
                result = subprocess.run(
                    [sys.executable, "-c",
                     "import common, common.sim; print(common.app_block(dict(), '/log'))",
                     "unlisted_app"],
                    cwd=gen_harness.GEN_DIR, capture_output=True, text=True,
                    env=dict(self.gen.env, jaia_log_dir=self.gen.log_dir, jaia_mode=mode,
                             jaia_comms_mode="wifi"))
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(glog_verbosities(result.stdout), ["WARN", "WARN"])

    def test_explicit_verbosities_are_kept(self):
        result = self.gen.app_config("bot", "jaiabot_imu_test", jaia_mode="runtime",
                                     jaia_comms_mode="wifi", jaia_fleet_id=7, jaia_bot_id=3)
        self.assertEqual(result.returncode, 0, result.stderr)
        # log: QUIET writes no file_log at all
        self.assertEqual(glog_verbosities(result.stdout), ["VERBOSE"])

    def test_pam_issue_is_only_reported(self):
        """The PAM's reset line is also the IMU's, so jaiabot_health must not
        be told to act on a PAM issue, by bot.py or by its own default."""
        result = self.gen.app_config("bot", "jaiabot_health", jaia_mode="runtime",
                                     jaia_comms_mode="wifi", jaia_fleet_id=7, jaia_bot_id=3,
                                     jaia_bot_type="PAM")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(re.findall(r"pam_issue_solution: (\w+)", result.stdout), ["REPORT_PAM"])
        self.assertEqual(re.findall(r"pam_issue_solution = \d+\s*\[default = (\w+)\]",
                                    HEALTH_CONFIG_PROTO.read_text()),
                         ["REPORT_PAM"])


if __name__ == "__main__":
    unittest.main()
