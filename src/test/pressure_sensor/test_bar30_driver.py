"""Runs jaiabot_driver_pressure.py against a fake I2C bus carrying an MS5837.

Goby and the generated jaiabot_driver_pressure_goby module are stubbed; the protobuf modules are
the real generated ones, found through JAIABOT_PYTHON_PROTO_DIR.
"""
import importlib.util
import os
import sys
import types
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
DRIVER_DIR = os.path.join(REPO, 'src', 'python', 'pressure_sensor')
PROTO_DIR = os.environ.get('JAIABOT_PYTHON_PROTO_DIR')

# MS5837-30BA datasheet example calibration
PROM_30BA = [0, 34982, 36352, 20328, 22354, 26646, 26146]
GOOD_D1, GOOD_D2 = 4958179, 6815414  # 3999.8 mbar, 19.81 C (datasheet)
DEEP_D1 = 5200000


class FakeSMBus:
    """Answers like an MS5837 at 0x76; the test sets the next ADC words."""

    def __init__(self, bus):
        self.prom = list(PROM_30BA)
        self.prom[0] |= crc4(self.prom) << 12
        self.adc = {'D1': GOOD_D1, 'D2': GOOD_D2}
        self.pending = None
        self.prom_reads = 0
        self.fail_prom = False

    def write_byte(self, addr, cmd):
        if 0x40 <= cmd < 0x50:
            self.pending = 'D1'
        elif 0x50 <= cmd < 0x60:
            self.pending = 'D2'

    def read_word_data(self, addr, reg):
        i = (reg - 0xA0) // 2
        if i == 0:
            self.prom_reads += 1
        word = self.prom[i] ^ (0x0101 if self.fail_prom and i == 1 else 0)
        return ((word & 0xFF) << 8) | (word >> 8)

    def read_i2c_block_data(self, addr, reg, n):
        v = self.adc[self.pending]
        return [(v >> 16) & 0xFF, (v >> 8) & 0xFF, v & 0xFF]


def crc4(prom):
    n = [prom[0] & 0x0FFF] + prom[1:7] + [0]
    rem = 0
    for i in range(16):
        rem ^= (n[i >> 1] & 0x00FF) if i % 2 else (n[i >> 1] >> 8)
        for _ in range(8):
            rem = ((rem << 1) ^ 0x3000) if rem & 0x8000 else (rem << 1)
    return (rem >> 12) & 0xF


class Clock:
    t = 1000.0


def load_driver(bus_holder):
    smbus = types.ModuleType('smbus')

    def make_bus(bus):
        bus_holder.append(FakeSMBus(bus))
        return bus_holder[-1]

    smbus.SMBus = make_bus
    sys.modules['smbus'] = smbus
    sys.path.insert(0, DRIVER_DIR)
    sys.path.insert(0, PROTO_DIR)

    # the generated goby protobuf modules stand in for the bindings' own
    goby = types.ModuleType('goby')
    goby.__path__ = [os.path.join(PROTO_DIR, 'goby')]
    goby.time = types.SimpleNamespace(now=lambda: Clock.t)
    goby.glog = types.SimpleNamespace(install=lambda: None)
    goby.run = lambda app: 0
    for name in [m for m in sys.modules if m == 'goby' or m.startswith('goby.')]:
        del sys.modules[name]
    sys.modules['goby'] = goby

    app_module = types.ModuleType('jaiabot_driver_pressure_goby')

    class SingleThreadApplication:
        cfg = None

        def __init__(self, loop_frequency_hertz):
            self.published = []
            portal = types.SimpleNamespace(
                publish=lambda group, msg: self.published.append((group, msg)),
                subscribe=lambda *a: None)
            self.interprocess = lambda: portal

    app_module.SingleThreadApplication = SingleThreadApplication
    app_module.groups = types.SimpleNamespace(
        pressure_temperature='jaiabot::pressure_temperature',
        pressure_temperature_rejected='jaiabot::pressure_temperature_rejected',
        sim_environment='jaiabot::sim_environment')
    sys.modules['jaiabot_driver_pressure_goby'] = app_module

    spec = importlib.util.spec_from_file_location(
        'jaiabot_driver_pressure', os.path.join(DRIVER_DIR, 'jaiabot_driver_pressure.py'))
    driver = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(driver)
    return driver


@unittest.skipUnless(PROTO_DIR, 'JAIABOT_PYTHON_PROTO_DIR is not set (run through ctest)')
class TestBar30Driver(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.buses = []
        cls.driver = load_driver(cls.buses)
        import ms5837
        cls.ms5837 = ms5837
        ms5837.ms5837.sleep = lambda seconds: None
        from jaiabot.messages.python_driver_config_pb2 import PressureDriver
        from jaiabot.messages.sensor.pressure_temperature_pb2 import (
            PressureTemperatureRejected)
        from goby.middleware.protobuf import coroner_pb2
        from jaiabot.messages import health_pb2
        cls.PressureDriver = PressureDriver
        cls.Rejected = PressureTemperatureRejected
        cls.coroner_pb2 = coroner_pb2
        cls.health_pb2 = health_pb2

    def make_app(self, **cfg):
        Clock.t = 1000.0
        self.driver.SingleThreadApplication.cfg = self.PressureDriver(**cfg)
        app = self.driver.JaiabotDriverPressure()
        self.bus = self.buses[-1]
        return app

    def compute(self, d1, d2, model=None):
        """What the unpatched library computes for these words."""
        s = self.ms5837.MS5837(model if model is not None else self.ms5837.MODEL_30BA, bus=0)
        s._C = list(self.bus.prom)
        s._D1, s._D2 = d1, d2
        s._calculate()
        return s.pressure(), s.temperature()

    def step(self, app, d1, d2):
        self.bus.adc = {'D1': d1, 'D2': d2}
        before = len(app.published)
        app.loop()
        Clock.t += 0.1
        return app.published[before:]

    def published_on(self, app, group):
        return [m for g, m in app.published if g == group]

    def health(self, app):
        h = self.coroner_pb2.ThreadHealth(name='jaiabot_driver_pressure')
        h.state = self.coroner_pb2.HEALTH__OK
        app.health(h)
        return h

    def bad_cases(self):
        cases = {
            'D1 zero': (0, GOOD_D2, self.Rejected.RAW_WORD_INVALID),
            'D1 all ones': (0xFFFFFF, GOOD_D2, self.Rejected.RAW_WORD_INVALID),
            'D2 zero': (GOOD_D1, 0, self.Rejected.RAW_WORD_INVALID),
            'D2 all ones': (GOOD_D1, 0xFFFFFF, self.Rejected.RAW_WORD_INVALID),
            'temperature too cold': (GOOD_D1, 300000, self.Rejected.TEMPERATURE_OUT_OF_RANGE),
            'temperature too hot': (GOOD_D1, 9500000, self.Rejected.TEMPERATURE_OUT_OF_RANGE),
            'pressure too low': (1000000, GOOD_D2, self.Rejected.PRESSURE_OUT_OF_RANGE),
            'pressure too high': (16000000, GOOD_D2, self.Rejected.PRESSURE_OUT_OF_RANGE),
        }
        # the words must produce what each case claims, or the case tests nothing
        cold_t = self.compute(GOOD_D1, 300000)[1]
        hot_t = self.compute(GOOD_D1, 9500000)[1]
        low_p = self.compute(1000000, GOOD_D2)[0]
        high_p = self.compute(16000000, GOOD_D2)[0]
        self.assertLess(cold_t, -20)
        self.assertGreater(hot_t, 85)
        self.assertLess(low_p, 300)
        self.assertGreater(high_p, 30500)
        return cases

    def test_bad_readings_are_rejected_not_published(self):
        app = self.make_app()
        self.step(app, GOOD_D1, GOOD_D2)
        for name, (d1, d2, reason) in self.bad_cases().items():
            with self.subTest(name):
                out = self.step(app, d1, d2)
                self.assertEqual([g for g, _ in out], ['jaiabot::pressure_temperature_rejected'])
                rejected = out[0][1]
                self.assertEqual(rejected.reason, reason)
                self.assertEqual((rejected.d1, rejected.d2), (d1, d2))

    def test_rejection_reinitializes_the_sensor(self):
        app = self.make_app()
        self.step(app, GOOD_D1, GOOD_D2)
        reads = self.bus.prom_reads
        self.step(app, GOOD_D1, 0)
        self.assertEqual(self.bus.prom_reads, reads + 1)
        self.step(app, GOOD_D1, GOOD_D2)
        self.assertEqual(self.bus.prom_reads, reads + 1)

    def test_good_readings_unchanged(self):
        app = self.make_app()
        p0, _ = self.compute(GOOD_D1, GOOD_D2)
        self.step(app, GOOD_D1, GOOD_D2)
        self.step(app, DEEP_D1, GOOD_D2)
        p, t = self.compute(DEEP_D1, GOOD_D2)
        data = self.published_on(app, 'jaiabot::pressure_temperature')
        self.assertEqual(len(data), 2)
        self.assertEqual(data[0].pressure_raw, 0.0)
        self.assertAlmostEqual(data[1].pressure_raw, (p - p0) / 100.0, places=9)
        self.assertAlmostEqual(data[1].temperature, t, places=9)
        self.assertEqual(self.published_on(app, 'jaiabot::pressure_temperature_rejected'), [])

    def test_bad_first_reading_does_not_become_surface_reference(self):
        app = self.make_app()
        self.step(app, GOOD_D1, 300000)  # the -185 C kind
        self.step(app, GOOD_D1, GOOD_D2)
        data = self.published_on(app, 'jaiabot::pressure_temperature')
        self.assertEqual(len(data), 1)
        self.assertEqual(data[0].pressure_raw, 0.0)

    def test_bar02_pressure_limit(self):
        app = self.make_app(sensor_type=self.PressureDriver.BAR02)
        in_range_d1, over_range_d1 = 8000000, 13000000
        self.assertLess(self.compute(in_range_d1, GOOD_D2, self.ms5837.MODEL_02BA)[0], 2500)
        self.assertGreater(self.compute(over_range_d1, GOOD_D2, self.ms5837.MODEL_02BA)[0], 2500)

        out = self.step(app, in_range_d1, GOOD_D2)
        self.assertEqual([g for g, _ in out], ['jaiabot::pressure_temperature'])
        out = self.step(app, over_range_d1, GOOD_D2)
        self.assertEqual(out[0][1].reason, self.Rejected.PRESSURE_OUT_OF_RANGE)

    def test_limits_come_from_config(self):
        app = self.make_app(max_pressure_mbar=3000)
        out = self.step(app, GOOD_D1, GOOD_D2)
        self.assertEqual(out[0][1].reason, self.Rejected.PRESSURE_OUT_OF_RANGE)

    def test_high_reject_rate_is_degraded(self):
        warning = self.health_pb2.WARNING__NOT_RESPONDING__JAIABOT_BLUEROBOTICS_PRESSURE_SENSOR_DRIVER
        app = self.make_app()
        for _ in range(100):
            self.step(app, GOOD_D1, GOOD_D2)
        self.step(app, GOOD_D1, 0)
        self.assertEqual(self.health(app).state, self.coroner_pb2.HEALTH__OK)

        for _ in range(10):
            self.step(app, GOOD_D1, 0)
        h = self.health(app)
        self.assertEqual(h.state, self.coroner_pb2.HEALTH__DEGRADED)
        self.assertIn(warning, h.Extensions[self.health_pb2.jaiabot_thread].warning)

        # recovers once the rejects age out of the window
        for _ in range(700):
            self.step(app, GOOD_D1, GOOD_D2)
        self.assertEqual(self.health(app).state, self.coroner_pb2.HEALTH__OK)

    def test_failed_reinitialization_is_an_error(self):
        app = self.make_app()
        self.step(app, GOOD_D1, GOOD_D2)
        self.bus.fail_prom = True
        out = self.step(app, GOOD_D1, 0)
        self.assertEqual([g for g, _ in out], ['jaiabot::pressure_temperature_rejected'])
        h = self.health(app)
        self.assertEqual(h.state, self.coroner_pb2.HEALTH__FAILED)
        self.assertIn(
            self.health_pb2.ERROR__NOT_RESPONDING__JAIABOT_BLUEROBOTICS_PRESSURE_SENSOR_DRIVER,
            h.Extensions[self.health_pb2.jaiabot_thread].error)

        # answering again, but 1 of the last 3 readings was rejected
        self.bus.fail_prom = False
        out = self.step(app, GOOD_D1, GOOD_D2)
        self.assertEqual([g for g, _ in out], ['jaiabot::pressure_temperature'])
        self.assertEqual(self.health(app).state, self.coroner_pb2.HEALTH__DEGRADED)


if __name__ == '__main__':
    unittest.main()
