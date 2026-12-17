"""Runs jaiabot_driver_tsys01.py against a fake I2C bus carrying a TSYS01."""
import unittest

from driver_harness import PROTO_DIR, Bus, Clock, health, load_driver

# TSYS01 datasheet example calibration and ADC word, by PROM address (k4 at 0xA2 ... k0 at 0xAA)
PROM = {0xA2: 28446, 0xA4: 24926, 0xA6: 36016, 0xA8: 32791, 0xAA: 40781}
ADC = 9378708
RESET = 0x1E
# a reset write plus five PROM reads
INIT_TRANSFERS = 6


class FakeTSYS01:
    """Answers like a TSYS01 at 0x77; the test queues faults."""

    def __init__(self, bus):
        self.number = bus
        self.missing = False
        self.transfers = 0
        self.nack_at = set()
        self.resets = 0

    def nack(self, n):
        """The nth transfer from now gets no ACK."""
        self.nack_at.add(self.transfers + n)

    def _transfer(self):
        self.transfers += 1
        if self.missing:
            raise OSError(121, 'Remote I/O error')
        if self.transfers in self.nack_at:
            raise OSError(5, 'Input/output error')

    def write_byte(self, addr, cmd):
        self._transfer()
        if cmd == RESET:
            self.resets += 1

    def read_word_data(self, addr, reg):
        self._transfer()
        word = PROM[reg]
        return ((word & 0xFF) << 8) | (word >> 8)

    def read_i2c_block_data(self, addr, reg, n):
        self._transfer()
        return [(ADC >> 16) & 0xFF, (ADC >> 8) & 0xFF, ADC & 0xFF]


@unittest.skipUnless(PROTO_DIR, 'JAIABOT_PYTHON_PROTO_DIR is not set (run through ctest)')
class TestTSYS01Driver(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.driver = load_driver('tsys01_temperature_sensor', 'jaiabot_driver_tsys01',
                                 {'tsys01': 'jaiabot::tsys01',
                                  'sim_environment': 'jaiabot::sim_environment'})
        import tsys01
        tsys01.tsys01.sleep = lambda seconds: None
        from jaiabot.messages.python_driver_config_pb2 import TSYS01Driver
        from jaiabot.messages import health_pb2
        from goby.middleware.protobuf import coroner_pb2
        cls.TSYS01Driver = TSYS01Driver
        cls.health_pb2 = health_pb2
        cls.coroner_pb2 = coroner_pb2

        s = tsys01.TSYS01.__new__(tsys01.TSYS01)
        s._k = [PROM[a] for a in (0xAA, 0xA8, 0xA6, 0xA4, 0xA2)]
        s._calculate(ADC)
        cls.expected = s.temperature()

    def setUp(self):
        self.buses = []
        Bus.factory = lambda bus: self.buses.append(FakeTSYS01(bus)) or self.buses[-1]

    def make_app(self, **cfg):
        Clock.t = 1000.0
        self.driver.SingleThreadApplication.cfg = self.TSYS01Driver(**cfg)
        app = self.driver.JaiabotDriverTSYS01()
        self.bus = self.buses[-1] if self.buses else None
        return app

    def test_i2c_bus(self):
        for cfg, expected in [({}, 1), ({'i2c_bus': 0}, 0), ({'i2c_bus': 1}, 1)]:
            with self.subTest(cfg=cfg):
                app = self.make_app(**cfg)
                self.assertEqual(self.bus.number, expected)
                self.assert_publishes(app)

    def step(self, app):
        """One loop at 10 Hz; returns the temperatures it published."""
        before = len(app.published)
        app.loop()
        Clock.t += 0.1
        return [m.temperature for _, m in app.published[before:]]

    def assert_publishes(self, app):
        self.assertEqual(self.step(app), [self.expected])

    def warnings(self, app):
        h = health(app, 'jaiabot_driver_tsys01')
        return h.state, list(h.Extensions[self.health_pb2.jaiabot_thread].warning)

    def assert_healthy(self, app):
        self.assertEqual(self.warnings(app), (self.coroner_pb2.HEALTH__OK, []))

    def assert_not_responding(self, app):
        self.assertEqual(self.warnings(app), (
            self.coroner_pb2.HEALTH__DEGRADED,
            [self.health_pb2.WARNING__NOT_RESPONDING__JAIABOT_TSYS01_TEMPERATURE_SENSOR_DRIVER]))

    def test_start_up_does_not_touch_the_bus(self):
        self.make_app()
        self.assertEqual(self.bus.transfers, 0)

    def test_publishes_each_reading(self):
        app = self.make_app()
        self.assert_publishes(app)
        self.assert_publishes(app)
        self.assertEqual(self.bus.resets, 1)

    def test_nack_skips_the_sample_and_resets_the_sensor(self):
        app = self.make_app()
        self.assert_publishes(app)
        for name, transfer in (('CONVERT', 1), ('ADC read', 2)):
            with self.subTest(name):
                resets = self.bus.resets
                self.bus.nack(transfer)
                with self.assertLogs('jaiabot_driver_tsys01', 'WARNING') as logs:
                    self.assertEqual(self.step(app), [])
                    self.assert_publishes(app)
                self.assertEqual(self.bus.resets, resets + 1)
                self.assertIn('answered again after 1 failed read(s)', logs.output[-1])

    def test_nack_while_initializing(self):
        app = self.make_app()
        for transfer in range(1, INIT_TRANSFERS + 1):
            with self.subTest(transfer=transfer):
                self.bus.nack(transfer)
                self.assertEqual(self.step(app), [])
        self.assert_publishes(app)

    def test_one_dropped_sample_is_not_reported(self):
        app = self.make_app()
        self.assert_publishes(app)
        self.bus.nack(1)
        self.step(app)
        self.assert_healthy(app)

    def test_failures_shorter_than_ten_seconds_are_not_reported(self):
        app = self.make_app()
        self.assert_publishes(app)
        self.bus.missing = True
        with self.assertLogs('jaiabot_driver_tsys01', 'WARNING'):
            for _ in range(50):
                self.step(app)
            self.assert_healthy(app)
            self.bus.missing = False
            self.assert_publishes(app)
        self.assert_healthy(app)

    def test_sustained_failure_reported_then_cleared(self):
        app = self.make_app()
        self.assert_publishes(app)
        self.bus.missing = True
        with self.assertLogs('jaiabot_driver_tsys01', 'WARNING') as logs:
            for _ in range(99):
                self.step(app)
            self.assert_healthy(app)
            self.step(app)
            self.step(app)
            self.assert_not_responding(app)
            self.bus.missing = False
            self.assert_publishes(app)
        self.assert_healthy(app)
        self.assertEqual(sum('not responding' in line for line in logs.output), 1)
        self.assertIn('answered again after 101 failed read(s)', logs.output[-1])
        self.assertIn('101 I2C errors', logs.output[-1])

    def test_limit_set_in_config(self):
        app = self.make_app(not_responding_after_seconds=3)
        self.assert_publishes(app)
        self.bus.missing = True
        with self.assertLogs('jaiabot_driver_tsys01', 'WARNING'):
            for _ in range(29):
                self.step(app)
            self.assert_healthy(app)
            self.step(app)
            self.step(app)
            self.assert_not_responding(app)

    def test_sensor_missing_at_start_up(self):
        app = self.make_app()
        self.bus.missing = True
        for _ in range(101):
            self.assertEqual(self.step(app), [])
        self.assert_not_responding(app)
        self.bus.missing = False
        self.assert_publishes(app)
        self.assert_healthy(app)

    def test_simulation(self):
        from jaiabot.messages.simulator_pb2 import SimEnvironment
        app = self.make_app(simulate=True)
        app._sensor.update(SimEnvironment(temperature=12.5))
        self.assertEqual(self.step(app), [12.5])


if __name__ == '__main__':
    unittest.main()
