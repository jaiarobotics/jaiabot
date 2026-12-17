"""Runs jaiabot_driver_salinity.py against a fake I2C bus carrying an Atlas Scientific EC-OEM."""
import unittest

from driver_harness import PROTO_DIR, Bus, Clock, health, load_driver

ACTIVE_HIBERNATE = 0x06
NEW_READING = 0x07
SALINITY = 0x20


class FakeECOEM:
    """Answers like an EC-OEM at 0x64; the test queues faults."""

    def __init__(self, bus):
        self.nack_next = 0
        self.wakes = 0
        self.salinity = 3512  # hundredths of PSU

    def _transfer(self):
        if self.nack_next:
            self.nack_next -= 1
            raise OSError(121, 'Remote I/O error')

    def write_byte_data(self, addr, reg, value):
        self._transfer()
        if reg == ACTIVE_HIBERNATE and value == 1:
            self.wakes += 1

    def read_byte_data(self, addr, reg):
        self._transfer()
        return 1 if reg == NEW_READING else 0

    def read_i2c_block_data(self, addr, reg, n):
        self._transfer()
        return list((self.salinity if reg == SALINITY else 0).to_bytes(4, 'big', signed=True))


@unittest.skipUnless(PROTO_DIR, 'JAIABOT_PYTHON_PROTO_DIR is not set (run through ctest)')
class TestSalinityDriver(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.driver = load_driver('atlas_scientific_ezo_ec', 'jaiabot_driver_salinity',
                                 {'raw_salinity': 'jaiabot::raw_salinity',
                                  'sim_environment': 'jaiabot::sim_environment'})
        from jaiabot.messages.python_driver_config_pb2 import SalinityDriver
        from jaiabot.messages import health_pb2
        from goby.middleware.protobuf import coroner_pb2
        cls.SalinityDriver = SalinityDriver
        cls.health_pb2 = health_pb2
        cls.coroner_pb2 = coroner_pb2

    def setUp(self):
        self.make_app()

    def make_app(self, **cfg):
        self.buses = []
        Bus.factory = lambda bus: self.buses.append(FakeECOEM(bus)) or self.buses[-1]
        Clock.t = 1000.0
        self.driver.SingleThreadApplication.cfg = self.SalinityDriver(**cfg)
        self.app = self.driver.JaiabotDriverSalinity()
        self.bus = self.buses[-1]

    def step(self):
        before = len(self.app.published)
        self.app.loop()
        Clock.t += 0.1
        return [m.salinity_raw for _, m in self.app.published[before:]]

    def warnings(self):
        h = health(self.app, 'jaiabot_driver_salinity')
        return h.state, list(h.Extensions[self.health_pb2.jaiabot_thread].warning)

    def assert_healthy(self):
        self.assertEqual(self.warnings(), (self.coroner_pb2.HEALTH__OK, []))

    def assert_not_responding(self):
        self.assertEqual(self.warnings(), (
            self.coroner_pb2.HEALTH__DEGRADED,
            [self.health_pb2.WARNING__NOT_RESPONDING__JAIABOT_ATLAS_SCIENTIFIC_EZO_EC_DRIVER]))

    def fail_for(self, steps):
        self.bus.nack_next = steps
        for _ in range(steps):
            self.assertEqual(self.step(), [])

    def test_one_failed_read_is_not_reported(self):
        self.assertEqual(self.step(), [35.12])
        with self.assertLogs('jaiabot_driver_salinity', 'WARNING'):
            self.fail_for(1)
            self.assert_healthy()

    def test_failures_shorter_than_ten_seconds_are_not_reported(self):
        self.assertEqual(self.step(), [35.12])
        with self.assertLogs('jaiabot_driver_salinity', 'WARNING'):
            self.fail_for(99)
            self.assert_healthy()
            self.assertEqual(self.step(), [35.12])
        self.assert_healthy()

    def test_sustained_failure_reported_then_cleared(self):
        self.assertEqual(self.step(), [35.12])
        with self.assertLogs('jaiabot_driver_salinity', 'WARNING') as logs:
            self.fail_for(101)
            self.assert_not_responding()
            self.assertEqual(self.step(), [35.12])
        self.assert_healthy()
        self.assertIn('answered again after 101 failed read(s)', logs.output[-1])

    def test_limit_set_in_config(self):
        self.make_app(not_responding_after_seconds=3)
        self.assertEqual(self.step(), [35.12])
        with self.assertLogs('jaiabot_driver_salinity', 'WARNING'):
            self.fail_for(29)
            self.assert_healthy()
            self.fail_for(2)
            self.assert_not_responding()

    def test_errors_counted_and_board_woken_again(self):
        self.assertEqual(self.step(), [35.12])
        self.assertEqual(self.bus.wakes, 1)

        with self.assertLogs('jaiabot_driver_salinity', 'WARNING') as logs:
            for _ in range(3):
                self.bus.nack_next = 1
                self.assertEqual(self.step(), [])
            self.assertEqual(self.step(), [35.12])
            self.bus.nack_next = 1
            self.step()
            self.step()

        self.assertEqual(self.bus.wakes, 3)
        self.assertEqual(len(logs.output), 4)
        self.assertIn('answered again after 3 failed read(s); 3 I2C errors', logs.output[1])
        self.assertIn('answered again after 1 failed read(s); 4 I2C errors', logs.output[3])


if __name__ == '__main__':
    unittest.main()
