"""Runs jaiabot_driver_pressure.py against a fake sensor whose reads can be made to fail."""
import unittest

from driver_harness import PROTO_DIR, Clock, health, load_driver


class FakeSensor:
    def __init__(self):
        self.failing = False

    def read(self):
        if self.failing:
            raise OSError(121, 'Remote I/O error')
        return (1000.0, 15.0)


@unittest.skipUnless(PROTO_DIR, 'JAIABOT_PYTHON_PROTO_DIR is not set (run through ctest)')
class TestPressureDriver(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.driver = load_driver('pressure_sensor', 'jaiabot_driver_pressure',
                                 {'pressure_temperature': 'jaiabot::pressure_temperature',
                                  'sim_environment': 'jaiabot::sim_environment'})
        from jaiabot.messages.python_driver_config_pb2 import PressureDriver
        from jaiabot.messages import health_pb2
        from goby.middleware.protobuf import coroner_pb2
        cls.PressureDriver = PressureDriver
        cls.health_pb2 = health_pb2
        cls.coroner_pb2 = coroner_pb2

    def make_app(self, **cfg):
        Clock.t = 1000.0
        self.driver.SingleThreadApplication.cfg = self.PressureDriver(simulate=True, **cfg)
        app = self.driver.JaiabotDriverPressure()
        app._sensor = self.sensor = FakeSensor()
        return app

    def step(self, app):
        """One loop at 10 Hz; returns the pressures it published."""
        before = len(app.published)
        app.loop()
        Clock.t += 0.1
        return [m.pressure_raw for _, m in app.published[before:]]

    def fail_for(self, app, steps):
        self.sensor.failing = True
        for _ in range(steps):
            self.assertEqual(self.step(app), [])
        self.sensor.failing = False

    def health(self, app):
        h = health(app, 'jaiabot_driver_pressure')
        jaiabot = h.Extensions[self.health_pb2.jaiabot_thread]
        return h.state, list(jaiabot.error), list(jaiabot.warning)

    def assert_healthy(self, app):
        self.assertEqual(self.health(app), (self.coroner_pb2.HEALTH__OK, [], []))

    def assert_not_responding(self, app):
        self.assertEqual(self.health(app), (
            self.coroner_pb2.HEALTH__FAILED,
            [self.health_pb2.ERROR__NOT_RESPONDING__JAIABOT_BLUEROBOTICS_PRESSURE_SENSOR_DRIVER],
            []))

    def test_publishes_each_reading(self):
        app = self.make_app()
        self.assertEqual(self.step(app), [10.0])
        self.assert_healthy(app)

    def test_one_failed_read_is_not_reported(self):
        app = self.make_app()
        self.step(app)
        with self.assertLogs('jaiabot_driver_pressure', 'WARNING'):
            self.fail_for(app, 1)
        self.assert_healthy(app)

    def test_failures_shorter_than_ten_seconds_are_not_reported(self):
        app = self.make_app()
        self.step(app)
        with self.assertLogs('jaiabot_driver_pressure', 'WARNING') as logs:
            self.fail_for(app, 98)
            self.assert_healthy(app)
        self.assertEqual(len(logs.output), 1)
        self.assertEqual(self.step(app), [10.0])
        self.assert_healthy(app)

    def test_sustained_failure_reported_then_cleared(self):
        app = self.make_app()
        self.step(app)
        with self.assertLogs('jaiabot_driver_pressure', 'WARNING'):
            self.fail_for(app, 100)
        self.assert_not_responding(app)
        self.assertEqual(self.step(app), [10.0])
        self.assert_healthy(app)

    def test_limit_set_in_config(self):
        app = self.make_app(not_responding_after_seconds=3)
        self.step(app)
        with self.assertLogs('jaiabot_driver_pressure', 'WARNING'):
            self.fail_for(app, 28)
            self.assert_healthy(app)
            self.sensor.failing = True
            self.step(app)
            self.step(app)
        self.assert_not_responding(app)

    def test_publishing_nothing_is_still_a_warning(self):
        app = self.make_app()
        self.step(app)
        Clock.t += 61
        self.assertEqual(self.health(app), (
            self.coroner_pb2.HEALTH__DEGRADED, [],
            [self.health_pb2.WARNING__NOT_RESPONDING__JAIABOT_BLUEROBOTICS_PRESSURE_SENSOR_DRIVER]))


if __name__ == '__main__':
    unittest.main()
