#!/usr/bin/env python3
import logging
import sys

import goby
from jaiabot_driver_salinity_goby import SingleThreadApplication, groups
from jaiabot.messages.sensor.salinity_pb2 import SalinityData
from jaiabot.messages.simulator_pb2 import SimEnvironment

log = logging.getLogger('jaiabot_driver_salinity')


class SensorSimulator:
    """Follows the simulator's water column; holds the last value until it publishes."""

    def __init__(self):
        self._salinity = 0.0
        self._conductivity = 0.0

    def update(self, env: SimEnvironment):
        if env.HasField('salinity'):
            self._salinity = env.salinity
        if env.HasField('conductivity'):
            self._conductivity = env.conductivity

    def read(self):
        return SalinityData(conductivity_raw=self._conductivity,
                            total_dissolved_solids=0.0,
                            salinity_raw=self._salinity)


class Sensor:
    def __init__(self, i2c_address):
        import atlas_oem
        self._device = atlas_oem.AtlasOEM(address=i2c_address)
        self._active = False
        log.info(f'salinity sensor I2C address: 0x{i2c_address:02x}')

    def read(self):
        try:
            # retried on every read, so a board that isn't answering at boot is picked up when it
            # does, and woken again after an error in case the glitch reset it
            if not self._active:
                self._device.setActiveHibernate(1)
                self._active = True

            if not self._device.newReadingAvailable():
                return None
            return SalinityData(conductivity_raw=self._device.EC(),
                                total_dissolved_solids=self._device.TDS(),
                                salinity_raw=self._device.salinity())
        except Exception:
            self._active = False
            raise


class JaiabotDriverSalinity(SingleThreadApplication):
    def __init__(self):
        super().__init__(loop_frequency_hertz=self.cfg.sample_frequency)
        goby.glog.install()

        self._failing_since = None
        self._last_published = goby.time.now()
        self._failed_reads = 0
        # since start-up, so the log shows the error rate and not just the first error
        self._i2c_errors = 0
        if self.cfg.simulate:
            self._sensor = SensorSimulator()
            self.interprocess().subscribe(groups.sim_environment, SimEnvironment,
                                          self._sensor.update)
        else:
            self._sensor = Sensor(self.cfg.i2c_address)

    def loop(self):
        try:
            data = self._sensor.read()
        except Exception as e:
            self._i2c_errors += 1
            self._failed_reads += 1
            if self._failing_since is None:
                log.warning(f'sensor not responding: {e}')
                self._failing_since = goby.time.now()
            return

        if self._failing_since is not None:
            log.warning(f'sensor answered again after {self._failed_reads} failed read(s); '
                        f'{self._i2c_errors} I2C errors since start-up')
            self._failed_reads = 0
            self._failing_since = None
        if data is None:  # no new reading yet, which is normal between conversions
            return

        log.debug(f'salinity: {data.salinity_raw}')
        self.interprocess().publish(groups.raw_salinity, data)
        self._last_published = goby.time.now()

    def health(self, health):
        from goby.middleware.protobuf import coroner_pb2
        from jaiabot.messages import health_pb2

        now = goby.time.now()
        not_responding = self._failing_since is not None and \
            now - self._failing_since >= self.cfg.not_responding_after_seconds
        # reading without error but publishing nothing looks healthy from the outside
        stale = now - self._last_published > self.cfg.data_timeout_seconds
        if not_responding or stale:
            health.state = coroner_pb2.HEALTH__DEGRADED
            health.Extensions[health_pb2.jaiabot_thread].warning.append(
                health_pb2.WARNING__NOT_RESPONDING__JAIABOT_ATLAS_SCIENTIFIC_EZO_EC_DRIVER)


if __name__ == '__main__':
    sys.exit(goby.run(JaiabotDriverSalinity))
