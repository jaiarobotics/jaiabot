#!/usr/bin/env python3

# Runs without a hub: python3 -m unittest test_pam_audio_files, with src/web/jdv/server on PYTHONPATH

import io
import json
import os
import tempfile
import unittest
import zipfile

import pam_audio_files


class PamAudioFilesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.audio_dir = self.tmp.name

    def tearDown(self):
        self.tmp.cleanup()

    def recording(self, bot, name, size=1000, **details):
        directory = os.path.join(self.audio_dir, f'bot{bot}')
        os.makedirs(directory, exist_ok=True)
        with open(os.path.join(directory, name + '.wav'), 'wb') as f:
            f.write(os.urandom(size))
        with open(os.path.join(directory, name + '.json'), 'w') as f:
            json.dump({'bot_id': bot, 'fleet_id': 1, 'start_time': '2026-12-15T18:48:26.413Z',
                       'duration_sec': 49.0, **details}, f)

    def test_lists_recordings_on_the_hub(self):
        self.recording(2, 'a', mission_name='Survey A')
        self.recording(3, 'b')
        open(os.path.join(self.audio_dir, 'bot3', 'orphan.json'), 'w').close()

        recordings = pam_audio_files.list_recordings(self.audio_dir)

        self.assertEqual([r['path'] for r in recordings], ['bot2/a.wav', 'bot3/b.wav'])
        self.assertEqual(recordings[0]['mission_name'], 'Survey A')
        self.assertEqual(recordings[0]['size'], 1000)
        self.assertIsNone(recordings[1]['mission_name'])

    def test_no_audio_yet_lists_nothing(self):
        self.assertEqual(pam_audio_files.list_recordings(os.path.join(self.audio_dir, 'none')), [])

    def test_only_listed_recordings_can_be_downloaded(self):
        self.recording(2, 'a')
        open(os.path.join(self.audio_dir, 'secret.wav'), 'w').close()

        self.assertTrue(pam_audio_files.resolve(self.audio_dir, 'bot2/a.wav').endswith('a.wav'))
        for bad in ('../bot2/a.wav', 'secret.wav', 'bot2/../secret.wav', 'bot2/a.json', '/etc/passwd'):
            with self.assertRaises(ValueError):
                pam_audio_files.resolve(self.audio_dir, bad)
        with self.assertRaises(FileNotFoundError):
            pam_audio_files.resolve(self.audio_dir, 'bot2/missing.wav')

    def test_zip_holds_each_recording_and_its_details(self):
        self.recording(2, 'a', size=3 * pam_audio_files.CHUNK_BYTES + 5)
        self.recording(3, 'b')

        data = b''.join(pam_audio_files.zip_stream(self.audio_dir, ['bot2/a.wav', 'bot3/b.wav']))

        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            self.assertIsNone(archive.testzip())
            self.assertEqual(sorted(archive.namelist()),
                             ['bot2/a.json', 'bot2/a.wav', 'bot3/b.json', 'bot3/b.wav'])
            with open(os.path.join(self.audio_dir, 'bot2', 'a.wav'), 'rb') as f:
                self.assertEqual(archive.read('bot2/a.wav'), f.read())

    def test_zip_refuses_a_bad_name_before_sending_anything(self):
        self.recording(2, 'a')

        with self.assertRaises(ValueError):
            next(pam_audio_files.zip_stream(self.audio_dir, ['bot2/a.wav', '../x.wav']))


if __name__ == '__main__':
    unittest.main()
