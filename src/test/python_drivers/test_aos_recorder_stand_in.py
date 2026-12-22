"""The AOS recorder stand-in's packets, read back as the PAM driver reads udp_to_shm's."""
import os
import sys
import time
import unittest

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'python', 'pam'))
import aos_recorder_stand_in as stand_in  # noqa: E402
import pam_audio  # noqa: E402

try:
    # fetched with udp_to_shm at build time
    import shared_memory_ringbuffer_reader as reader
except ImportError:
    reader = None


@unittest.skipIf(reader is None, "AOS's shared_memory_ringbuffer_reader isn't on the path")
class TestStandIn(unittest.TestCase):
    def setUp(self):
        self.name = f'/aos_stand_in_test_{os.getpid()}'
        self.ring = stand_in.RingWriter(self.name)
        self.addCleanup(self.ring.close)

    def test_packets_read_back_through_the_aos_reader(self):
        shm = reader.shared_memory_ringbuffer_reader_init(self.name)
        self.assertIsNotNone(shm)
        end_time = time.time()
        sent = []
        for seqnum in range(3):
            samples = (np.arange(512, dtype='<i2') + seqnum).tobytes()
            self.ring.send(stand_in.packet(samples, 31250, seqnum, end_time + seqnum))
            sent.append(samples)

        for seqnum, samples in enumerate(sent):
            packet = pam_audio.parse(reader.shared_memory_ringbuffer_reader_recv(shm))
            self.assertEqual(packet.seqnum, seqnum)
            self.assertEqual((packet.sample_rate, packet.channels), (31250, 1))
            self.assertAlmostEqual(packet.end_time, end_time + seqnum, delta=16e-6)
            self.assertEqual(packet.samples, samples)
        self.assertIsNone(reader.shared_memory_ringbuffer_reader_recv(shm))

    def test_the_ring_wraps(self):
        shm = reader.shared_memory_ringbuffer_reader_init(self.name)
        samples = bytes(1024)
        count = stand_in.RING_BYTES // 1024 + 100
        for seqnum in range(count):
            self.ring.send(stand_in.packet(samples, 31250, seqnum, time.time()))
            self.assertTrue(reader.shared_memory_ringbuffer_reader_has_kept_up(shm))
            packet = pam_audio.parse(reader.shared_memory_ringbuffer_reader_recv(shm))
            self.assertEqual(packet.seqnum, seqnum & 0xFFFF)


class TestKnock(unittest.TestCase):
    def test_a_knock_peaks_near_its_level(self):
        audio = np.zeros(1000)
        stand_in.add_knock(audio, 100, -20, 31250)
        self.assertAlmostEqual(20 * np.log10(np.abs(audio).max()), -20, delta=1)
        self.assertEqual(audio[:100].tolist(), [0] * 100)


if __name__ == '__main__':
    unittest.main()
