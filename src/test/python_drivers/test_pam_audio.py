"""Writes synthetic AOS recorder packets, as udp_to_shm leaves them in shared memory, through
pam_audio's recorder and checks the WAV and JSON files it produces."""
import json
import os
import struct
import sys
import tempfile
import unittest
import wave

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'python', 'pam'))
import pam_audio  # noqa: E402

RATE = 31250
FRAMES = 512
PACKET_SEC = FRAMES / RATE
# 2026-12-10T20:00:00Z
T0 = 1796932800.0


def payload(seqnum, end_time, samples=None, magic=0x45, channels=1, received=None):
    if samples is None:
        samples = struct.pack(f'<{FRAMES * channels}h', *([seqnum % 100] * FRAMES * channels))
    ts = round(end_time * 1e6 / 16)
    packet = struct.pack('<BBHfHHI', magic, channels, seqnum % 65536, float(RATE), 0,
                         ts & 0xFFFF, ts >> 16) + samples
    received_units = round((end_time if received is None else received) * 1e6 / 16)
    return struct.pack('<Q', (received_units << 16) | len(packet)) + packet


class Clock:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t


class TestParse(unittest.TestCase):
    def test_acoustic_packet(self):
        packet = pam_audio.parse(payload(7, T0))
        self.assertEqual(packet.seqnum, 7)
        self.assertEqual(packet.sample_rate, RATE)
        self.assertEqual(packet.channels, 1)
        self.assertAlmostEqual(packet.end_time, T0, places=4)
        self.assertEqual(pam_audio.frames_in(packet), FRAMES)

    def test_other_packets_are_skipped(self):
        text = b'scari: rtc is set\r\n'
        self.assertIsNone(pam_audio.parse(struct.pack('<Q', len(text)) + text))
        self.assertIsNone(pam_audio.parse(payload(1, T0, magic=0x46)))
        self.assertIsNone(pam_audio.parse(payload(1, T0, samples=b'\x00')))


class TestAudioRecorder(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.dir = self._tmp.name
        self.clock = Clock()
        self.position = {'lat': 41.6, 'lon': -71.3}
        self.mission = None
        self.board = {'firmware_version': 'd728b8f 20261130T1836Z', 'board_serial': '2CCA0769 4D06B437'}
        self.recorder = self.make_recorder()
        self.seqnum = 0
        self.time = T0

    def tearDown(self):
        self.recorder.close('test finished')
        self._tmp.cleanup()

    def make_recorder(self, file_duration_sec=600, min_free_bytes=0):
        return pam_audio.AudioRecorder(self.dir, 2, 1, file_duration_sec, min_free_bytes,
                                       position=lambda: self.position,
                                       mission=lambda: self.mission,
                                       recorder=lambda: self.board, monotonic=self.clock)

    def feed(self, count, skip=0, recorder=None):
        for _ in range(count):
            self.seqnum += 1 + skip
            self.time += PACKET_SEC * (1 + skip)
            skip = 0
            self.clock.t += PACKET_SEC
            (recorder or self.recorder).add(pam_audio.parse(payload(self.seqnum, self.time)))

    def wavs(self):
        return sorted(f for f in os.listdir(self.dir) if f.endswith('.wav'))

    def details(self, wav_name):
        with open(os.path.join(self.dir, wav_name[:-4] + '.json')) as f:
            return json.load(f)

    def frames(self, wav_name):
        with wave.open(os.path.join(self.dir, wav_name)) as w:
            self.assertEqual((w.getnchannels(), w.getsampwidth(), w.getframerate()), (1, 2, RATE))
            return w.getnframes()

    def test_nothing_written_unless_recording(self):
        self.feed(10)
        self.assertEqual(self.wavs(), [])

    def test_one_recording(self):
        self.feed(5)
        self.recorder.set_recording(True)
        self.feed(100)
        self.position = {'lat': 41.7, 'lon': -71.2}
        self.recorder.set_recording(False)
        self.feed(5)

        [name] = self.wavs()
        self.assertEqual(name, 'bot2_fleet1_20261210T200000Z.wav')
        self.assertEqual(self.frames(name), 100 * FRAMES)
        details = self.details(name)
        self.assertEqual(details['end_reason'], 'recording stopped')
        self.assertEqual(details['time_source'], 'recorder')
        self.assertEqual(details['start_position'], {'lat': 41.6, 'lon': -71.3})
        self.assertEqual(details['end_position'], {'lat': 41.7, 'lon': -71.2})
        self.assertEqual(details['dropped_packets'], 0)
        self.assertAlmostEqual(details['duration_sec'], 100 * PACKET_SEC)
        self.assertEqual(details['start_time'], pam_audio.iso(T0 + 5 * PACKET_SEC))
        self.assertIsNone(details['mission_command_time'])
        self.assertIsNone(details['command_from_hub_id'])
        self.assertEqual(details['firmware_version'], 'd728b8f 20261130T1836Z')
        self.assertEqual(details['board_serial'], '2CCA0769 4D06B437')

    def test_mission_recorded_when_file_starts(self):
        self.mission = {'mission_command_time': 1796932700000000, 'command_from_hub_id': 1}
        self.recorder.set_recording(True)
        self.feed(10)
        self.mission = None
        self.feed(10)
        self.recorder.set_recording(False)

        [name] = self.wavs()
        details = self.details(name)
        self.assertEqual(details['mission_command_time'], 1796932700000000)
        self.assertEqual(details['command_from_hub_id'], 1)

    def test_recorder_version_read_after_file_starts(self):
        board, self.board = self.board, None
        self.recorder.set_recording(True)
        self.feed(10)
        self.board = board
        self.recorder.set_recording(False)

        [name] = self.wavs()
        details = self.details(name)
        self.assertEqual(details['firmware_version'], 'd728b8f 20261130T1836Z')
        self.assertEqual(details['board_serial'], '2CCA0769 4D06B437')

    def test_recording_resumes_after_restart(self):
        self.recorder.set_recording(True)
        self.feed(10)
        self.recorder.close('shutdown')

        self.recorder = self.make_recorder()
        self.assertTrue(self.recorder.recording)
        self.feed(10)
        self.assertEqual(len(self.wavs()), 2)

        self.recorder.set_recording(False)
        self.assertFalse(self.make_recorder().recording)

    def test_header_current_while_recording(self):
        self.recorder.set_recording(True)
        self.feed(int(pam_audio.FLUSH_SEC / PACKET_SEC) + 2)
        [name] = self.wavs()
        self.assertGreater(self.frames(name), 0)
        self.assertIsNone(self.details(name)['end_reason'])

    def test_short_gap_filled_with_silence(self):
        self.recorder.set_recording(True)
        self.feed(10)
        self.feed(1, skip=3)
        self.recorder.set_recording(False)

        [name] = self.wavs()
        self.assertEqual(self.frames(name), 14 * FRAMES)
        self.assertEqual(self.details(name)['dropped_packets'], 3)

    def test_long_gap_starts_new_file(self):
        self.recorder.set_recording(True)
        self.feed(10)
        self.feed(1, skip=int(pam_audio.MAX_FILLED_GAP_SEC / PACKET_SEC) + 1)
        self.recorder.set_recording(False)

        first, second = self.wavs()
        self.assertEqual(self.details(first)['end_reason'], 'stream gap')
        self.assertEqual(self.frames(second), FRAMES)

    def test_split(self):
        recorder = self.make_recorder(file_duration_sec=1)
        recorder.set_recording(True)
        self.feed(int(2.5 / PACKET_SEC), recorder=recorder)
        recorder.set_recording(False)

        names = self.wavs()
        self.assertEqual(len(names), 3)
        self.assertEqual([self.details(n)['end_reason'] for n in names],
                         ['split', 'split', 'recording stopped'])

    def test_unset_recorder_clock_uses_bot_time(self):
        self.recorder.set_recording(True)
        self.seqnum += 1
        self.recorder.add(pam_audio.parse(payload(self.seqnum, 946684800.0, received=T0)))
        self.recorder.set_recording(False)

        [name] = self.wavs()
        self.assertEqual(self.details(name)['time_source'], 'bot')
        self.assertTrue(name.startswith('bot2_fleet1_20261210T'))

    def test_low_storage(self):
        recorder = self.make_recorder(min_free_bytes=float('inf'))
        recorder.set_recording(True)
        self.feed(10, recorder=recorder)
        self.assertEqual(self.wavs(), [])
        self.assertTrue(recorder.low_storage)
        self.assertTrue(recorder.status()['low_storage'])

    def test_status(self):
        status = self.recorder.status()
        self.assertEqual((status['recording'], status['low_storage']), (False, False))
        self.assertGreater(status['free_gb'], 0)
        self.assertNotIn('audio_file', status)
        self.assertEqual(status['dropped_packets'], 0)

        self.recorder.set_recording(True)
        self.feed(5)
        self.feed(1, skip=3)
        status = self.recorder.status()
        self.assertTrue(status['recording'])
        self.assertEqual(status['audio_file'], self.wavs()[0])
        self.assertEqual(status['dropped_packets'], 3)

        self.recorder.set_recording(False)
        self.assertNotIn('audio_file', self.recorder.status())


if __name__ == '__main__':
    unittest.main()
