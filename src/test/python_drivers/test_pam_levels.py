"""Band levels and event detection from synthetic AOS recorder audio."""
import os
import struct
import sys
import unittest
from types import SimpleNamespace

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'python', 'pam'))
import pam_audio  # noqa: E402
import pam_levels  # noqa: E402

RATE = 31250
FRAMES = 512
# 2026-12-10T20:00:00Z
T0 = 1796932800.0


def detector_cfg(**overrides):
    cfg = dict(enabled=True, band_low_hz=100, band_high_hz=10000, threshold_db=12,
               min_duration_sec=0.5, background_sec=60, holdoff_sec=30, max_event_sec=10,
               detect_transients=True, transient_threshold_db=15)
    cfg.update(overrides)
    return SimpleNamespace(**cfg)


def tone(seconds, hz, amplitude, rate=RATE):
    t = np.arange(round(seconds * rate)) / rate
    return amplitude * np.sin(2 * np.pi * hz * t)


def noise(seconds, rms, seed=1, rate=RATE):
    return np.random.default_rng(seed).normal(0, rms, round(seconds * rate))


def knock(audio, at, amplitude, hz=2000, decay_sec=0.002, rate=RATE):
    """Adds a decaying tone burst, like a knock, starting at sample `at`."""
    t = np.arange(round(10 * decay_sec * rate)) / rate
    audio[at:at + len(t)] += amplitude * np.exp(-t / decay_sec) * np.sin(2 * np.pi * hz * t)
    return audio


def packets(audio, start=T0, rate=RATE):
    """(samples, end_time) per packet, as the recorder sends them."""
    pcm = np.clip(np.round(audio * 32768), -32768, 32767).astype('<i2')
    for i in range(0, len(pcm) - FRAMES + 1, FRAMES):
        yield pcm[i:i + FRAMES].tobytes(), start + (i + FRAMES) / rate


def run_meter(audio, start=T0, band=(100, 10000)):
    blocks, reports = [], []
    meter = pam_levels.LevelMeter(*band, lambda *b: blocks.append(b), lambda *r: reports.append(r))
    for samples, end_time in packets(audio, start):
        meter.add(samples, RATE, 1, end_time)
    return meter, blocks, reports


class TestBands(unittest.TestCase):
    def test_decidecade_bands_the_fft_resolves(self):
        bands = pam_levels.decidecade_bands(RATE)
        centers = [round(c, 1) for c, _, _ in bands]
        self.assertEqual(centers[0], 158.5)
        self.assertEqual(centers[-1], 10000.0)
        self.assertEqual(len(bands), 19)
        for center, low, high in bands:
            self.assertAlmostEqual(high / low, 10 ** 0.1)
            self.assertAlmostEqual(center, (low * high) ** 0.5)

    def test_a_bin_on_an_edge_is_shared(self):
        df = RATE / pam_levels.FFT_LENGTH
        edge = 100 * df
        weights = pam_levels.bin_weights([(0, edge), (edge, 200 * df)], RATE)
        self.assertAlmostEqual(weights[0][100], 0.5)
        self.assertAlmostEqual(weights[1][100], 0.5)
        self.assertAlmostEqual(weights[:, 100].sum(), 1)
        self.assertEqual(weights[0][101], 0)


class TestLevelMeter(unittest.TestCase):
    def test_a_full_scale_sine_is_minus_3_dB(self):
        _, blocks, _ = run_meter(tone(2, 1000, 1.0))
        self.assertTrue(blocks)
        for _, duration, level, peak in blocks:
            self.assertEqual(duration, 0.25)
            self.assertAlmostEqual(level, -3.01, places=1)
            self.assertAlmostEqual(peak, -3.01, delta=0.2)

    def test_a_tone_shows_in_its_own_band(self):
        meter, _, reports = run_meter(tone(3, 1000, 0.1))
        self.assertEqual(len(reports), 2)
        start, duration, band_levels, detection_level, _ = reports[0]
        self.assertAlmostEqual(start, T0)
        self.assertEqual(duration, 1.0)
        loudest = int(np.argmax(band_levels))
        self.assertAlmostEqual(meter.band_center[loudest], 1000)
        self.assertAlmostEqual(band_levels[loudest], -23.01, places=1)
        self.assertAlmostEqual(detection_level, -23.01, places=1)
        self.assertLess(sorted(band_levels)[-2], band_levels[loudest] - 40)

    def test_a_tone_outside_the_detection_band_is_not_counted(self):
        _, blocks, _ = run_meter(tone(1, 12000, 0.1))
        self.assertLess(max(level for _, _, level, _ in blocks), -80)
        self.assertLess(max(peak for _, _, _, peak in blocks), -60)

    def test_white_noise_level_matches_its_power_in_the_band(self):
        rms = 0.01
        _, blocks, _ = run_meter(noise(3, rms))
        expected = 10 * np.log10(rms ** 2 * (10000 - 100) / (RATE / 2))
        self.assertAlmostEqual(np.median([level for _, _, level, _ in blocks]), expected, delta=0.5)
        # the loudest of ~60 short frames sits a few dB above the mean
        excess = np.median([peak - level for _, _, level, peak in blocks])
        self.assertGreater(excess, 1)
        self.assertLess(excess, 6)

    def test_a_knock_stands_out_in_the_peak_but_not_the_block_mean(self):
        audio = knock(noise(3, 0.001), round(1.6 * RATE), 0.1)
        _, blocks, reports = run_meter(audio)
        quiet = [b for b in blocks if b[0] < T0 + 1.5]
        loud = [b for b in blocks if T0 + 1.5 <= b[0] < T0 + 1.75][0]
        peak_excess = loud[3] - np.median([b[3] for b in quiet])
        mean_excess = loud[2] - np.median([b[2] for b in quiet])
        self.assertGreater(peak_excess, 25)
        self.assertGreater(peak_excess, mean_excess + 10)
        self.assertAlmostEqual(reports[1][4], loud[3])

    def test_a_gap_in_the_stream_restarts_the_frames(self):
        blocks = []
        meter = pam_levels.LevelMeter(100, 10000, lambda *b: blocks.append(b), lambda *r: None)
        for samples, end_time in packets(tone(1, 1000, 0.1)):
            meter.add(samples, RATE, 1, end_time)
        for samples, end_time in packets(tone(1, 1000, 0.1), start=T0 + 5):
            meter.add(samples, RATE, 1, end_time)
        starts = [start for start, *_ in blocks]
        self.assertFalse([s for s in starts if T0 + 1 < s < T0 + 5])
        self.assertTrue([s for s in starts if s >= T0 + 5])

    def test_takes_the_first_of_several_channels(self):
        audio = tone(1, 1000, 0.1)
        stereo = np.column_stack((audio, np.zeros_like(audio))).ravel()
        pcm = np.round(stereo * 32768).astype('<i2')
        blocks = []
        meter = pam_levels.LevelMeter(100, 10000, lambda *b: blocks.append(b), lambda *r: None)
        for i in range(0, len(pcm) - 2 * FRAMES + 1, 2 * FRAMES):
            meter.add(pcm[i:i + 2 * FRAMES].tobytes(), RATE, 2, T0 + (i // 2 + FRAMES) / RATE)
        self.assertAlmostEqual(blocks[0][2], -23.01, places=1)


class TestEventDetector(unittest.TestCase):
    BLOCK = 0.25

    def feed(self, detector, levels, start=0.0, peaks=None):
        t = start
        for i, level in enumerate(levels):
            detector.add(t, self.BLOCK, level, None if peaks is None else peaks[i])
            t += self.BLOCK
        return t

    def transient(self, peaks, start, detector=None):
        """Steady -60 dB levels with -55 dB peaks, apart from the given peaks."""
        return self.feed(detector or self.detector, [-60] * len(peaks), start, peaks)

    def quiet(self, seconds, level=-60.0):
        return [level] * round(seconds / self.BLOCK)

    def setUp(self):
        self.events = []
        self.detector = pam_levels.EventDetector(detector_cfg(), self.events.append)

    def test_a_loud_sound_is_an_event(self):
        t = self.feed(self.detector, self.quiet(40))
        t = self.feed(self.detector, [-45, -40, -42, -44, -60], start=t)
        self.assertEqual(len(self.events), 1)
        event = self.events[0]
        self.assertEqual(event.start_time, 40.0)
        self.assertEqual(event.duration, 1.25)
        self.assertEqual(event.peak_level, -40)
        self.assertEqual(event.background_level, -60)
        self.assertEqual(event.peak_excess, 20)
        self.assertEqual((event.band_low, event.band_high), (100, 10000))

    def test_a_brief_click_is_not(self):
        t = self.feed(self.detector, self.quiet(40))
        self.feed(self.detector, [-40, -60, -60], start=t)
        self.assertEqual(self.events, [])

    def test_a_sound_below_the_threshold_is_not(self):
        t = self.feed(self.detector, self.quiet(40))
        self.feed(self.detector, [-50] * 8 + [-60], start=t)
        self.assertEqual(self.events, [])

    def test_nothing_is_detected_before_the_background_is_known(self):
        t = self.feed(self.detector, self.quiet(20))
        self.feed(self.detector, [-30] * 8 + [-60], start=t)
        self.assertEqual(self.events, [])
        self.assertIsNone(self.detector.background)

    def test_another_event_waits_for_the_hold_off(self):
        t = self.feed(self.detector, self.quiet(40))
        for _ in range(3):
            t = self.feed(self.detector, [-40] * 4 + self.quiet(10), start=t)
        # 40 s quiet, then sounds at 40, 51 and 62 s; the hold-off ends 30 s after the first
        self.assertEqual(len(self.events), 1)
        t = self.feed(self.detector, [-40] * 4 + [-60], start=t)
        self.assertEqual(len(self.events), 2)

    def test_a_long_sound_is_reported_once_it_reaches_the_longest_event(self):
        t = self.feed(self.detector, self.quiet(40))
        self.feed(self.detector, [-40] * 60, start=t)
        self.assertEqual(len(self.events), 1)
        self.assertEqual(self.events[0].duration, 10.0)

    def test_a_knock_is_a_transient_event(self):
        t = self.transient([-55] * 160, 0.0)
        self.transient([-35, -55, -55], t)
        self.assertEqual(len(self.events), 1)
        event = self.events[0]
        self.assertTrue(event.transient)
        self.assertEqual(event.start_time, 40.0)
        self.assertEqual(event.duration, 0.5)
        self.assertEqual((event.peak_level, event.background_level), (-35, -55))
        self.assertEqual(event.peak_excess, 20)

    def test_a_held_sound_is_not_a_transient(self):
        t = self.feed(self.detector, self.quiet(40))
        self.feed(self.detector, [-45] * 4 + [-60], start=t)
        self.assertFalse(self.events[0].transient)

    def test_a_peak_below_the_transient_threshold_is_not_an_event(self):
        t = self.transient([-55] * 160, 0.0)
        self.transient([-42, -55], t)
        self.assertEqual(self.events, [])

    def test_transients_wait_for_the_hold_off(self):
        t = self.transient([-55] * 160, 0.0)
        t = self.transient([-35] + [-55] * 39, t)
        t = self.transient([-35] + [-55] * 87, t)
        self.assertEqual(len(self.events), 1)
        self.transient([-35, -55], t)
        self.assertEqual(len(self.events), 2)

    def test_transients_can_be_turned_off(self):
        detector = pam_levels.EventDetector(detector_cfg(detect_transients=False),
                                            self.events.append)
        t = self.transient([-55] * 160, 0.0, detector)
        self.transient([-20, -55], t, detector)
        self.assertEqual(self.events, [])

    def test_a_lasting_change_becomes_the_background(self):
        t = self.feed(self.detector, self.quiet(40))
        t = self.feed(self.detector, [-40] * round(100 / self.BLOCK), start=t)
        self.assertEqual(self.detector.background, -40)
        self.assertEqual(len(self.events), 1)


class TestSoundMonitor(unittest.TestCase):
    def test_levels_and_an_event_from_recorder_packets(self):
        rng = np.random.default_rng(2)
        audio = rng.normal(0, 0.001, 45 * RATE)
        # a 1 s knock at 40 s, about 30 dB above the background
        knock = slice(40 * RATE, 41 * RATE)
        audio[knock] += rng.normal(0, 0.03, RATE)

        monitor = pam_levels.SoundMonitor(detector_cfg(), lambda: {'lat': 41.66, 'lon': -71.27})
        for samples, end_time in packets(audio):
            packet = pam_audio.parse(payload(samples, end_time))
            monitor.add(packet)

        levels, events = monitor.take()
        self.assertEqual(len(levels), 44)
        self.assertEqual([lv.time for lv in levels[:2]], [T0, T0 + 1])
        self.assertEqual(len(levels[0].band_level), 19)
        self.assertIsNone(levels[0].background_level)
        self.assertIsNotNone(levels[-1].background_level)

        self.assertEqual(len(events), 1)
        event, position = events[0]
        self.assertAlmostEqual(event.start_time, T0 + 40, delta=0.3)
        self.assertAlmostEqual(event.peak_excess, 30, delta=2)
        self.assertEqual(position, {'lat': 41.66, 'lon': -71.27})
        self.assertEqual(monitor.take(), ([], []))

    def test_a_single_knock_is_a_transient_event(self):
        audio = knock(noise(45, 0.001, seed=3), 40 * RATE + 1234, 0.1)
        monitor = pam_levels.SoundMonitor(detector_cfg())
        for samples, end_time in packets(audio):
            monitor.add(pam_audio.parse(payload(samples, end_time)))
        levels, events = monitor.take()
        self.assertEqual(len(events), 1)
        event, _ = events[0]
        self.assertTrue(event.transient)
        self.assertAlmostEqual(event.start_time, T0 + 40, delta=0.3)
        self.assertGreater(event.peak_excess, 25)
        self.assertIsNotNone(levels[-1].peak_background)


def payload(samples, end_time, channels=1):
    ts = round(end_time * 1e6 / 16)
    packet = struct.pack('<BBHfHHI', 0x45, channels, 0, float(RATE), 0, ts & 0xFFFF, ts >> 16)
    packet += samples
    return struct.pack('<Q', (ts << 16) | len(packet)) + packet


class TestListeners(unittest.TestCase):
    def test_a_failing_listener_does_not_stop_the_recording(self):
        recorded = []
        recorder = SimpleNamespace(add=recorded.append)
        heard = []

        class Broken:
            def add(self, packet):
                raise ValueError('broken')

        stream = pam_audio.AudioStream('/unused', recorder,
                                       [Broken(), SimpleNamespace(add=heard.append)])
        packet = pam_audio.parse(payload(bytes(2 * FRAMES), T0))
        with self.assertLogs('pam', 'ERROR') as logs:
            for _ in range(2):
                stream.recorder.add(packet)
                stream._tell_listeners(packet)
        self.assertEqual(len(recorded), 2)
        self.assertEqual(len(heard), 2)
        self.assertEqual(len(logs.records), 1)


if __name__ == '__main__':
    unittest.main()
