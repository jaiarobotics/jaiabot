#!/usr/bin/env python3

# Runs with src/web/rest_api and the compiled jaiabot messages on PYTHONPATH.

import unittest

import jaiabot.messages.rest_api_pb2 as rest_api
from common.api_exception import APIException
from common.target import RECENT_STATUS_TIMEOUT, target_bot_ids_with_recent_status
from jaiabot.messages.jaia_dccl_pb2 import BotStatus
from jaiabot.messages.rest_api_pb2 import APIRequest


class TargetBotIdsWithRecentStatusTest(unittest.TestCase):
    NOW = 1_000_000_000_000_000
    SECOND = 1_000_000

    def bots_heard(self, **seconds_ago):
        """Statuses of bots b<N> received the given number of seconds ago."""
        return {int(name[1:]): BotStatus(bot_id=int(name[1:]), received_time=self.NOW - age * self.SECOND)
                for name, age in seconds_ago.items()}

    def test_all_means_bots_heard_within_the_timeout_in_ascending_order(self):
        bots = self.bots_heard(b5=1, b2=RECENT_STATUS_TIMEOUT - 1, b3=RECENT_STATUS_TIMEOUT,
                               b9=RECENT_STATUS_TIMEOUT + 60)

        self.assertEqual(target_bot_ids_with_recent_status(APIRequest.Nodes(all=True), bots, self.NOW), [2, 5])

    def test_listed_bots_are_planned_for_whether_heard_from_or_not(self):
        bots = self.bots_heard(b2=1000)

        self.assertEqual(target_bot_ids_with_recent_status(APIRequest.Nodes(bots=[7, 2, 7]), bots, self.NOW), [2, 7])

    def test_listed_bots_outside_the_command_bot_id_range_are_an_invalid_target(self):
        with self.assertRaises(APIException) as raised:
            target_bot_ids_with_recent_status(APIRequest.Nodes(bots=[1, -1, 256]), {}, self.NOW)

        self.assertEqual(raised.exception.code, rest_api.API_ERROR__INVALID_TARGET)
        self.assertIn('-1, 256', raised.exception.details)

    def test_listed_bots_at_the_ends_of_the_command_bot_id_range_are_planned_for(self):
        self.assertEqual(target_bot_ids_with_recent_status(APIRequest.Nodes(bots=[255, 0]), {}, self.NOW), [0, 255])

    def test_no_bots_is_an_invalid_target(self):
        for name, target, bots in [('all, none heard recently', APIRequest.Nodes(all=True), self.bots_heard(b1=60)),
                                   ('no bots listed', APIRequest.Nodes(hubs=[1]), {})]:
            with self.subTest(name):
                with self.assertRaises(APIException) as raised:
                    target_bot_ids_with_recent_status(target, bots, self.NOW)
                self.assertEqual(raised.exception.code, rest_api.API_ERROR__INVALID_TARGET)


if __name__ == '__main__':
    unittest.main()
