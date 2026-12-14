#!/usr/bin/env python3

"""The units systemd.py writes for the nodes in gen_harness.NODES."""

import unittest

import gen_harness


class SystemdUnitsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.gen = gen_harness.GenEnv()
        cls.addClassCleanup(cls.gen.cleanup)
        cls.units = gen_harness.all_units(cls.gen)

    def test_no_node_has_a_pam_reset_unit(self):
        """The PAM's reset line is also the IMU's, so nothing may pulse it
        for a PAM issue."""
        for node, units in self.units.items():
            with self.subTest(node=node):
                self.assertEqual([name for name in units if "pam_reset" in name], [])


if __name__ == "__main__":
    unittest.main()
