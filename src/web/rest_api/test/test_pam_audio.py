#!/usr/bin/env python3

# Runs without a hub or bot: python3 -m unittest test_pam_audio, with src/web/rest_api and the
# compiled jaiabot messages on PYTHONPATH. Needs rsync.

import json
import os
import tempfile
import threading
import time
import unittest

from jaiabot.messages.rest_api_pb2 import PamAudioRecording, PamAudioTransfer
from v1 import pam_audio

BOT_ID = 2
MISSION_COMMAND_TIME = 1_797_000_000_000_000


def details(name, end_reason='recording stopped', mission_command_time=None, position=None):
    return {
        'audio_file': name + '.wav',
        'bot_id': BOT_ID,
        'fleet_id': 1,
        'sample_rate': 31250,
        'channels': 1,
        'sample_format': 's16le',
        'time_source': 'recorder',
        'start_time': '2026-12-15T18:48:26.413Z',
        'end_time': '2026-12-15T18:49:15.450Z',
        'start_position': position,
        'end_position': position,
        'mission_command_time': mission_command_time,
        'command_from_hub_id': 1 if mission_command_time else None,
        'firmware_version': 'd728b8f 20261130T1836Z',
        'board_serial': '2CCA0769 4D06B437',
        'dropped_packets': 0,
        'silence_filled_sec': 0.0,
        'end_reason': end_reason,
        'duration_sec': 49.037312,
    }


class PamAudioTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.bot_dir = os.path.join(self.tmp.name, 'bot', 'pam_audio')
        self.hub_dir = os.path.join(self.tmp.name, 'hub', 'pam_audio')
        os.makedirs(self.bot_dir)
        self.link = pam_audio.BotLink(None)
        self.missions = {}

    def tearDown(self):
        self.tmp.cleanup()

    def record(self, name, sub='', age=600, **kwargs):
        directory = os.path.join(self.bot_dir, sub)
        os.makedirs(directory, exist_ok=True)
        wav = os.path.join(directory, name + '.wav')
        with open(wav, 'wb') as f:
            f.write(b'\0' * 1000)
        with open(os.path.join(directory, name + '.json'), 'w') as f:
            json.dump(details(name, **kwargs), f)
        then = time.time() - age
        os.utime(wav, (then, then))

    def mission_name(self, bot_id, mission_command_time):
        return self.missions.get((bot_id, mission_command_time))

    def list(self):
        recordings = pam_audio.list_recordings(self.link, BOT_ID, self.mission_name,
                                               self.bot_dir, self.hub_dir)
        return {r.audio_file: r for r in recordings}

    def test_lists_recordings_with_their_details(self):
        self.missions[(BOT_ID, MISSION_COMMAND_TIME)] = 'Survey A'
        self.record('a', mission_command_time=MISSION_COMMAND_TIME,
                    position={'lat': 41.66, 'lon': -71.27})

        recording = self.list()['a.wav']

        self.assertEqual(recording.state, PamAudioRecording.ON_BOT)
        self.assertEqual(recording.size, 1000)
        self.assertEqual(recording.start_time, 1_797_360_506_413_000)
        self.assertAlmostEqual(recording.duration, 49.037312)
        self.assertEqual(recording.mission_name, 'Survey A')
        self.assertAlmostEqual(recording.start_location.lat, 41.66)

    def test_without_a_mission_or_position_those_fields_are_left_out(self):
        self.record('a')

        recording = self.list()['a.wav']

        self.assertFalse(recording.HasField('mission_name'))
        self.assertFalse(recording.HasField('start_location'))

    def test_open_recording_is_marked_recording_until_it_goes_quiet(self):
        self.record('open', end_reason=None, age=2)
        self.record('abandoned', end_reason=None, age=600)

        recordings = self.list()

        self.assertEqual(recordings['open.wav'].state, PamAudioRecording.RECORDING)
        self.assertEqual(recordings['abandoned.wav'].state, PamAudioRecording.ON_BOT)

    def test_archived_or_copied_recordings_are_on_the_hub(self):
        self.record('archived', sub='archive')
        self.record('copied')
        os.makedirs(pam_audio.hub_dir(BOT_ID, self.hub_dir))
        open(os.path.join(pam_audio.hub_dir(BOT_ID, self.hub_dir), 'copied.wav'), 'w').close()

        recordings = self.list()

        self.assertEqual(recordings['archived.wav'].state, PamAudioRecording.ON_HUB)
        self.assertEqual(recordings['copied.wav'].state, PamAudioRecording.ON_HUB)

    def test_no_audio_directory_lists_nothing(self):
        os.rmdir(self.bot_dir)

        self.assertEqual(self.list(), {})

    def test_download_copies_to_the_hub_and_archives_on_the_bot(self):
        self.record('a')
        self.record('b')
        transfers = pam_audio.Transfers(self.bot_dir, self.hub_dir)

        started = transfers.start(self.link, BOT_ID, ['a.wav'])
        transfers.wait(30)

        self.assertEqual(started.state, PamAudioTransfer.IN_PROGRESS)
        status = transfers.status(BOT_ID)
        self.assertEqual(status.state, PamAudioTransfer.SUCCEEDED, status.error)
        self.assertEqual(status.percentage, 100)
        on_hub = pam_audio.hub_dir(BOT_ID, self.hub_dir)
        self.assertEqual(sorted(os.listdir(on_hub)), ['a.json', 'a.wav'])
        self.assertEqual(sorted(os.listdir(os.path.join(self.bot_dir, 'archive'))), ['a.json', 'a.wav'])
        self.assertTrue(os.path.exists(os.path.join(self.bot_dir, 'b.wav')))
        self.assertEqual(self.list()['a.wav'].state, PamAudioRecording.ON_HUB)

    def test_hub_copy_of_the_details_carries_the_mission_name(self):
        self.record('a', mission_command_time=MISSION_COMMAND_TIME)
        self.missions[(BOT_ID, MISSION_COMMAND_TIME)] = 'Survey A'
        transfers = pam_audio.Transfers(self.bot_dir, self.hub_dir)

        transfers.start(self.link, BOT_ID, ['a.wav'], self.mission_name)
        transfers.wait(30)

        with open(os.path.join(pam_audio.hub_dir(BOT_ID, self.hub_dir), 'a.json')) as f:
            self.assertEqual(json.load(f)['mission_name'], 'Survey A')
        with open(os.path.join(self.bot_dir, 'archive', 'a.json')) as f:
            self.assertNotIn('mission_name', json.load(f))

    def test_failed_copy_leaves_the_recording_on_the_bot(self):
        transfers = pam_audio.Transfers(self.bot_dir, self.hub_dir)

        transfers.start(self.link, BOT_ID, ['missing.wav'])
        transfers.wait(30)

        status = transfers.status(BOT_ID)
        self.assertEqual(status.state, PamAudioTransfer.FAILED)
        self.assertEqual(status.error, pam_audio.copy_failure_message(BOT_ID, 23))
        self.assertFalse(os.path.exists(os.path.join(self.bot_dir, 'archive')))

    def test_copy_failures_are_explained_for_the_operator(self):
        self.assertIn('Lost the connection to Bot 2', pam_audio.copy_failure_message(2, 12))
        self.assertIn('Lost the connection to Bot 2', pam_audio.copy_failure_message(2, 255))
        self.assertIn('no longer on Bot 2', pam_audio.copy_failure_message(2, 24))
        self.assertIn('free disk space', pam_audio.copy_failure_message(2, 11))
        for code in (11, 12, 23, 24, 30, 255):
            self.assertIn('Nothing was moved off the bot', pam_audio.copy_failure_message(2, code))

    def test_recordings_left_on_the_bot_if_it_cannot_archive_them_are_explained(self):
        self.record('a')
        transfers = pam_audio.Transfers(self.bot_dir, self.hub_dir)
        open(os.path.join(self.bot_dir, 'archive'), 'w').close()
        transfers.start(self.link, BOT_ID, ['a.wav'])
        transfers.wait(30)

        status = transfers.status(BOT_ID)
        self.assertEqual(status.state, PamAudioTransfer.FAILED)
        self.assertIn('are on the hub', status.error)
        self.assertTrue(os.path.exists(os.path.join(pam_audio.hub_dir(BOT_ID, self.hub_dir), 'a.wav')))

    def test_file_names_must_be_plain_wav_names(self):
        transfers = pam_audio.Transfers(self.bot_dir, self.hub_dir)

        for bad in (['../etc/passwd.wav'], ['a.json'], ['-rf.wav x'], []):
            with self.assertRaises(ValueError):
                transfers.start(self.link, BOT_ID, bad)

    def test_one_copy_at_a_time(self):
        transfers = HeldTransfers(self.bot_dir, self.hub_dir)

        transfers.start(self.link, BOT_ID, ['a.wav'])
        try:
            with self.assertRaises(pam_audio.TransferInProgress):
                transfers.start(self.link, 3, ['b.wav'])
        finally:
            transfers.release.set()
            transfers.wait(30)

    def test_status_is_none_before_any_copy(self):
        self.assertIsNone(pam_audio.Transfers(self.bot_dir, self.hub_dir).status(BOT_ID))


class HeldTransfers(pam_audio.Transfers):
    """Holds each copy until released."""

    def __init__(self, *args):
        super().__init__(*args)
        self.release = threading.Event()

    def _copy(self, link, transfer):
        self.release.wait(30)


if __name__ == '__main__':
    unittest.main()
