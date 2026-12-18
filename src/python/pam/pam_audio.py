"""Saves the AOS recorder's audio stream, as udp_to_shm leaves it in shared memory, to WAV files
with a JSON file of details beside each."""
import json
import logging
import os
import shutil
import struct
import threading
import time
from collections import namedtuple
from datetime import datetime, timezone

log = logging.getLogger('pam')

# udp_to_shm prefixes each packet with the packet size (low 16 bits) and the time it arrived
# (in 16 us units, above them)
SHM_HEADER = struct.Struct('<Q')
# magic, channels, sequence number, sample rate, flags, timestamp low 16 bits, timestamp high bits
PACKET_HEADER = struct.Struct('<BBHfHHI')
ACOUSTIC_MAGIC = 0x45
SAMPLE_FORMAT_MASK = 0x7
SAMPLE_FORMAT_S16 = 0
BYTES_PER_SAMPLE = 2
WAV_HEADER_BYTES = 44

# The header and details are rewritten this often, so a power cut loses only these last seconds
FLUSH_SEC = 5.0
# Longer gaps start a new file rather than filling the old one with silence
MAX_FILLED_GAP_SEC = 2.0
# Present while recording is on, so it resumes after the driver or the bot restarts
RECORDING_MARKER = '.recording'
# A recorder whose clock was never set reports times from 2000
EARLIEST_VALID_TIME = datetime(2020, 1, 1, tzinfo=timezone.utc).timestamp()

AcousticPacket = namedtuple('AcousticPacket',
                            ('seqnum', 'sample_rate', 'channels', 'end_time', 'received', 'samples'))


def parse(payload):
    """An AcousticPacket from one shared-memory slot, or None for anything else the recorder
    sends (text replies, other sample formats)."""
    if len(payload) < SHM_HEADER.size + PACKET_HEADER.size:
        return None
    (logging_header,) = SHM_HEADER.unpack_from(payload)
    size = logging_header & 0xFFFF
    received = (logging_header >> 16) * 16 / 1e6
    packet = payload[SHM_HEADER.size:SHM_HEADER.size + size]
    if len(packet) < PACKET_HEADER.size:
        return None

    magic, channels, seqnum, sample_rate, flags, ts_low, ts_high = PACKET_HEADER.unpack_from(packet)
    samples = bytes(packet[PACKET_HEADER.size:])
    if (magic != ACOUSTIC_MAGIC or channels == 0 or flags & SAMPLE_FORMAT_MASK != SAMPLE_FORMAT_S16
            or not samples or len(samples) % (channels * BYTES_PER_SAMPLE)):
        return None

    # the recorder stamps a packet with the time just after its last sample
    end_time = ((ts_high << 16) | ts_low) * 16 / 1e6
    return AcousticPacket(seqnum, round(sample_rate), channels, end_time, received, samples)


def frames_in(packet):
    return len(packet.samples) // (packet.channels * BYTES_PER_SAMPLE)


def iso(timestamp):
    return datetime.fromtimestamp(timestamp, timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


class WavFile:
    """16-bit PCM WAV whose sizes are kept current by rewrite_header()."""

    def __init__(self, path, sample_rate, channels):
        self.path = path
        self.sample_rate = sample_rate
        self.channels = channels
        self.data_bytes = 0
        self._file = open(path, 'wb')
        self.rewrite_header()

    def write(self, samples):
        self._file.write(samples)
        self.data_bytes += len(samples)

    def rewrite_header(self):
        block_align = self.channels * BYTES_PER_SAMPLE
        header = struct.pack('<4sI4s4sIHHIIHH4sI',
                             b'RIFF', WAV_HEADER_BYTES - 8 + self.data_bytes, b'WAVE',
                             b'fmt ', 16, 1, self.channels, self.sample_rate,
                             self.sample_rate * block_align, block_align, BYTES_PER_SAMPLE * 8,
                             b'data', self.data_bytes)
        end = self._file.tell()
        self._file.seek(0)
        self._file.write(header)
        self._file.seek(max(end, WAV_HEADER_BYTES))
        self._file.flush()
        os.fsync(self._file.fileno())

    def close(self):
        self.rewrite_header()
        self._file.close()


class AudioRecorder:
    """Writes the packets it is given to WAV files while recording is on: one file per recording,
    split every file_duration_sec, with short gaps filled with silence."""

    def __init__(self, directory, bot_id, fleet_id, file_duration_sec, min_free_bytes,
                 position=lambda: None, mission=lambda: None, recorder=lambda: None,
                 monotonic=time.monotonic):
        self.directory = directory
        self.prefix = f'bot{bot_id}_fleet{fleet_id}'
        self.bot_id = bot_id
        self.fleet_id = fleet_id
        self.file_duration_sec = file_duration_sec
        self.min_free_bytes = min_free_bytes
        self.position = position
        self.mission = mission
        self.recorder = recorder
        self.monotonic = monotonic

        self._lock = threading.Lock()
        self._marker = os.path.join(directory, RECORDING_MARKER)
        self._recording = os.path.exists(self._marker)
        if self._recording:
            log.warning('Resuming the PAM recording that was running before the driver restarted')
        self._wav = None
        self._details = None
        self._last_seqnum = None
        self._last_flush = None
        self._low_storage = False

    @property
    def recording(self):
        return self._recording

    @property
    def low_storage(self):
        return self._low_storage

    def status(self):
        with self._lock:
            status = {
                'recording': self._recording,
                'free_gb': self._free_bytes() / 1e9,
                'low_storage': self._low_storage,
                # Unset numbers come out as their maximum in HDF5, which reads as heavy loss
                'dropped_packets': 0,
            }
            if self._wav is not None:
                status['audio_file'] = os.path.basename(self._wav.path)
                status['dropped_packets'] = self._details['dropped_packets']
            return status

    def set_recording(self, recording):
        with self._lock:
            self._recording = recording
            if recording:
                os.makedirs(self.directory, exist_ok=True)
                open(self._marker, 'w').close()
            else:
                self._close('recording stopped')
                if os.path.exists(self._marker):
                    os.remove(self._marker)

    def add(self, packet):
        with self._lock:
            last_seqnum, self._last_seqnum = self._last_seqnum, packet.seqnum
            if not self._recording:
                return

            if self._wav is not None:
                missing = (packet.seqnum - last_seqnum - 1) % 65536 if last_seqnum is not None else 0
                if (packet.sample_rate, packet.channels) != (self._wav.sample_rate, self._wav.channels):
                    self._close('sample rate changed')
                elif missing * frames_in(packet) / packet.sample_rate > MAX_FILLED_GAP_SEC:
                    self._close('stream gap')
                else:
                    if missing:
                        self._fill(missing, packet)
                    if self._wav.data_bytes >= self._split_bytes():
                        self._close('split')

            if self._wav is None and not self._open(packet):
                return

            self._wav.write(packet.samples)
            self._details['end_time'] = packet.end_time
            if self.monotonic() - self._last_flush >= FLUSH_SEC:
                self._flush()

    def close(self, reason):
        with self._lock:
            self._close(reason)

    def _split_bytes(self):
        return self.file_duration_sec * self._wav.sample_rate * self._wav.channels * BYTES_PER_SAMPLE

    def _fill(self, missing, packet):
        silence = bytes(missing * len(packet.samples))
        self._wav.write(silence)
        self._details['dropped_packets'] += missing
        self._details['silence_filled_sec'] += missing * frames_in(packet) / packet.sample_rate

    def _free_bytes(self):
        os.makedirs(self.directory, exist_ok=True)
        return shutil.disk_usage(self.directory).free

    def _has_space(self):
        enough = self._free_bytes() >= self.min_free_bytes
        if not enough and not self._low_storage:
            log.error(f'Not recording PAM audio: less than {self.min_free_bytes / 1e9:g} GB free '
                      f'in {self.directory}')
        elif enough and self._low_storage:
            log.warning(f'Recording PAM audio again: space freed in {self.directory}')
        self._low_storage = not enough
        return enough

    def _open(self, packet):
        if not self._has_space():
            return False

        duration = frames_in(packet) / packet.sample_rate
        if packet.end_time >= EARLIEST_VALID_TIME:
            start, time_source = packet.end_time - duration, 'recorder'
        else:
            start, time_source = packet.received - duration, 'bot'

        stem = f"{self.prefix}_{datetime.fromtimestamp(start, timezone.utc).strftime('%Y%m%dT%H%M%SZ')}"
        suffix = 0
        while os.path.exists(os.path.join(self.directory, self._name(stem, suffix) + '.wav')):
            suffix += 1
        name = self._name(stem, suffix)

        self._wav = WavFile(os.path.join(self.directory, name + '.wav'), packet.sample_rate,
                            packet.channels)
        mission = self.mission() or {}
        self._details = {
            'audio_file': name + '.wav',
            'bot_id': self.bot_id,
            'fleet_id': self.fleet_id,
            'sample_rate': packet.sample_rate,
            'channels': packet.channels,
            'sample_format': 's16le',
            'time_source': time_source,
            'start_time': start,
            'end_time': packet.end_time,
            'start_position': self.position(),
            'end_position': None,
            # The hub knows the mission's name by bot ID and the time it sent the mission
            'mission_command_time': mission.get('mission_command_time'),
            'command_from_hub_id': mission.get('command_from_hub_id'),
            'firmware_version': None,
            'board_serial': None,
            'dropped_packets': 0,
            'silence_filled_sec': 0.0,
            'end_reason': None,
        }
        self._last_flush = self.monotonic()
        self._write_details()
        log.info(f'Recording PAM audio to {self._wav.path}')
        return True

    @staticmethod
    def _name(stem, suffix):
        return stem if suffix == 0 else f'{stem}_{suffix}'

    def _flush(self):
        self._last_flush = self.monotonic()
        self._wav.rewrite_header()
        if not self._has_space():
            self._close('low storage')
            return
        self._write_details()

    def _write_details(self):
        # The recorder may answer the version request only after its audio starts arriving
        recorder = self.recorder() or {}
        for field in ('firmware_version', 'board_serial'):
            if self._details[field] is None:
                self._details[field] = recorder.get(field)
        details = dict(self._details)
        details['end_position'] = self.position()
        details['duration_sec'] = self._wav.data_bytes / (
            self._wav.sample_rate * self._wav.channels * BYTES_PER_SAMPLE)
        details['start_time'] = iso(details['start_time'])
        details['end_time'] = iso(details['end_time'])
        path = os.path.splitext(self._wav.path)[0] + '.json'
        with open(path + '.tmp', 'w') as f:
            json.dump(details, f, indent=2)
            f.write('\n')
        os.replace(path + '.tmp', path)

    def _close(self, reason):
        if self._wav is None:
            return
        self._details['end_reason'] = reason
        self._write_details()
        self._wav.close()
        log.info(f'Closed {self._wav.path} ({reason})')
        self._wav = None
        self._details = None


class AudioStream(threading.Thread):
    """Reads udp_to_shm's shared memory and hands each packet to the recorder, then to each
    listener, reattaching whenever udp_to_shm restarts."""

    POLL_SEC = 0.05
    ATTACH_RETRY_SEC = 0.5

    def __init__(self, shm_name, recorder, listeners=()):
        super().__init__(name='pam_audio', daemon=True)
        self.shm_name = shm_name
        self.recorder = recorder
        self.listeners = list(listeners)
        self._failed_listeners = set()
        self.started_at = time.monotonic()
        self.last_packet_at = None
        self._stop_requested = threading.Event()

    def receiving(self, timeout_sec):
        last = self.last_packet_at or self.started_at
        return time.monotonic() - last < timeout_sec

    def stop(self):
        self._stop_requested.set()
        self.join(timeout=2)

    def run(self):
        import shared_memory_ringbuffer_reader as reader

        shm = None
        while not self._stop_requested.is_set():
            if shm is None:
                shm = reader.shared_memory_ringbuffer_reader_init(self.shm_name)
                if shm is None:
                    self._stop_requested.wait(self.ATTACH_RETRY_SEC)
                continue

            try:
                if not reader.shared_memory_ringbuffer_reader_has_kept_up(shm):
                    raise RuntimeError('reader lapped')
                payload = reader.shared_memory_ringbuffer_reader_recv(shm)
            except RuntimeError as error:
                log.warning(f'PAM audio fell behind udp_to_shm, reattaching: {error}')
                shm = None
                continue

            if payload is None:
                if not reader.pid_is_still_alive(shm.pid):
                    shm = None
                self._stop_requested.wait(self.POLL_SEC)
                continue

            packet = parse(payload)
            if packet is not None:
                self.last_packet_at = time.monotonic()
                self.recorder.add(packet)
                self._tell_listeners(packet)

        self.recorder.close('shutdown')

    def _tell_listeners(self, packet):
        # A failing listener must not stop the audio being saved
        for listener in self.listeners:
            try:
                listener.add(packet)
            except Exception:
                if listener not in self._failed_listeners:
                    log.exception(f'{type(listener).__name__} failed on a PAM audio packet')
                    self._failed_listeners.add(listener)
