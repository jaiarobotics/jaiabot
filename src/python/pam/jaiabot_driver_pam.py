#!/usr/bin/env python3
import atexit
import logging
import sys

import goby
from goby.middleware.protobuf.frontseat_data_pb2 import NodeStatus
from jaiabot.messages.mission_pb2 import MissionReport
from jaiabot_driver_pam_goby import SingleThreadApplication, groups
from jaiabot.messages.pam_pb2 import PamData, PamCommand, PamEvent, PamLevels
from pam import (AosPam, EpPam, LegacyPam, PamSimulator, PamStackType, PamState,
                 PAM_DETECT_TIMEOUT_SEC, detect_pam_stack_type)

log = logging.getLogger('jaiabot_driver_pam')


class JaiabotDriverPam(SingleThreadApplication):
    def __init__(self):
        super().__init__(loop_frequency_hertz=self.cfg.status_frequency)
        goby.glog.install()

        self._position = None
        self._mission = None
        if self.cfg.simulate:
            self._pam = PamSimulator()
        elif self.cfg.pam_type == 'aos':
            self._pam = AosPam(self.cfg.aos, lambda: self._position, lambda: self._mission)
            atexit.register(self._pam.close)
            self.interprocess().subscribe(groups.node_status, NodeStatus, self._on_node_status)
            self.interprocess().subscribe(groups.mission_report, MissionReport,
                                          self._on_mission_report)
        else:
            self._pam = self._detect_pam()
        self._responding = True
        self._problem = None

        self.interprocess().subscribe(groups.pam, PamCommand, self._on_command)

    def _detect_pam(self):
        connection_type = self.cfg.connection_type
        log.info(f'Waiting up to {PAM_DETECT_TIMEOUT_SEC}s to detect the PAM stack type')
        pam_stack_type = detect_pam_stack_type(connection_type)
        if pam_stack_type is None:
            log.error('No PAM recorder enumerated over USB')
            sys.exit(1)

        log.info(f'Detected {pam_stack_type.value} PAM stack')
        if pam_stack_type == PamStackType.EP:
            return EpPam()
        return LegacyPam(connection_type)

    def _on_node_status(self, status: NodeStatus) -> None:
        fix = status.global_fix
        # Fusion reports 0, 0 until its first GPS fix
        has_fix = status.HasField('global_fix') and (fix.lat, fix.lon) != (0, 0)
        self._position = {'lat': fix.lat, 'lon': fix.lon} if has_fix else None

    def _on_mission_report(self, report: MissionReport) -> None:
        # Set only while the bot is in a mission
        if report.HasField('mission_command_time'):
            self._mission = {'mission_command_time': report.mission_command_time,
                             'command_from_hub_id': report.command_from_hub_id}
        else:
            self._mission = None

    def _on_command(self, command: PamCommand) -> None:
        log.debug(f'received command: {command}')
        if command.type == PamCommand.CMD_STATUS:
            self._publish_state()
        elif command.type == PamCommand.CMD_START:
            self._pam.startDevice()
        elif command.type == PamCommand.CMD_STOP:
            self._pam.stopDevice()

    def _set_problem(self, problem):
        """Logs only when the reason for not responding changes."""
        self._responding = problem is None
        if problem != self._problem:
            if problem is None:
                log.info('PAM recorder is responding again')
            else:
                log.warning(problem)
            self._problem = problem

    def _publish_state(self):
        try:
            pam_state = self._pam.getState()
        except Exception as e:
            self._set_problem(f'could not read PAM state: {e}')
            return

        if pam_state is None:
            self._set_problem('PAM state is None')
            return

        # Still published, but the recorder can't record without a usable SD card
        if pam_state == PamState.SD_MOUNT.value:
            self._set_problem('PAM recorder has no usable SD card')
        elif hasattr(self._pam, 'streaming') and not self._pam.streaming():
            self._set_problem('No audio arriving from the PAM recorder')
        else:
            self._set_problem(None)
        data = PamData(pam_state=pam_state)
        if hasattr(self._pam, 'status'):
            for field, value in self._pam.status().items():
                setattr(data, field, value)
        log.debug(f'state: {data}')
        self.interprocess().publish(groups.pam, data)

    def _publish_sound(self):
        levels, events = self._pam.takeSound()
        for level in levels:
            message = PamLevels(time=round(level.time * 1e6), duration=level.duration,
                                band_center=level.band_center, band_level=level.band_level,
                                detection_level=level.detection_level,
                                detection_peak=level.detection_peak)
            if level.background_level is not None:
                message.background_level = level.background_level
            if level.peak_background is not None:
                message.peak_background = level.peak_background
            self.interprocess().publish(groups.pam_levels, message)
        for event, position in events:
            message = PamEvent(start_time=round(event.start_time * 1e6), duration=event.duration,
                               peak_level=event.peak_level,
                               background_level=event.background_level,
                               peak_excess=event.peak_excess, band_low=event.band_low,
                               band_high=event.band_high, transient=event.transient)
            if position is not None:
                message.location.lat, message.location.lon = position['lat'], position['lon']
            self.interprocess().publish(groups.pam_event, message)

    def loop(self):
        self._publish_state()
        if hasattr(self._pam, 'takeSound'):
            self._publish_sound()

    def health(self, health):
        from goby.middleware.protobuf import coroner_pb2
        from jaiabot.messages import health_pb2

        if not self._responding:
            health.state = coroner_pb2.HEALTH__DEGRADED
            health.Extensions[health_pb2.jaiabot_thread].warning.append(
                health_pb2.WARNING__NOT_RESPONDING__JAIABOT_PAM_DRIVER)


if __name__ == '__main__':
    sys.exit(goby.run(JaiabotDriverPam))
