#!/usr/bin/env python3
import logging
import sys

import goby
from jaiabot_driver_tsys01_goby import SingleThreadApplication, groups
from jaiabot.messages.simulator_pb2 import SimEnvironment
from jaiabot.messages.tsys01_pb2 import TSYS01Data

log = logging.getLogger('jaiabot_driver_tsys01')

# A transfer corrupted by bus noise can complete without an I2C error. An ADC word of 0, from a
# conversion that never ran, comes out near -500 C.
MIN_TEMPERATURE_C = -10.0
MAX_TEMPERATURE_C = 60.0

# Water doesn't change this much between two readings, so a bigger jump is published only once
# the next reading agrees with it.
MAX_STEP_C = 2.0

# One dropped sample is bus noise, not a sensor that has stopped answering.
NOT_RESPONDING_AFTER_SECONDS = 2.0


class SensorSimulator:
    """Follows the simulator's water column; holds the last value until it publishes."""

    def __init__(self):
        self._temperature = 20.0

    def update(self, env: SimEnvironment):
        if env.HasField('temperature'):
            self._temperature = env.temperature

    def read(self):
        return self._temperature, None

    def reinitialize(self):
        pass


class Sensor:
    """The TSYS01 on I2C bus 1; read() raises OSError when a transfer fails."""

    def __init__(self):
        import tsys01
        self._sensor = tsys01.TSYS01()
        self._initialized = False

    def read(self):
        """Returns the temperature in Celsius and the raw ADC word it came from."""
        try:
            # here rather than at start-up, so a sensor that isn't answering yet is picked up
            # when it does
            if not self._initialized:
                self._initialize()
            if not self._sensor.read():
                raise OSError('I2C bus 1 is not available')
        except OSError:
            self.reinitialize()
            raise
        return self._sensor.temperature(), self._sensor.adc()

    def reinitialize(self):
        """Resets the TSYS01 before the next read, which recovers one confused by a bus glitch."""
        self._initialized = False

    def _initialize(self):
        # Nothing checks the calibration PROM, and one corrupted word would offset every reading.
        calibration = []
        for _ in range(2):
            if not self._sensor.init():
                raise OSError('I2C bus 1 is not available')
            calibration.append(self._sensor.calibration())
        if calibration[0] != calibration[1]:
            raise OSError(f'calibration PROM read back differently: {calibration[0]}, '
                          f'then {calibration[1]}')
        self._initialized = True


class JaiabotDriverTSYS01(SingleThreadApplication):
    def __init__(self):
        super().__init__(loop_frequency_hertz=self.cfg.sample_frequency)
        goby.glog.install()

        if self.cfg.simulate:
            self._sensor = SensorSimulator()
            self.interprocess().subscribe(groups.sim_environment, SimEnvironment,
                                          self._sensor.update)
        else:
            self._sensor = Sensor()

        self._last_published = goby.time.now()
        self._last_accepted = None
        # (temperature, adc) of a jump waiting for the next reading to confirm it
        self._held = None

        # since start-up, so the log shows the error rate and not just the first error
        self._i2c_errors = 0
        self._rejected = 0

        # the current run of failed reads
        self._failing_since = None
        self._failed_reads = 0
        self._first_error = None
        self._reported_not_responding = False

    def loop(self):
        try:
            temperature, adc = self._sensor.read()
        except OSError as e:
            self._read_failed(e)
            return
        self._read_succeeded()

        if not MIN_TEMPERATURE_C <= temperature <= MAX_TEMPERATURE_C:
            self._reject(temperature, adc,
                         f'outside {MIN_TEMPERATURE_C:g}...{MAX_TEMPERATURE_C:g} C')
            self._sensor.reinitialize()
            return

        if not self._confirmed(temperature, adc):
            return

        data = TSYS01Data(temperature=temperature)
        log.debug(f'temperature: {data.temperature}')
        self.interprocess().publish(groups.tsys01, data)
        self._last_published = goby.time.now()

    def _confirmed(self, temperature, adc):
        """Holds back a reading more than MAX_STEP_C from the last accepted one until the next
        reading agrees with it."""
        def near(a, b):
            return b is not None and abs(a - b) <= MAX_STEP_C

        held, self._held = self._held, None
        if held is not None and not near(temperature, held[0]):
            last = '' if self._last_accepted is None else \
                f', last good {self._last_accepted:.2f} C'
            self._reject(*held,
                         f'jump not confirmed by the next reading ({temperature:.2f} C){last}')

        if near(temperature, self._last_accepted) or \
                (held is not None and near(temperature, held[0])):
            self._last_accepted = temperature
            return True

        self._held = (temperature, adc)
        return False

    def _reject(self, temperature, adc, reason):
        self._rejected += 1
        raw = '' if adc is None else f' (ADC 0x{adc:06X})'
        log.warning(f'rejected {temperature:.2f} C{raw}: {reason}; '
                    f'{self._rejected} rejected since start-up')

    def _read_failed(self, e):
        self._i2c_errors += 1
        now = goby.time.now()
        if self._failing_since is None:
            self._failing_since = now
            self._first_error = e
        self._failed_reads += 1

        if not self._reported_not_responding and self._not_responding(now):
            self._reported_not_responding = True
            log.warning(f'sensor not responding: {e}; '
                        f'{self._i2c_errors} I2C errors since start-up')

    def _read_succeeded(self):
        if self._failing_since is None:
            return
        log.warning(f'sensor answered again after {self._failed_reads} failed read(s) in '
                    f'{goby.time.now() - self._failing_since:.1f} s, the first: '
                    f'{self._first_error}; {self._i2c_errors} I2C errors and '
                    f'{self._rejected} rejected readings since start-up')
        self._failing_since = None
        self._failed_reads = 0
        self._first_error = None
        self._reported_not_responding = False

    def _not_responding(self, now):
        return self._failing_since is not None and \
            now - self._failing_since >= NOT_RESPONDING_AFTER_SECONDS

    def health(self, health):
        from goby.middleware.protobuf import coroner_pb2
        from jaiabot.messages import health_pb2

        now = goby.time.now()
        # reading without error but publishing nothing looks healthy from the outside
        stale = now - self._last_published > self.cfg.data_timeout_seconds
        if self._not_responding(now) or stale:
            health.state = coroner_pb2.HEALTH__DEGRADED
            health.Extensions[health_pb2.jaiabot_thread].warning.append(
                health_pb2.WARNING__NOT_RESPONDING__JAIABOT_TSYS01_TEMPERATURE_SENSOR_DRIVER)


if __name__ == '__main__':
    sys.exit(goby.run(JaiabotDriverTSYS01))
