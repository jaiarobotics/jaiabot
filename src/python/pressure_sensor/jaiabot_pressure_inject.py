#!/usr/bin/env python3
"""Publishes PressureTemperatureData readings straight onto pressure_temperature.

It bypasses the pressure driver, so it tests how the mission manager handles a bad reading,
for example one that reads as surfaced while the simulated bot is still under water:

   jaiabot_pressure_inject.py -C '...' --pressure_raw -0.3
"""
import sys

import goby
from jaiabot_pressure_inject_goby import SingleThreadApplication, groups
from jaiabot.messages.python_driver_config_pb2 import PressureDriver
from jaiabot.messages.sensor.pressure_temperature_pb2 import PressureTemperatureData, BAR02, BAR30

SENSOR_TYPE = {PressureDriver.BAR02: BAR02, PressureDriver.BAR30: BAR30}

# the interprocess portal needs a moment to connect before a publication reaches anyone
CONNECT_SECONDS = 1


class JaiabotPressureInject(SingleThreadApplication):
    def __init__(self):
        super().__init__(loop_frequency_hertz=self.cfg.frequency)
        goby.glog.install()
        self._loops = 0
        self._published = 0

    def loop(self):
        self._loops += 1
        if self._loops <= CONNECT_SECONDS * self.cfg.frequency:
            return

        data = PressureTemperatureData(pressure_raw=self.cfg.pressure_raw,
                                       temperature=self.cfg.temperature,
                                       sensor_type=SENSOR_TYPE[self.cfg.sensor_type])
        self.interprocess().publish(groups.pressure_temperature, data)
        self._published += 1
        print(f'published {self._published} of {self.cfg.count}: {data}'.rstrip())

        if self._published >= self.cfg.count:
            self.quit()


if __name__ == '__main__':
    sys.exit(goby.run(JaiabotPressureInject))
