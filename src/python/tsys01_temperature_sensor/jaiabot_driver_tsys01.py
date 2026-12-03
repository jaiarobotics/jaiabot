#!/usr/bin/env python3
import logging
import sys

import goby
from jaiabot_driver_tsys01_goby import SingleThreadApplication, groups
from jaiabot.messages.simulator_pb2 import SimEnvironment
from jaiabot.messages.tsys01_pb2 import TSYS01Data

log = logging.getLogger('jaiabot_driver_tsys01')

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
        return self._temperature


class Sensor:
    """The TSYS01 on I2C bus 1; read() raises OSError when a transfer fails."""

    def __init__(self):
        import tsys01
        self._sensor = tsys01.TSYS01()
        self._initialized = False

    def read(self):
        """Returns the temperature in Celsius."""
        try:
            # here rather than at start-up, so a sensor that isn't answering yet is picked up
            # when it does, and one confused by a bus glitch is reset
            if not self._initialized:
                if not self._sensor.init():
                    raise OSError('I2C bus 1 is not available')
                self._initialized = True
            if not self._sensor.read():
                raise OSError('I2C bus 1 is not available')
        except OSError:
            self._initialized = False
            raise
        return self._sensor.temperature()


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

        # since start-up, so the log shows the error rate and not just the first error
        self._i2c_errors = 0

        # the current run of failed reads
        self._failing_since = None
        self._failed_reads = 0
        self._first_error = None
        self._reported_not_responding = False

    def loop(self):
        try:
            temperature = self._sensor.read()
        except OSError as e:
            self._read_failed(e)
            return
        self._read_succeeded()

        data = TSYS01Data(temperature=temperature)
        log.debug(f'temperature: {data.temperature}')
        self.interprocess().publish(groups.tsys01, data)
        self._last_published = goby.time.now()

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
                    f'{self._first_error}; {self._i2c_errors} I2C errors since start-up')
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
