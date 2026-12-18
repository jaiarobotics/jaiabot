import glob
import logging
import os
import re
import serial
import socket
import termios
import time

from datetime import datetime
from enum import Enum
from threading import Lock

from pam_audio import AudioRecorder, AudioStream
from pam_levels import SoundMonitor

logging.basicConfig(format='%(asctime)s %(levelname)10s %(message)s')
log = logging.getLogger('pam')


class PamState(Enum):
    BOOTING = 0
    OCTOSPI = 1
    SD_INIT = 2
    SD_MOUNT = 3
    SD_CREATE = 4
    PSSI_EN = 5
    READY = 6
    START = 7
    STOP = 8
    RUNNING = 9

class PamCommands(Enum):
    CMD_START = b'$REC,START'
    CMD_STOP = b'$REC,STOP'
    CMD_STORAGE = b'$REC,STORAGE'
    CMD_ACK = b'$REC,ACK'
    CMD_STATUS = b'$REC,STATUS'
    CMD_CH = b'$REC,CH'
    CMD_FREQ = b'$REC,FREQ'
    CMD_TIME = b'$REC,TIME'
    CMD_VER = b'$REC,VER'
    CMD_HELP = b'$REC,HELP'

class EarCommands(Enum):
    CMD_START = b'$EAR,RECORD,ON'
    CMD_STOP = b'$EAR,RECORD,OFF'
    CMD_STORAGE = b'$EAR,STORAGE'
    CMD_ACK = b'$EAR,ACK'
    CMD_STATUS = b'$EAR,STATUS'
    CMD_CH = b'$EAR,CH'
    CMD_FREQ = b'$EAR,FREQ'
    CMD_TIME = b'$EAR,TIME'
    CMD_VER = b'$EAR,VER'
    CMD_HELP = b'$EAR,HELP'
    # EP only: GET of RECORD (ON/OFF), used to derive the recorder state
    CMD_RECORD = b'$EAR,RECORD'

class PamStackType(Enum):
    LEGACY = 'Legacy ($REC)'
    EP = 'EP ($EAR)'
    AOS = 'AOS ($PCFG)'

# Edge Processing (EP) recorders enumerate two USB serial ports named
# DBV_EAR_STREAM and DBV_EAR_CMD, and take $EAR,KEY[,VALUE] commands on the CMD
# port (replies: $RSP,KEY,VALUE). Legacy recorders take $REC on /dev/ttyACM0
# over USB, or on /dev/pam-stack over UART.
EAR_INTERFACES = ('DBV_EAR_STREAM', 'DBV_EAR_CMD')
REPLY_TIMEOUT_SEC = 2.0
# A recorder that is unplugged or resets says nothing, so its state is asked for again this often
STATE_REFRESH_SEC = 5.0
LEGACY_USB_PORT = '/dev/ttyACM0'
LEGACY_UART_PORT = '/dev/pam-stack'
SERIAL_BAUD = 115200

# How long to wait at startup for a USB recorder to enumerate, and how long a
# USB recorder must be present without EP interfaces before it's taken as legacy
PAM_DETECT_TIMEOUT_SEC = 30.0
PAM_DETECT_SETTLE_SEC = 5.0
PAM_DETECT_POLL_SEC = 0.5

def find_ear_ports() -> dict[str, str]:
    """Map EP interface name -> /dev/ttyACM* for an EP recorder, if one is enumerated."""
    ports = {}
    for path in glob.glob('/sys/class/tty/ttyACM*/device/interface'):
        try:
            with open(path) as f:
                name = f.read().strip()
        except OSError:
            continue
        if name in EAR_INTERFACES:
            ports[name] = '/dev/' + path.split('/')[4]
    return ports

def detect_pam_stack_type(connection_type) -> PamStackType | None:
    """Determine the PAM stack type once, at startup. Returns PamStackType or None if no recorder is present."""
    if connection_type == 'uart':
        return PamStackType.LEGACY

    deadline = time.monotonic() + PAM_DETECT_TIMEOUT_SEC
    legacy_port_seen_at = None
    while time.monotonic() < deadline:
        if find_ear_ports():
            return PamStackType.EP

        if not os.path.exists(LEGACY_USB_PORT):
            legacy_port_seen_at = None
        elif legacy_port_seen_at is None:
            legacy_port_seen_at = time.monotonic()
        elif time.monotonic() - legacy_port_seen_at >= PAM_DETECT_SETTLE_SEC:
            return PamStackType.LEGACY

        time.sleep(PAM_DETECT_POLL_SEC)

    return None

def parse_version(text) -> dict:
    """firmware_version and board_serial from the AOS recorder's undocumented `version`
    reply, e.g. 'scari_usb: built from d728b8f (20261130T1836Z) (333 h ago)' and
    'scari: serial number 2CCA0769 4D06B437'. Whatever isn't recognised is left out."""
    version = {}
    if built := re.search(r'built from (\S+) \((\S+)\)', text):
        version['firmware_version'] = f'{built[1]} {built[2]}'
    if serial_number := re.search(r'serial number ([0-9A-Fa-f ]+?)\s*$', text, re.MULTILINE):
        version['board_serial'] = serial_number[1]
    return version


def nmea_checksum(body) -> str:
    checksum = 0
    for c in body.encode('utf-8'):
        checksum ^= c
    return f"{checksum:02X}"

def gpzda(with_checksum) -> str:
    """$GPZDA time message. EP recorders get the NMEA checksum, as in the EP user
    guide example; legacy recorders have always been sent a bare '*'."""
    body = datetime.utcnow().strftime("GPZDA,%H%M%S.00,%d,%m,%Y,00,00")
    if not with_checksum:
        return f"${body}*"
    return f"${body}*{nmea_checksum(body)}"

class PamCommon:
    """Behavior shared by both PAM stack types. Use LegacyPam or EpPam, chosen
    once at startup with detect_pam_stack_type()."""
    PAM_STACK_TYPE: PamStackType
    COMMANDS: type
    SERIAL_TIMEOUT_SEC = None
    GPZDA_WITH_CHECKSUM = False

    def __init__(self):
        log.info(f'Device: MAI {self.PAM_STACK_TYPE.value}')

        self.is_setup = False
        self.pam_state = None
        self.uart = None
        self.sensor = None
        self._lock = Lock()
        self._state_read_at = None

    def setup(self) -> None:
        if not self.is_setup:
            try:
                log.debug('We are not setup')

                self.uart = self._findPort()
                if self.uart is None:
                    return

                try:
                    self.sensor = serial.Serial(self.uart, SERIAL_BAUD,
                                                timeout=self.SERIAL_TIMEOUT_SEC)
                    log.info(f"{self.PAM_STACK_TYPE.value} recorder on {self.uart}")
                except serial.serialutil.SerialException as error:
                    log.warning(f'Could not open {self.uart}, will retry: {error}')
                    return

                self.is_setup = True

                log.debug('Connected, Done with setup, Get Status')

                self.getStatus()

            except Exception as error:
                self.is_setup = False
                log.warning(f"Error trying to setup driver! {error}")

    def sendCMD(self, command) -> list[str] | None:
        """Thread-safe sendCMD function. Takes a member of this recorder's COMMANDS
        enum, or a raw str line such as $GPZDA."""
        if not self.is_setup:
            self.setup()
        if not self.is_setup:
            log.warning("Device is not set up. Command not sent.")
            return None

        with self._lock:
            return self._send(command)

    def getStatus(self) -> None:
        if not self.is_setup:
            self.setup()
        if not self.is_setup:
            return

        log.info("Get Status From PAM")
        self._state_read_at = time.monotonic()
        self._readStatus()

    def getState(self) -> int | None:
        if not self.is_setup:
            self.setup()
        elif (self.pam_state is None or self._state_read_at is None
              or time.monotonic() - self._state_read_at >= STATE_REFRESH_SEC):
            self.getStatus()

        log.debug(f'State: {self.pam_state}')
        return self.pam_state

    def _lost(self) -> None:
        """The recorder dropped off (unplugged or reset); set up again on next use."""
        log.warning(f'Lost {self.PAM_STACK_TYPE.value} recorder on {self.uart}')
        self.is_setup = False
        self.pam_state = None
        if self.sensor is not None:
            self.sensor.close()

    def startDevice(self) -> None:
        if not self.is_setup:
            self.setup()

        try:
            log.debug("Attempting Starting PAM")
            if self.pam_state != PamState.RUNNING.value:
                log.debug("Starting PAM")
                self.sendCMD(gpzda(with_checksum=self.GPZDA_WITH_CHECKSUM))
                self.sendCMD(self.COMMANDS.CMD_START)
                self.getStatus()

        except Exception as error:
            log.warning(f"Error trying to start device {error}")

    def stopDevice(self) -> None:
        if not self.is_setup:
            self.setup()

        try:
            log.debug("Attempting Stopping PAM")
            if self.pam_state != PamState.READY.value:
                log.debug("Stopping PAM")
                self.sendCMD(self.COMMANDS.CMD_STOP)
                self.getStatus()

        except Exception as error:
            log.warning(f"Error trying to stop device {error}")

class LegacyPam(PamCommon):
    """Legacy recorder: $REC commands, write-only sends; the STATUS reply ($ECHO,...,STATE)
    is read against a deadline."""
    PAM_STACK_TYPE = PamStackType.LEGACY
    COMMANDS = PamCommands
    SERIAL_TIMEOUT_SEC = 0.2

    def __init__(self, connection_type):
        self.connection_type = connection_type
        super().__init__()

    def _findPort(self) -> str | None:
        port = LEGACY_UART_PORT if self.connection_type == 'uart' else LEGACY_USB_PORT
        if not os.path.exists(port):
            log.warning(f'{port} not present, will retry')
            return None
        return port

    def _send(self, command) -> None:
        """Not thread-safe; caller must hold _lock. The caller reads any reply."""
        message = command.value if isinstance(command, PamCommands) else command.encode('utf-8')
        time.sleep(0.01)
        try:
            self.sensor.write(message)
        except (serial.SerialException, OSError, termios.error):
            self._lost()
        return None

    def _readStatus(self) -> None:
        self.sendCMD(PamCommands.CMD_STATUS)
        if not self.is_setup:
            return

        try:
            deadline = time.monotonic() + REPLY_TIMEOUT_SEC
            while time.monotonic() < deadline:
                reply = self.sensor.readline().decode('utf-8', errors='replace').strip()
                if not reply:
                    continue
                log.debug(reply)
                if 'ERROR' in reply:
                    log.warning(f'$REC,STATUS -> {reply}')
                    self.pam_state = None
                    return
                if reply.startswith('$ECHO'):
                    try:
                        self.pam_state = int(reply.split(',')[-1])
                        return
                    except ValueError:
                        log.warning(f'No state in {reply}')
        except (serial.SerialException, OSError, termios.error):
            self._lost()
            return

        log.warning('No reply to $REC,STATUS')
        self.pam_state = None

class EpPam(PamCommon):
    """Edge Processing recorder: $EAR commands on the DBV_EAR_CMD port, with each
    command's $RSP reply read against a deadline."""
    PAM_STACK_TYPE = PamStackType.EP
    COMMANDS = EarCommands
    SERIAL_TIMEOUT_SEC = 0.2
    GPZDA_WITH_CHECKSUM = True

    def _findPort(self) -> str | None:
        # Looked up on every setup, as the port can change when the recorder resets
        port = find_ear_ports().get('DBV_EAR_CMD')
        if port is None:
            log.warning('EP recorder CMD port not present, will retry')
        return port

    def _send(self, command) -> list[str] | None:
        """Not thread-safe; caller must hold _lock. For EarCommands, waits for the
        $RSP,KEY reply and returns the fields after KEY; None on an error reply or
        no reply."""
        if isinstance(command, EarCommands):
            line = command.value.decode('utf-8')
            return self._sendLine(line, reply_key=line.split(',')[1])
        return self._sendLine(command)

    def _sendLine(self, line, reply_key=None) -> list[str] | None:
        """Not thread-safe; caller must hold _lock. Send one command line. With
        reply_key, wait for its $RSP,KEY reply and return the fields after KEY;
        None on an error reply or no reply."""
        try:
            self.sensor.reset_input_buffer()
            # The recorder takes each write as one complete command
            self.sensor.write(f"{line}\r\n".encode('utf-8'))
            if reply_key is None:
                return []

            deadline = time.monotonic() + REPLY_TIMEOUT_SEC
            while time.monotonic() < deadline:
                reply = self.sensor.readline().decode('utf-8', errors='replace').strip()
                if not reply:
                    continue
                log.debug(reply)
                fields = reply.split(',')
                if fields[:2] == ['$RSP', reply_key]:
                    return fields[2:]
                if fields[:3] == ['$RSP', 'ERROR', reply_key]:
                    log.warning(f'{line} -> {reply}')
                    return None
        except (serial.SerialException, OSError, termios.error):
            self._lost()
            return None

        log.warning(f'No reply to {line}')
        return None

    def _readStatus(self) -> None:
        """EP STATUS values don't match PamState (an idle EP recorder reports 5,
        legacy READY is 6), so derive the legacy state from RECORD and STORAGE."""
        try:
            record = self.sendCMD(EarCommands.CMD_RECORD)
            if record is None:
                self.pam_state = None
            elif record[0] == 'ON':
                self.pam_state = PamState.RUNNING.value
            else:
                storage = self.sendCMD(EarCommands.CMD_STORAGE)
                if storage is None:
                    self.pam_state = None
                elif int(storage[0]) > 0:
                    self.pam_state = PamState.READY.value
                else:
                    # No SD card (or no free space), so it can't record
                    self.pam_state = PamState.SD_MOUNT.value
            log.debug(f'State: {self.pam_state}')

        except Exception as error:
            # e.g. a $RSP with no value; don't keep reporting the previous state
            self.pam_state = None
            log.warning(f"Error trying to get status! {error}")

class AosPam:
    """AOS SCARI recorder: commands as UDP lines over its USB network link. Each
    $PCFG sets the whole configuration and is echoed back once acted upon, and a
    repeated one changes nothing, so resending it also checks the recorder is there."""
    PAM_STACK_TYPE = PamStackType.AOS

    def __init__(self, aos_cfg, position=lambda: None, mission=lambda: None):
        log.info(f'Device: {self.PAM_STACK_TYPE.value}')

        self.address = aos_cfg.address
        self.command_port = aos_cfg.command_port
        self.sample_rate = aos_cfg.sample_rate
        self.sd_backup = aos_cfg.sd_backup
        self.stream_timeout_sec = aos_cfg.stream_timeout_sec
        self.console_port = aos_cfg.console_port
        self.version = None

        self.is_setup = False
        self.pam_state = None
        self.recording = False
        self.sock = None
        self._lock = Lock()
        self._state_read_at = None
        self._acknowledged = True

        self.audio = AudioRecorder(aos_cfg.audio_dir, aos_cfg.bot_id, aos_cfg.fleet_id,
                                   aos_cfg.audio_file_duration_sec,
                                   aos_cfg.audio_min_free_gb * 1e9, position, mission,
                                   lambda: self.version)
        self.recording = self.audio.recording
        detector = aos_cfg.detector
        self.monitor = SoundMonitor(detector, position) if detector.enabled else None
        self.stream = AudioStream(aos_cfg.shm_name, self.audio,
                                  [self.monitor] if self.monitor else [])
        self.stream.start()

    def takeSound(self):
        """Band levels and (event, position) pairs since the last call."""
        return self.monitor.take() if self.monitor else ([], [])

    def streaming(self) -> bool:
        return self.stream.receiving(self.stream_timeout_sec)

    def status(self) -> dict:
        return {**self.audio.status(), 'streaming': self.streaming(), **(self.version or {})}

    def close(self) -> None:
        self.stream.stop()

    def setup(self) -> None:
        if not self.is_setup:
            self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            self.is_setup = True

    def pcfg(self, recording) -> str:
        # The stream to the bot stays on so the audio writer and the health checks always see it
        flags = ['usb'] + (['rec'] if recording and self.sd_backup else [])
        body = 'PCFG,' + ','.join([str(self.sample_rate)] + flags)
        return f"${body}*{nmea_checksum(body)}"

    def sendCMD(self, line, expect_echo=False) -> bool | None:
        """Send one command line. With expect_echo, True once the recorder echoes it back,
        False if it doesn't in time. None if the recorder can't be reached at all."""
        with self._lock:
            try:
                self.sock.sendto(f"{line}\n".encode('utf-8'), (self.address, self.command_port))
                if not expect_echo:
                    return True
                deadline = time.monotonic() + REPLY_TIMEOUT_SEC
                while (remaining := deadline - time.monotonic()) > 0:
                    self.sock.settimeout(remaining)
                    try:
                        data, (sender, _) = self.sock.recvfrom(4096)
                    except socket.timeout:
                        break
                    if sender != self.address:
                        continue
                    for reply in data.decode('utf-8', errors='replace').splitlines():
                        log.debug(reply)
                        if reply.strip() == line:
                            return True
            except OSError as error:
                # e.g. scari0 isn't up yet because the recorder isn't connected
                log.debug(f'Could not reach AOS recorder at {self.address}: {error}')
                return None

        return False

    def readVersion(self) -> dict:
        """Asks the recorder's console for its firmware version and serial number."""
        replies = []
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            try:
                sock.sendto(b"version\n", (self.address, self.console_port))
                deadline = time.monotonic() + REPLY_TIMEOUT_SEC
                while (remaining := deadline - time.monotonic()) > 0:
                    sock.settimeout(remaining)
                    data, (sender, _) = sock.recvfrom(4096)
                    if sender == self.address:
                        replies.append(data.decode('utf-8', errors='replace'))
                        version = parse_version(''.join(replies))
                        if len(version) == 2:
                            return version
            except (OSError, socket.timeout) as error:
                log.debug(f'No version reply from the AOS recorder: {error}')
        return parse_version(''.join(replies))

    def getStatus(self) -> None:
        self.setup()
        self._state_read_at = time.monotonic()
        line = self.pcfg(self.recording)
        # Sent with every check, so a recorder connected after startup still gets the time
        acknowledged = (self.sendCMD(gpzda(with_checksum=True)) is not None
                        and bool(self.sendCMD(line, expect_echo=True)))
        if acknowledged:
            self.pam_state = PamState.RUNNING.value if self.recording else PamState.READY.value
            # Asked again after every reconnect, as the recorder may have been reflashed
            if self.version is None:
                self.version = self.readVersion()
                if self.version:
                    log.info(f'AOS recorder {self.version}')
                else:
                    log.warning('Could not read the AOS recorder firmware version')
        else:
            self.pam_state = None
            self.version = None

        if acknowledged != self._acknowledged:
            self._acknowledged = acknowledged
            if acknowledged:
                log.info(f'AOS recorder at {self.address} acknowledged {line}')
            else:
                log.warning(f'No echo of {line} from the AOS recorder at {self.address}')

    def getState(self) -> int | None:
        if (not self.is_setup or self._state_read_at is None
                or time.monotonic() - self._state_read_at >= STATE_REFRESH_SEC):
            self.getStatus()
        return self.pam_state

    def startDevice(self) -> None:
        self._setRecording(True)

    def stopDevice(self) -> None:
        self._setRecording(False)

    def _setRecording(self, recording) -> None:
        self.recording = recording
        self.audio.set_recording(recording)
        self.getStatus()

class PamSimulator:
    def __init__(self):
        log.info('Device: Simulator')

    def setup(self) -> None:
        pass

    def sendCMD(self, message) -> None:
        pass

    def getStatus(self) -> None:
        pass

    def getState(self) -> int:
        return PamState.READY.value

    def startDevice(self) -> None:
        pass

    def stopDevice(self) -> None:
        pass
