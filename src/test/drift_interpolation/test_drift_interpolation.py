#!/usr/bin/env python3

# Runs with src/python/pyjaia/src on PYTHONPATH.

import importlib.util
import unittest

missing = [name for name in ('numpy', 'scipy', 'geojson') if importlib.util.find_spec(name) is None]
if missing:
    raise unittest.SkipTest(f'python3-{", python3-".join(missing)} not installed')

from pyjaia.drift_interpolation import Drift, LatLon, getInterpolatedDrifts

# pyturf truncated positions to 6 decimal places, including the row ends the triangle's points come from
POSITION_TOLERANCE = 2e-6  # degrees
# About 0.1 mm, tight enough to catch a mile of 1609 m instead of 1609.344 m
CONVERSION_TOLERANCE = 1e-9  # degrees


def drift(lat, lon, speed, heading):
    return Drift(location=LatLon(lat=lat, lon=lon), speed=speed, heading=heading)


class GetInterpolatedDriftsTest(unittest.TestCase):
    def assertDrifts(self, drifts, expected):
        """Asserts that drifts match the expected (lat, lon, speed, heading) tuples, in order."""
        self.assertEqual(len(drifts), len(expected))
        for index, (actual, (lat, lon, speed, heading)) in enumerate(zip(drifts, expected)):
            with self.subTest(index=index):
                self.assertAlmostEqual(actual.location.lat, lat, delta=POSITION_TOLERANCE)
                self.assertAlmostEqual(actual.location.lon, lon, delta=POSITION_TOLERANCE)
                self.assertAlmostEqual(actual.speed, speed, places=6)
                self.assertAlmostEqual(actual.heading, heading, places=6)

    def test_two_drifts_are_interpolated_along_the_line_between_them(self):
        drifts = [drift(41.66, -71.27, 0.2, 80.0), drift(41.6605, -71.2687, 0.5, 120.0)]

        self.assertDrifts(getInterpolatedDrifts(drifts), [
            (41.66, -71.27, 0.2, 80.0),
            (41.6605, -71.2687, 0.5, 120.0),
            (41.660166, -71.269566, 0.3, 93.333333),
            (41.660333, -71.269133, 0.4, 106.666667),
        ])

    def test_three_drifts_are_interpolated_inside_their_triangle_and_along_its_edges(self):
        drifts = [
            drift(41.66, -71.27, 0.2, 80.0),
            drift(41.66, -71.2674, 0.5, 120.0),
            drift(41.6611, -71.2702, 0.3, 100.0),
        ]

        self.assertDrifts(getInterpolatedDrifts(drifts), [
            (41.66, -71.27, 0.2, 80.0),
            (41.66, -71.2674, 0.5, 120.0),
            (41.6611, -71.2702, 0.3, 100.0),
            (41.660183, -71.269599, 0.266667, 90.0),
            (41.660183, -71.268732, 0.366667, 103.333333),
            (41.660366, -71.269199, 0.333333, 100.0),
            (41.660549, -71.269666, 0.3, 96.666667),
            (41.66, -71.26948, 0.26, 88.0),
            (41.66, -71.26896, 0.32, 96.0),
            (41.66, -71.268439, 0.38, 104.0),
            (41.66, -71.267919, 0.44, 112.0),
            (41.660366, -71.270066, 0.233333, 86.666667),
            (41.660733, -71.270133, 0.266667, 93.333333),
            (41.66022, -71.267959, 0.46, 116.0),
            (41.66044, -71.268519, 0.42, 112.0),
            (41.66066, -71.269079, 0.38, 108.0),
            (41.66088, -71.269639, 0.34, 104.0),
        ])


class InterpolateToTest(unittest.TestCase):
    def test_distance_is_converted_from_its_units(self):
        start = drift(41.66, -71.27, 0.2, 80.0)
        end = drift(41.6605, -71.2687, 0.5, 120.0)
        expected = start.interpolateTo(end, 92.6, 'm')

        for distance, units in ((0.0926, 'km'), (92.6 / 1609.344, 'mi'), (0.05, 'nmi')):
            with self.subTest(units=units):
                actual = start.interpolateTo(end, distance, units)
                self.assertAlmostEqual(actual.location.lat, expected.location.lat, delta=CONVERSION_TOLERANCE)
                self.assertAlmostEqual(actual.location.lon, expected.location.lon, delta=CONVERSION_TOLERANCE)
                self.assertAlmostEqual(actual.speed, expected.speed, places=9)
                self.assertAlmostEqual(actual.heading, expected.heading, places=9)


if __name__ == '__main__':
    unittest.main()
