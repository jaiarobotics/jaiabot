"""Runs jaiabot_driver_tsys01.py against a fake I2C bus carrying a TSYS01."""
import unittest

from driver_harness import PROTO_DIR, Bus, Clock, health, load_driver

# TSYS01 datasheet example calibration, by PROM address (k4 at 0xA2 ... k0 at 0xAA)
PROM = {0xA2: 28446, 0xA4: 24926, 0xA6: 36016, 0xA8: 32791, 0xAA: 40781}
RESET = 0x1E

# words the fleet 78 tank test read back with the motor running
TANK_WORDS = [0, 0xFE7FE0, 0x4BFFFF, 0x9FFFFF, 0x93FFFF]

WATER_C = 18.0


class FakeTSYS01:
    """Answers like a TSYS01 at 0x77; the test sets the next ADC word and queues faults."""

    def __init__(self, bus):
        self.adc = 0
        self.missing = False
        self.transfers = 0
        self.nack_at = set()
        self.corrupt_prom_reads = 0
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
        if self.corrupt_prom_reads:
            self.corrupt_prom_reads -= 1
            word |= 0x00FF
        return ((word & 0xFF) << 8) | (word >> 8)

    def read_i2c_block_data(self, addr, reg, n):
        self._transfer()
        return [(self.adc >> 16) & 0xFF, (self.adc >> 8) & 0xFF, self.adc & 0xFF]


@unittest.skipUnless(PROTO_DIR, 'JAIABOT_PYTHON_PROTO_DIR is not set (run through ctest)')
class TestTSYS01Driver(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.driver = load_driver('tsys01_temperature_sensor', 'jaiabot_driver_tsys01',
                                 {'tsys01': 'jaiabot::tsys01',
                                  'sim_environment': 'jaiabot::sim_environment'})
        import tsys01
        tsys01.tsys01.sleep = lambda seconds: None
        cls.tsys01 = tsys01
        from jaiabot.messages.python_driver_config_pb2 import TSYS01Driver
        from jaiabot.messages import health_pb2
        from goby.middleware.protobuf import coroner_pb2
        cls.TSYS01Driver = TSYS01Driver
        cls.health_pb2 = health_pb2
        cls.coroner_pb2 = coroner_pb2

    def setUp(self):
        self.buses = []
        Bus.factory = lambda bus: self.buses.append(FakeTSYS01(bus)) or self.buses[-1]

    def make_app(self, **cfg):
        Clock.t = 1000.0
        self.driver.SingleThreadApplication.cfg = self.TSYS01Driver(**cfg)
        app = self.driver.JaiabotDriverTSYS01()
        self.bus = self.buses[-1] if self.buses else None
        return app

    def temperature(self, adc):
        """What the library computes for this ADC word."""
        s = self.tsys01.TSYS01.__new__(self.tsys01.TSYS01)
        s._k = [PROM[a] for a in (0xAA, 0xA8, 0xA6, 0xA4, 0xA2)]
        s._calculate(adc)
        return s.temperature()

    def adc_for(self, celsius):
        lo, hi = 0x400000, 0xC00000
        while hi - lo > 1:
            mid = (lo + hi) // 2
            lo, hi = (mid, hi) if self.temperature(mid) < celsius else (lo, mid)
        return hi

    def step(self, app, adc=None):
        """One loop at 10 Hz; returns the temperatures it published."""
        if adc is not None:
            self.bus.adc = adc
        before = len(app.published)
        app.loop()
        Clock.t += 0.1
        return [m.temperature for _, m in app.published[before:]]

    def settled_app(self):
        app = self.make_app()
        water = self.adc_for(WATER_C)
        self.step(app, water)
        self.assertEqual(len(self.step(app, water)), 1)
        return app, water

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
        self.assertEqual(self.bus.resets, 0)

    def test_first_reading_published_once_the_next_agrees(self):
        app = self.make_app()
        water = self.adc_for(WATER_C)
        self.assertEqual(self.step(app, water), [])
        [published] = self.step(app, water)
        self.assertAlmostEqual(published, WATER_C, places=2)

    def test_nack_skips_the_sample_and_resets_the_sensor(self):
        app, _ = self.settled_app()
        for name, transfer in (('CONVERT', 1), ('ADC read', 2)):
            with self.subTest(name):
                resets = self.bus.resets
                self.bus.nack(transfer)
                with self.assertLogs('jaiabot_driver_tsys01', 'WARNING') as logs:
                    self.assertEqual(self.step(app), [])
                    self.assertEqual(len(self.step(app)), 1)
                # init() runs twice to check the PROM
                self.assertEqual(self.bus.resets, resets + 2)
                self.assertIn('answered again after 1 failed read(s)', logs.output[-1])

    def test_nack_while_initializing(self):
        app = self.make_app()
        self.bus.adc = self.adc_for(WATER_C)
        for transfer in range(1, 14):  # every transfer of both init() passes
            with self.subTest(transfer=transfer):
                self.bus.nack(transfer)
                self.assertEqual(self.step(app), [])
        self.step(app)
        self.assertEqual(len(self.step(app)), 1)

    def test_one_dropped_sample_is_not_reported(self):
        app, _ = self.settled_app()
        self.bus.nack(1)
        self.step(app)
        self.assert_healthy(app)

    def test_sustained_failure_reported_then_cleared(self):
        app, _ = self.settled_app()
        self.bus.missing = True
        with self.assertLogs('jaiabot_driver_tsys01', 'WARNING') as logs:
            for _ in range(19):
                self.step(app)
            self.assert_healthy(app)
            self.step(app)
            self.step(app)
            self.assert_not_responding(app)
            self.bus.missing = False
            self.step(app)
        self.assert_healthy(app)
        self.assertEqual(sum('not responding' in line for line in logs.output), 1)
        self.assertIn('answered again after 21 failed read(s)', logs.output[-1])
        self.assertIn('21 I2C errors', logs.output[-1])

    def test_sensor_missing_at_start_up(self):
        app = self.make_app()
        self.bus.missing = True
        self.bus.adc = self.adc_for(WATER_C)
        for _ in range(30):
            self.assertEqual(self.step(app), [])
        self.assert_not_responding(app)
        self.bus.missing = False
        self.step(app)
        self.assertEqual(len(self.step(app)), 1)
        self.assert_healthy(app)

    def test_tank_words_never_published(self):
        app, water = self.settled_app()
        for word in TANK_WORDS:
            with self.subTest(word=f'0x{word:06X}', celsius=self.temperature(word)):
                with self.assertLogs('jaiabot_driver_tsys01', 'WARNING') as logs:
                    published = self.step(app, word) + self.step(app, water)
                for t in published:
                    self.assertAlmostEqual(t, WATER_C, places=2)
                self.assertIn(f'0x{word:06X}', ''.join(logs.output))

    def test_out_of_range_reading_resets_the_sensor(self):
        app, water = self.settled_app()
        self.assertLess(self.temperature(0), -10)
        resets = self.bus.resets
        self.step(app, 0)
        self.step(app, water)
        self.assertEqual(self.bus.resets, resets + 2)

    def test_in_range_glitch_dropped(self):
        app, water = self.settled_app()
        glitch = self.adc_for(22.4)
        with self.assertLogs('jaiabot_driver_tsys01', 'WARNING') as logs:
            published = self.step(app, glitch) + self.step(app, water)
        self.assertEqual(len(published), 1)
        self.assertAlmostEqual(published[0], WATER_C, places=2)
        self.assertIn('jump not confirmed', logs.output[0])
        self.assertIn('1 rejected', logs.output[0])

    def test_real_change_published_once_confirmed(self):
        app, _ = self.settled_app()
        self.assertEqual(self.step(app, self.adc_for(21.0)), [])
        [published] = self.step(app, self.adc_for(21.1))
        self.assertAlmostEqual(published, 21.1, places=2)
        [published] = self.step(app, self.adc_for(21.2))
        self.assertAlmostEqual(published, 21.2, places=2)

    def test_small_changes_published_at_once(self):
        app, _ = self.settled_app()
        for celsius in (18.5, 19.9, 21.5, 20.0):
            [published] = self.step(app, self.adc_for(celsius))
            self.assertAlmostEqual(published, celsius, places=2)

    def test_corrupted_calibration_read_not_used(self):
        app = self.make_app()
        water = self.adc_for(WATER_C)
        self.bus.corrupt_prom_reads = 1
        with self.assertLogs('jaiabot_driver_tsys01', 'WARNING'):
            self.assertEqual(self.step(app, water), [])
            self.step(app, water)
            published = self.step(app, water)
        self.assertEqual(len(published), 1)
        self.assertAlmostEqual(published[0], WATER_C, places=2)

    def test_simulation(self):
        from jaiabot.messages.simulator_pb2 import SimEnvironment
        app = self.make_app(simulate=True)
        app._sensor.update(SimEnvironment(temperature=12.5))
        self.step(app)
        self.assertEqual(self.step(app), [12.5])


if __name__ == '__main__':
    unittest.main()
