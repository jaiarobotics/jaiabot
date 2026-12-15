"""Runs jaiabot_driver_imu.py against a fake IMU whose reads can be made to fail."""
import sys
import types
import unittest

from driver_harness import PROTO_DIR, Clock, health, load_driver


class FakeReading:
    def convertToIMUData(self):
        from jaiabot.messages.imu_pb2 import IMUData
        return IMUData()


class FakeIMU:
    """Each read fails as `failure` says: None, 'none' (returns None) or 'raise'."""

    def __init__(self):
        self.failure = None
        # how long a read takes, as a BNO085 read does when it times out
        self.read_seconds = 0.0

    def takeReading(self):
        Clock.t += self.read_seconds
        if self.failure == 'raise':
            raise RuntimeError("Didn't find packet end")
        if self.failure == 'none':
            return None
        return FakeReading()


class FakeAnalyzer:
    _sampling_for_wave_height = False
    _sampling_for_bottom_characterization = False

    def __init__(self, **kwargs):
        pass

    def addIMUData(self, imu_data):
        pass


@unittest.skipUnless(PROTO_DIR, 'JAIABOT_PYTHON_PROTO_DIR is not set (run through ctest)')
class TestIMUDriver(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # the wave analysis needs scipy and isn't under test
        analyzer = types.ModuleType('pyjaia.waves.acceleration_analyzer')
        analyzer.AccelerationAnalyzer = FakeAnalyzer
        stubs = {'pyjaia': types.ModuleType('pyjaia'),
                 'pyjaia.waves': types.ModuleType('pyjaia.waves'),
                 'pyjaia.waves.acceleration_analyzer': analyzer}
        saved = {name: sys.modules.get(name) for name in stubs}
        sys.modules.update(stubs)
        try:
            cls.driver = load_driver('adafruit', 'jaiabot_driver_imu',
                                     {'imu': 'jaiabot::imu',
                                      'sim_environment': 'jaiabot::sim_environment'})
        finally:
            for name, module in saved.items():
                if module is None:
                    del sys.modules[name]
                else:
                    sys.modules[name] = module
        cls.driver.make_imu = lambda cfg: FakeIMU()
        from jaiabot.messages.python_driver_config_pb2 import IMUDriver
        from jaiabot.messages import health_pb2
        from goby.middleware.protobuf import coroner_pb2
        cls.IMUDriver = IMUDriver
        cls.health_pb2 = health_pb2
        cls.coroner_pb2 = coroner_pb2

    def make_app(self, **cfg):
        Clock.t = 1000.0
        self.driver.SingleThreadApplication.cfg = self.IMUDriver(**cfg)
        app = self.driver.JaiabotDriverIMU()
        self.imu = app._imu
        return app

    def step(self, app):
        """One loop at 10 Hz; returns how many readings it published."""
        before = len(app.published)
        app.loop()
        Clock.t += 0.1
        return len(app.published) - before

    def fail_for(self, app, steps, failure='raise'):
        self.imu.failure = failure
        with self.assertLogs('jaiabot_driver_imu', 'WARNING') as logs:
            for _ in range(steps):
                self.assertEqual(self.step(app), 0)
        self.imu.failure = None
        self.assertEqual(len(logs.output), steps)

    def health(self, app):
        h = health(app, 'jaiabot_driver_imu')
        return h.state, list(h.Extensions[self.health_pb2.jaiabot_thread].error)

    def assert_healthy(self, app):
        self.assertEqual(self.health(app), (self.coroner_pb2.HEALTH__OK, []))

    def assert_not_responding(self, app):
        self.assertEqual(self.health(app), (self.coroner_pb2.HEALTH__FAILED,
                                            [self.health_pb2.ERROR__NOT_RESPONDING__JAIABOT_IMU]))

    def test_publishes_each_reading(self):
        app = self.make_app()
        self.assertEqual(self.step(app), 1)
        self.assert_healthy(app)

    def test_one_failed_read_is_not_reported(self):
        for failure in ('raise', 'none'):
            with self.subTest(failure):
                app = self.make_app()
                self.step(app)
                self.fail_for(app, 1, failure)
                self.assert_healthy(app)

    def test_failures_shorter_than_ten_seconds_are_not_reported(self):
        app = self.make_app()
        self.step(app)
        self.fail_for(app, 98)
        self.assert_healthy(app)
        self.assertEqual(self.step(app), 1)
        self.assert_healthy(app)

    def test_sustained_failure_reported_then_cleared(self):
        for failure in ('raise', 'none'):
            with self.subTest(failure):
                app = self.make_app()
                self.step(app)
                self.fail_for(app, 100, failure)
                self.assert_not_responding(app)
                self.assertEqual(self.step(app), 1)
                self.assert_healthy(app)

    def test_reads_that_time_out_count_from_the_last_good_reading(self):
        app = self.make_app()
        self.step(app)
        self.imu.read_seconds = 2.0
        self.fail_for(app, 4)
        self.assert_healthy(app)
        self.fail_for(app, 1)
        self.assert_not_responding(app)

    def test_limit_set_in_config(self):
        app = self.make_app(not_responding_after_seconds=3)
        self.step(app)
        self.fail_for(app, 28)
        self.assert_healthy(app)
        self.imu.failure = 'raise'
        with self.assertLogs('jaiabot_driver_imu', 'WARNING'):
            self.step(app)
            self.step(app)
        self.assert_not_responding(app)


if __name__ == '__main__':
    unittest.main()
