#!/usr/bin/env python3

import json
import math
import os
import sys
import types
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
# ahead of the copy of pyjaia that is installed in the venv
sys.path.insert(0, os.path.join(REPO, 'src', 'python', 'pyjaia', 'src'))

try:
    import geojson
except ImportError:
    # geojson comes from apt (python3-geojson), which a build machine may not have
    def _geometry(kind):
        return lambda coordinates: {'type': kind, 'coordinates': coordinates}

    geojson = types.ModuleType('geojson')
    geojson.Point = _geometry('Point')
    geojson.LineString = _geometry('LineString')
    geojson.Feature = lambda geometry=None, properties=None: {
        'type': 'Feature', 'geometry': geometry, 'properties': properties or {}}
    geojson.FeatureCollection = lambda features: {'type': 'FeatureCollection', 'features': features}
    geojson.dumps = json.dumps
    sys.modules['geojson'] = geojson

from pyjaia.drift_interpolation import (
    Drift, LatLon, getInterpolatedDrifts, taskPacketsToDriftMarkersGeoJSON, taskPacketsToDrifts)

LAT = 41.66
LON = -71.27


def drift(speed, heading, north=0.0, east=0.0):
    """A drift offset from (LAT, LON) by thousandths of a degree, about 100 m each."""
    return Drift(location=LatLon(lat=LAT + north / 1000, lon=LON + east / 1000), speed=speed, heading=heading)


def task_packet(estimated_drift, north=0.0, east=0.0):
    packet = {'drift': {'drift_duration': 30,
                        'start_location': {'lat': LAT + north / 1000, 'lon': LON + east / 1000}}}
    if estimated_drift is not None:
        packet['drift']['estimated_drift'] = estimated_drift
    return packet


def degrees_apart(heading, other):
    return abs((heading - other + 180) % 360 - 180)


class TestInterpolatedHeading(unittest.TestCase):
    def test_headings_either_side_of_north_interpolate_through_north(self):
        middle = drift(1, 350).interpolateToFraction(drift(1, 10, north=1), 0.5)

        self.assertLess(degrees_apart(middle.heading, 0), 0.001)
        self.assertAlmostEqual(middle.speed, math.cos(math.radians(10)))

    def test_every_point_between_headings_either_side_of_north_stays_near_north(self):
        drifts = getInterpolatedDrifts([drift(1, 350), drift(1, 10, north=2)])

        self.assertGreater(len(drifts), 2)
        for d in drifts:
            self.assertLessEqual(degrees_apart(d.heading, 0), 10.001, d)

    def test_a_drift_with_no_speed_does_not_turn_its_neighbour(self):
        middle = drift(1, 180).interpolateToFraction(drift(0, 0, north=1), 0.5)

        self.assertLess(degrees_apart(middle.heading, 180), 0.001)
        self.assertAlmostEqual(middle.speed, 0.5)

    def test_drifts_on_the_same_heading_interpolate_speed_linearly(self):
        quarter = drift(1, 90).interpolateToFraction(drift(3, 90, north=1), 0.25)

        self.assertAlmostEqual(quarter.heading, 90)
        self.assertAlmostEqual(quarter.speed, 1.5)

    def test_headings_that_do_not_cross_north_meet_half_way(self):
        middle = drift(1, 80).interpolateToFraction(drift(1, 100, north=1), 0.5)

        self.assertAlmostEqual(middle.heading, 90)

    def test_interpolated_location_is_between_the_two_drifts(self):
        middle = drift(1, 90).interpolateToFraction(drift(1, 90, north=1), 0.5)

        self.assertAlmostEqual(middle.location.lat, LAT + 0.0005, places=5)
        self.assertAlmostEqual(middle.location.lon, LON, places=5)


class TestTaskPacketsToDrifts(unittest.TestCase):
    def test_estimated_drift_becomes_a_drift_at_the_start_location(self):
        drifts = taskPacketsToDrifts([task_packet({'speed': 0.4, 'heading': 260.0}, north=1, east=2)])

        self.assertEqual(drifts, [drift(0.4, 260.0, north=1, east=2)])

    def test_drift_without_a_heading_is_skipped(self):
        drifts = taskPacketsToDrifts([task_packet({'speed': 0.4}),
                                      task_packet({'speed': 0.3, 'heading': 180.0}, north=1)])

        self.assertEqual(drifts, [drift(0.3, 180.0, north=1)])

    def test_drift_without_a_speed_is_skipped(self):
        self.assertEqual(taskPacketsToDrifts([task_packet({'heading': 90.0})]), [])

    def test_drift_without_an_estimate_is_skipped(self):
        self.assertEqual(taskPacketsToDrifts([task_packet(None), {'bot_id': 1}]), [])

    def test_measured_zero_speed_and_north_heading_are_kept(self):
        drifts = taskPacketsToDrifts([task_packet({'speed': 0.0, 'heading': 0.0})])

        self.assertEqual(drifts, [drift(0.0, 0.0)])


class TestDriftMarkers(unittest.TestCase):
    def test_drift_without_a_heading_does_not_turn_the_markers_north(self):
        packets = [task_packet({'speed': 0.5, 'heading': 170.0}),
                   task_packet({'speed': 0.5, 'heading': 190.0}, north=2),
                   task_packet({'speed': 0.5, 'heading': 180.0}, north=1, east=2),
                   task_packet({'speed': 0.5}, north=1, east=0.7)]

        features = json.loads(taskPacketsToDriftMarkersGeoJSON(packets))['features']

        self.assertGreater(len(features), 3)
        for feature in features:
            self.assertLessEqual(degrees_apart(feature['properties']['heading'], 180), 10.001, feature)


if __name__ == '__main__':
    unittest.main()
