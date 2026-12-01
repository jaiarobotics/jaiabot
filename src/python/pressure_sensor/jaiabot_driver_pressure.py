#!/usr/bin/env python3
import collections
import logging
import sys

import goby
from jaiabot_driver_pressure_goby import SingleThreadApplication, groups
from jaiabot.messages.python_driver_config_pb2 import PressureDriver
from jaiabot.messages.sensor.pressure_temperature_pb2 import (PressureTemperatureData,
                                                              PressureTemperatureRejected,
                                                              BAR02, BAR30)
from jaiabot.messages.simulator_pb2 import SimEnvironment

log = logging.getLogger('jaiabot_driver_pressure')

MBAR_PER_DBAR = 100.0

# The MS5837 takes its oversampling rate from how fast it is read.
OVERSAMPLING_FOR_FREQUENCY = {100: 2, 50: 3, 20: 4, 10: 5}

SENSOR_TYPE = {PressureDriver.BAR02: BAR02, PressureDriver.BAR30: BAR30}

DEFAULT_MAX_PRESSURE_MBAR = {PressureDriver.BAR02: 2500.0, PressureDriver.BAR30: 30500.0}

# what the MS5837 ADC reads as when the bus or sensor has failed
INVALID_RAW_WORDS = (0, 0xFFFFFF)


class RejectedReading(Exception):
    def __init__(self, reason, pressure_mbar, temperature_celsius, d1, d2, detail):
        super().__init__(detail)
        self.reason = reason
        self.pressure_mbar = pressure_mbar
        self.temperature_celsius = temperature_celsius
        self.d1 = d1
        self.d2 = d2


class Limits:
    def __init__(self, cfg):
        self.min_temperature = cfg.min_temperature_celsius
        self.max_temperature = cfg.max_temperature_celsius
        self.min_pressure = cfg.min_pressure_mbar
        self.max_pressure = cfg.max_pressure_mbar if cfg.HasField('max_pressure_mbar') \
            else DEFAULT_MAX_PRESSURE_MBAR[cfg.sensor_type]

    def check(self, pressure_mbar, temperature_celsius, d1, d2):
        """Raises RejectedReading if the reading can't be real."""
        def reject(reason, detail):
            raise RejectedReading(reason, pressure_mbar, temperature_celsius, d1, d2,
                                  f'{detail} (D1=0x{d1:06X}, D2=0x{d2:06X}, '
                                  f'{pressure_mbar:.1f} mbar, {temperature_celsius:.2f} C)')

        for name, word in (('D1', d1), ('D2', d2)):
            if word in INVALID_RAW_WORDS:
                reject(PressureTemperatureRejected.RAW_WORD_INVALID, f'{name} is 0x{word:06X}')
        if not self.min_temperature <= temperature_celsius <= self.max_temperature:
            reject(PressureTemperatureRejected.TEMPERATURE_OUT_OF_RANGE,
                   f'temperature outside {self.min_temperature:g}...{self.max_temperature:g} C')
        if not self.min_pressure <= pressure_mbar <= self.max_pressure:
            reject(PressureTemperatureRejected.PRESSURE_OUT_OF_RANGE,
                   f'pressure outside {self.min_pressure:g}...{self.max_pressure:g} mbar')


class SensorSimulator:
    """Follows the simulator's water column; holds the last value until it publishes.

    Reports millibar like the real MS5837, so the driver's conversion is the one under test.
    """

    def __init__(self):
        self._pressure_mbar = 0.0
        self._temperature = 20.0

    def update(self, env: SimEnvironment):
        if env.HasField('pressure'):
            self._pressure_mbar = env.pressure * MBAR_PER_DBAR
        if env.HasField('temperature'):
            self._temperature = env.temperature

    def read(self):
        return (self._pressure_mbar, self._temperature)


class Sensor:
    def __init__(self, sensor_type, oversampling, limits):
        import ms5837
        self._sensor = ms5837.MS5837_02BA() if sensor_type == PressureDriver.BAR02 \
            else ms5837.MS5837_30BA()
        self._oversampling = oversampling
        self._limits = limits
        self._pressure_0 = None
        self._initialized = False

    def reinitialize(self):
        """Re-reads the calibration PROM and checks its CRC."""
        self._initialized = False
        if not self._sensor.init():
            raise RuntimeError('cannot initialize the Blue Robotics pressure-temperature sensor')
        self._initialized = True

    def read(self):
        # retried on every read, so a sensor that isn't answering at boot is picked up when it does
        if not self._initialized:
            self.reinitialize()

        try:
            if not self._sensor.read(oversampling=self._oversampling):
                raise RuntimeError('sensor read failed')
        except Exception:
            self._initialized = False
            raise

        pressure_mbar = self._sensor.pressure()
        temperature_celsius = self._sensor.temperature()
        # the library keeps the raw ADC words but has no accessor for them
        self._limits.check(pressure_mbar, temperature_celsius, self._sensor._D1, self._sensor._D2)

        # the first good reading is the surface reference every later one is relative to
        if self._pressure_0 is None:
            self._pressure_0 = pressure_mbar

        return (pressure_mbar - self._pressure_0, temperature_celsius)


class JaiabotDriverPressure(SingleThreadApplication):
    def __init__(self):
        super().__init__(loop_frequency_hertz=self.cfg.sample_frequency)
        goby.glog.install()

        self._sensor_type = SENSOR_TYPE[self.cfg.sensor_type]
        self._responding = True
        self._last_published = goby.time.now()
        # (time, rejected) for each reading in the last reject_window_seconds
        self._outcomes = collections.deque()
        self._rejected_total = 0

        if self.cfg.simulate:
            self._sensor = SensorSimulator()
            self.interprocess().subscribe(groups.sim_environment, SimEnvironment,
                                          self._sensor.update)
        else:
            oversampling = OVERSAMPLING_FOR_FREQUENCY.get(int(self.cfg.sample_frequency), 5)
            self._sensor = Sensor(self.cfg.sensor_type, oversampling, Limits(self.cfg))

    def loop(self):
        try:
            pressure_mbar, temperature_celsius = self._sensor.read()
        except RejectedReading as r:
            self._reject(r)
            return
        except Exception as e:
            self._not_responding(e)
            return

        self._responding = True
        self._record_outcome(rejected=False)
        data = PressureTemperatureData(
            pressure_raw=float(pressure_mbar) / MBAR_PER_DBAR,
            temperature=float(temperature_celsius),
            sensor_type=self._sensor_type)

        log.debug(f'pressure: {data.pressure_raw} dbar, temperature: {data.temperature} C')
        self.interprocess().publish(groups.pressure_temperature, data)
        self._last_published = goby.time.now()

    def _not_responding(self, e):
        if self._responding:
            log.warning(f'sensor not responding: {e}')
        self._responding = False

    def _reject(self, r):
        self._rejected_total += 1
        self._record_outcome(rejected=True)
        log.warning(f'rejected reading #{self._rejected_total}: {r}')

        rejected = PressureTemperatureRejected(reason=r.reason, sensor_type=self._sensor_type,
                                               pressure_mbar=float(r.pressure_mbar),
                                               temperature=float(r.temperature_celsius),
                                               d1=r.d1, d2=r.d2)
        self.interprocess().publish(groups.pressure_temperature_rejected, rejected)

        # a corrupted calibration word would make every later reading wrong too
        try:
            self._sensor.reinitialize()
        except Exception as e:
            self._not_responding(e)
            return
        self._responding = True

    def _record_outcome(self, rejected):
        now = goby.time.now()
        self._outcomes.append((now, rejected))
        while self._outcomes and now - self._outcomes[0][0] > self.cfg.reject_window_seconds:
            self._outcomes.popleft()

    def _reject_fraction(self):
        if not self._outcomes:
            return 0.0
        return sum(rejected for _, rejected in self._outcomes) / len(self._outcomes)

    def health(self, health):
        from goby.middleware.protobuf import coroner_pb2
        from jaiabot.messages import health_pb2

        if not self._responding:
            health.state = coroner_pb2.HEALTH__FAILED
            health.Extensions[health_pb2.jaiabot_thread].error.append(
                health_pb2.ERROR__NOT_RESPONDING__JAIABOT_BLUEROBOTICS_PRESSURE_SENSOR_DRIVER)
        elif self._reject_fraction() > self.cfg.max_reject_fraction:
            health.state = coroner_pb2.HEALTH__DEGRADED
            health.Extensions[health_pb2.jaiabot_thread].warning.append(
                health_pb2.WARNING__NOT_RESPONDING__JAIABOT_BLUEROBOTICS_PRESSURE_SENSOR_DRIVER)
        elif goby.time.now() - self._last_published > self.cfg.data_timeout_seconds:
            # reading without error but publishing nothing looks healthy from the outside
            health.state = coroner_pb2.HEALTH__DEGRADED
            health.Extensions[health_pb2.jaiabot_thread].warning.append(
                health_pb2.WARNING__NOT_RESPONDING__JAIABOT_BLUEROBOTICS_PRESSURE_SENSOR_DRIVER)


if __name__ == '__main__':
    sys.exit(goby.run(JaiabotDriverPressure))
