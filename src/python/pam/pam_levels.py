"""Sound levels from the AOS recorder's audio, and a detector for sounds louder than the recent
background. Levels are in dB relative to the recorder's full scale (a full-scale sine is
-3.01 dB) until the hydrophone's sensitivity and gain are known."""
import logging
import math
import statistics
import threading
from collections import deque, namedtuple

import numpy as np

log = logging.getLogger('pam')

# As the recorder's own band levels use
FFT_LENGTH = 4096
FULL_SCALE = 32768.0
# Each band must span this many FFT bins to be resolved
MIN_BINS_PER_BAND = 4
# Top of the recorder's flat passband, as a fraction of the sample rate
PASSBAND_FRACTION = 0.45
# Quieter than any real input, so silence doesn't give -inf
FLOOR_DB = -200.0

Levels = namedtuple('Levels', ('time', 'duration', 'band_center', 'band_level',
                               'detection_level', 'background_level'))
Event = namedtuple('Event', ('start_time', 'duration', 'peak_level', 'background_level',
                             'peak_excess', 'band_low', 'band_high'))


def db(mean_square):
    return 10 * math.log10(mean_square) if mean_square > 0 else FLOOR_DB


def decidecade_bands(sample_rate, fft_length=FFT_LENGTH):
    """Centre, lower and upper edge (Hz) of each base-10 decidecade band (IEC 61260-1) that the
    FFT resolves within the passband."""
    df = sample_rate / fft_length
    bands = []
    for n in range(-20, 51):
        center = 1000 * 10 ** (n / 10)
        low, high = center * 10 ** -0.05, center * 10 ** 0.05
        if high - low >= MIN_BINS_PER_BAND * df and high <= PASSBAND_FRACTION * sample_rate:
            bands.append((center, low, high))
    return bands


def bin_weights(edges, sample_rate, fft_length=FFT_LENGTH):
    """How much of each FFT bin falls within each (low, high) range, so a bin straddling an edge
    is shared between the ranges either side (ISO 7605:2023 1.1.4.3)."""
    df = sample_rate / fft_length
    centers = np.arange(fft_length // 2 + 1) * df
    lows, highs = centers - df / 2, centers + df / 2
    weights = np.zeros((len(edges), len(centers)))
    for i, (low, high) in enumerate(edges):
        weights[i] = np.clip((np.minimum(highs, high) - np.maximum(lows, low)) / df, 0, 1)
    return weights


class Average:
    """Running mean of mean-square values from the frames centred in one interval."""

    def __init__(self, index, length):
        self.index = index
        self.start = index * length
        self.total = 0
        self.count = 0

    def add(self, value):
        self.total = self.total + value
        self.count += 1

    def mean(self):
        return self.total / self.count


class LevelMeter:
    """Mean-square levels from 50%-overlapped Hann-windowed FFTs of the first channel: the
    detection band for each block_sec, and every decidecade band for each report_sec. Intervals
    are aligned to the clock, and each frame counts in the one holding its centre."""

    # A larger jump in the recorder's timestamps is a gap in the stream
    MAX_TIME_JUMP_SEC = 0.1

    def __init__(self, band_low, band_high, on_block, on_report, block_sec=0.25, report_sec=1.0):
        self.band_low, self.band_high = band_low, band_high
        self.on_block, self.on_report = on_block, on_report
        self.block_sec, self.report_sec = block_sec, report_sec
        self._window = np.hanning(FFT_LENGTH + 1)[:-1]
        self.sample_rate = None
        self.band_center = []
        self._reset()

    def _reset(self):
        self._buffer = np.zeros(0)
        self._buffer_start = None
        self._block = None
        self._report = None

    def _configure(self, sample_rate):
        self.sample_rate = sample_rate
        bands = decidecade_bands(sample_rate)
        self.band_center = [center for center, _, _ in bands]
        weights = bin_weights([(low, high) for _, low, high in bands]
                              + [(self.band_low, self.band_high)], sample_rate)
        df = sample_rate / FFT_LENGTH
        # One-sided power spectral density times df, so summing bins gives a mean square
        scale = df / (sample_rate * np.sum(self._window ** 2))
        self._band_weights = weights[:-1] * scale
        self._detection_weights = weights[-1] * scale
        self._reset()

    def add(self, samples, sample_rate, channels, end_time):
        """samples: interleaved s16le bytes, the last of them just before end_time (s)."""
        audio = np.frombuffer(samples, dtype='<i2')[::channels] / FULL_SCALE
        start_time = end_time - len(audio) / sample_rate
        if sample_rate != self.sample_rate:
            self._configure(sample_rate)
        elif self._buffer_start is not None:
            expected = self._buffer_start + len(self._buffer) / sample_rate
            if abs(expected - start_time) > self.MAX_TIME_JUMP_SEC:
                self._reset()

        if self._buffer_start is None:
            self._buffer_start = start_time
        self._buffer = np.concatenate((self._buffer, audio))

        hop = FFT_LENGTH // 2
        while len(self._buffer) >= FFT_LENGTH:
            self._frame(self._buffer[:FFT_LENGTH], self._buffer_start)
            self._buffer = self._buffer[hop:]
            self._buffer_start += hop / sample_rate

    def _frame(self, frame, start):
        power = np.abs(np.fft.rfft(frame * self._window)) ** 2
        power[1:-1] *= 2
        detection = float(self._detection_weights @ power)
        bands = self._band_weights @ power
        center = start + FFT_LENGTH / 2 / self.sample_rate

        block = math.floor(center / self.block_sec)
        if self._block is not None and block != self._block.index:
            self.on_block(self._block.start, self.block_sec, db(self._block.mean()))
            self._block = None
        if self._block is None:
            self._block = Average(block, self.block_sec)
        self._block.add(detection)

        report = math.floor(center / self.report_sec)
        if self._report is not None and report != self._report.index:
            # the detection band is averaged after the decidecade bands
            mean = self._report.mean()
            self.on_report(self._report.start, self.report_sec, [db(v) for v in mean[:-1]],
                           db(mean[-1]))
            self._report = None
        if self._report is None:
            self._report = Average(report, self.report_sec)
        self._report.add(np.append(bands, detection))


class EventDetector:
    """Calls on_event for a level that stays threshold_db above the median of the last
    background_sec for at least min_duration_sec. An event ends when the level drops
    HYSTERESIS_DB below that, or after max_event_sec, and another can't start for holdoff_sec."""

    HYSTERESIS_DB = 3.0

    def __init__(self, cfg, on_event):
        self.cfg = cfg
        self.on_event = on_event
        self.background = None
        self._history = deque()
        self._candidate = None
        self._event = None
        self._holdoff_until = None

    def add(self, start, duration, level):
        background = self._background(start)
        self._history.append((start, level))
        end = start + duration

        if self._event is not None:
            self._extend(self._event, end, level, background)
            if (level - background < self.cfg.threshold_db - self.HYSTERESIS_DB
                    or end - self._event['start'] >= self.cfg.max_event_sec):
                self._finish()
            return

        if (background is None or level - background < self.cfg.threshold_db
                or (self._holdoff_until is not None and start < self._holdoff_until)):
            self._candidate = None
            return

        if self._candidate is None:
            self._candidate = {'start': start, 'background': background, 'peak_level': level}
        self._extend(self._candidate, end, level, background)
        if end - self._candidate['start'] >= self.cfg.min_duration_sec:
            self._event, self._candidate = self._candidate, None

    def _extend(self, event, end, level, background):
        event['end'] = end
        event['peak_level'] = max(event['peak_level'], level)

    def _background(self, time):
        """Median of the last background_sec, once at least half of it has been heard."""
        while self._history and self._history[0][0] < time - self.cfg.background_sec:
            self._history.popleft()
        if not self._history or time - self._history[0][0] < self.cfg.background_sec / 2:
            self.background = None
        else:
            self.background = statistics.median(level for _, level in self._history)
        return self.background

    def _finish(self):
        event, self._event = self._event, None
        self._holdoff_until = event['end'] + self.cfg.holdoff_sec
        self.on_event(Event(start_time=event['start'], duration=event['end'] - event['start'],
                            peak_level=event['peak_level'], background_level=event['background'],
                            peak_excess=event['peak_level'] - event['background'],
                            band_low=self.cfg.band_low_hz, band_high=self.cfg.band_high_hz))


class SoundMonitor:
    """Feeds the recorder's audio packets to a LevelMeter and EventDetector, and keeps what they
    produce for the driver to publish from its own thread."""

    def __init__(self, cfg, position=lambda: None):
        self.cfg = cfg
        self.position = position
        self._lock = threading.Lock()
        self._levels = []
        self._events = []
        self.detector = EventDetector(cfg, self._on_event)
        self.meter = LevelMeter(cfg.band_low_hz, cfg.band_high_hz, self.detector.add,
                                self._on_report)

    def add(self, packet):
        self.meter.add(packet.samples, packet.sample_rate, packet.channels, packet.end_time)

    def _on_report(self, start, duration, band_levels, detection_level):
        levels = Levels(time=start, duration=duration, band_center=list(self.meter.band_center),
                        band_level=band_levels, detection_level=detection_level,
                        background_level=self.detector.background)
        with self._lock:
            self._levels.append(levels)

    def _on_event(self, event):
        log.info(f'PAM event: {event.peak_excess:.1f} dB above background for '
                 f'{event.duration:.2f} s')
        with self._lock:
            self._events.append((event, self.position()))

    def take(self):
        """The levels and (event, position) pairs since the last call."""
        with self._lock:
            levels, self._levels = self._levels, []
            events, self._events = self._events, []
        return levels, events
