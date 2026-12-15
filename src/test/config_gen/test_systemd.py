#!/usr/bin/env python3

"""The units systemd.py writes for the nodes in gen_harness.NODES."""

import os
import re
import unittest

import gen_harness

SYSTEMD_TEMPLATES_DIR = gen_harness.TEMPLATES_DIR / "systemd"

PYTHON_EXEC_START = re.compile(r"^ExecStart=\S+/venv/bin/python3 (\S+)", re.MULTILINE)


class SystemdUnitsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.gen = gen_harness.GenEnv()
        cls.addClassCleanup(cls.gen.cleanup)
        cls.units = gen_harness.all_units(cls.gen)

    def test_python_services_log_under_their_own_name(self):
        """journald names a service after its executable, which for every
        Python service is python3."""
        python_units = set()
        for node, units in self.units.items():
            for name, unit in units.items():
                script = PYTHON_EXEC_START.search(unit)
                if not script:
                    continue
                python_units.add(name)
                with self.subTest(node=node, unit=name):
                    app_name = os.path.basename(script.group(1))[:-len(".py")]
                    self.assertEqual(gen_harness.unit_settings(unit, "SyslogIdentifier"),
                                     [app_name])
        self.assertLessEqual({"jaiabot_driver_imu_py.service",
                              "jaiabot_rpm_py.service",
                              "jaia_firm_arduino_spi_gpio_pin_py.service",
                              "jaia_firm_hub-button-trigger_py.service",
                              "jaiabot_data_vision.service"}, python_units)

    def test_every_python_unit_template_sets_the_syslog_identifier(self):
        for template in sorted(SYSTEMD_TEMPLATES_DIR.glob("*.service.in")):
            text = template.read_text()
            if PYTHON_EXEC_START.search(text):
                with self.subTest(template=template.name):
                    self.assertEqual(gen_harness.unit_settings(text, "SyslogIdentifier"),
                                     ["$app_name"])

    def test_no_node_has_a_pam_reset_unit(self):
        """The PAM's reset line is also the IMU's, so nothing may pulse it
        for a PAM issue."""
        for node, units in self.units.items():
            with self.subTest(node=node):
                self.assertEqual([name for name in units if "pam_reset" in name], [])

    def test_units_written_elsewhere_change_nothing_on_this_system(self):
        """systemctl and a2ensite act on the system's own systemd and Apache,
        which do not read the directories the units were written to."""
        self.assertIn("jcc.conf", self.units["hub"])
        self.assertEqual(self.gen.system_calls(), [])


if __name__ == "__main__":
    unittest.main()
