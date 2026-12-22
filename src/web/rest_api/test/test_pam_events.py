#!/usr/bin/env python3

# Runs without a hub: python3 -m unittest test_pam_events, with src/web/rest_api, pyjaia and the
# compiled jaiabot messages on PYTHONPATH

import importlib.util
import sys
import types
import unittest

# pyjaia.contours needs cmocean, which only the contour endpoints use
if importlib.util.find_spec('cmocean') is None:
    sys.modules['pyjaia.contours'] = types.SimpleNamespace(task_packets_to_geojson=None)

import common.shared_data
from v1.api import process_request
from jaiabot.messages.rest_api_pb2 import APIRequest
from jaiabot.messages.jaia_dccl_pb2 import PamEventReport
from jaiabot.messages.portal_pb2 import PortalToClientMessage

ENDPOINT = 1
T0 = 1797957535000000


def hear(bot_id, start_time, endpoint=ENDPOINT):
    event = PamEventReport(bot_id=bot_id, start_time=start_time, duration=0.5, peak_excess=31.2,
                           peak_level=-39.4, transient=True)
    event.location.lat, event.location.lon = 41.659, -71.273
    common.shared_data.data.process_portal_to_client_message(
        endpoint, PortalToClientMessage(pam_event=event))


def query(after=None, bots=None):
    request = APIRequest()
    if bots is None:
        request.target.all = True
    else:
        request.target.bots.extend(bots)
    request.pam_events.SetInParent()
    if after is not None:
        request.pam_events.after = after
    return process_request(request).pam_events


class TestPamEvents(unittest.TestCase):
    def setUp(self):
        common.shared_data.data = common.shared_data.Data()
        common.shared_data.data.pam_events = common.shared_data.deque(
            maxlen=common.shared_data.MAX_PAM_EVENTS)
        common.shared_data.data.pam_event_count = 0

    def test_no_events_yet(self):
        results = query()
        self.assertEqual(list(results.events), [])
        self.assertEqual(results.last, 0)

    def test_events_are_numbered_as_they_arrive(self):
        hear(1, T0)
        hear(2, T0 + 1000000)
        results = query()
        self.assertEqual([e.bot_id for e in results.events], [1, 2])
        self.assertEqual(results.last, 2)
        self.assertAlmostEqual(results.events[0].peak_excess, 31.2)
        self.assertTrue(results.events[0].transient)
        self.assertAlmostEqual(results.events[0].location.lat, 41.659)

    def test_only_events_after_the_number_asked_for(self):
        hear(1, T0)
        hear(1, T0 + 1000000)
        hear(1, T0 + 2000000)
        results = query(after=2)
        self.assertEqual([e.start_time for e in results.events], [T0 + 2000000])
        self.assertEqual(results.last, 3)
        self.assertEqual(list(query(after=3).events), [])

    def test_the_same_event_from_two_portals_is_kept_once(self):
        hear(1, T0, endpoint=1)
        hear(1, T0, endpoint=2)
        self.assertEqual(query().last, 1)

    def test_only_the_bots_asked_for(self):
        hear(1, T0)
        hear(2, T0)
        results = query(bots=[2])
        self.assertEqual([e.bot_id for e in results.events], [2])
        self.assertEqual(list(query(bots=[3]).events), [])

    def test_the_oldest_events_are_dropped(self):
        for i in range(common.shared_data.MAX_PAM_EVENTS + 5):
            hear(1, T0 + i * 1000000)
        results = query()
        self.assertEqual(len(results.events), common.shared_data.MAX_PAM_EVENTS)
        self.assertEqual(results.last, common.shared_data.MAX_PAM_EVENTS + 5)
        self.assertEqual(results.events[0].start_time, T0 + 5 * 1000000)


if __name__ == '__main__':
    unittest.main()
