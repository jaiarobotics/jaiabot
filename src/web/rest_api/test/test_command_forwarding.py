#!/usr/bin/env python3

# Runs without a hub: python3 -m unittest test_command_forwarding, with src/web/rest_api,
# pyjaia and the compiled jaiabot messages on PYTHONPATH

import importlib.util
import sys
import types
import unittest
from queue import Queue

from flask import Flask

# pyjaia.contours needs cmocean, which only the contour endpoints use
if importlib.util.find_spec('cmocean') is None:
    sys.modules['pyjaia.contours'] = types.SimpleNamespace(task_packets_to_geojson=None)

import common.shared_data
from common.api_exception import APIException
from v1.api import MISSION_NAME_MAX_BYTES, process_request
import jaiabot.messages.rest_api_pb2 as rest_api
from jaiabot.messages.rest_api_pb2 import APIRequest
from jaiabot.messages.jaia_dccl_pb2 import BotStatus, Command, CommandForHub
from jaiabot.messages.hub_pb2 import HubStatus
from jaiabot.messages.metadata_pb2 import DeviceMetadata
from jaiabot.messages.portal_pb2 import ActiveMissionPlans, PortalToClientMessage


HUB_ID = 1
ENDPOINT = 1
HEARD_BOT_ID = 2
UNHEARD_BOT_ID = 5

app = Flask(__name__)


def hear_hub(hub_id=HUB_ID, endpoint=ENDPOINT):
    common.shared_data.data.process_portal_to_client_message(
        endpoint, PortalToClientMessage(hub_status=HubStatus(hub_id=hub_id)))


def hear_bot(bot_id):
    common.shared_data.data.process_portal_to_client_message(
        ENDPOINT, PortalToClientMessage(bot_status=BotStatus(bot_id=bot_id)))


def hear_active_mission_plans(*bot_ids):
    plans = ActiveMissionPlans()
    for bot_id in bot_ids:
        command = plans.command.add(bot_id=bot_id, time=0, type=Command.MISSION_PLAN)
        command.plan.mission_name = f'bot {bot_id} mission'
    common.shared_data.data.process_portal_to_client_message(
        ENDPOINT, PortalToClientMessage(active_mission_plans=plans))


def hear_portal(hub_id=HUB_ID, endpoint=ENDPOINT):
    common.shared_data.data.process_portal_to_client_message(
        endpoint, PortalToClientMessage(device_metadata=DeviceMetadata(hub_id=hub_id)))


def sent_messages(endpoint=ENDPOINT):
    queue = common.shared_data.to_portal_queue[endpoint]
    messages = []
    while not queue.empty():
        messages.append(queue.get_nowait())
    return messages


def send(request):
    with app.test_request_context():
        return process_request(request)


def bot_command(target):
    return APIRequest(target=target, command=Command(bot_id=0, time=0, type=Command.STOP))


def engineering_command(target):
    request = APIRequest(target=target)
    request.engineering_command.query_bot_status = True
    return request


def hub_command(hub_id):
    return APIRequest(target=APIRequest.Nodes(hubs=[hub_id]),
                      command_for_hub=CommandForHub(hub_id=hub_id, time=0, type=CommandForHub.SCAN_FOR_BOTS))


def forget_everything():
    data = common.shared_data.data
    data.hubs = {}
    data.bots = {}
    data.hub_endpoints = {}
    data.portal_endpoints = {}
    data.hub_metadata = {}
    data.active_mission_plans = {}
    data.controlling_client_id = None
    common.shared_data.to_portal_queue.clear()
    common.shared_data.to_portal_queue[ENDPOINT] = Queue()


class CommandForwardingTest(unittest.TestCase):
    def setUp(self):
        forget_everything()

    def test_bot_command_reaches_a_bot_not_heard_from(self):
        hear_hub()
        self.assertNotIn(UNHEARD_BOT_ID, common.shared_data.data.bots)

        response = send(bot_command(APIRequest.Nodes(bots=[UNHEARD_BOT_ID])))

        self.assertTrue(response.command_result.command_sent)
        self.assertEqual(list(response.target.bots), [UNHEARD_BOT_ID])
        self.assertEqual([m.command.bot_id for m in sent_messages()], [UNHEARD_BOT_ID])

    def test_bot_command_is_not_sent_without_a_hub(self):
        hear_bot(HEARD_BOT_ID)
        self.assertEqual(common.shared_data.data.hub_endpoints, {})

        response = send(bot_command(APIRequest.Nodes(bots=[HEARD_BOT_ID, UNHEARD_BOT_ID])))

        self.assertFalse(response.command_result.command_sent)
        self.assertEqual(sent_messages(), [])

    def test_bot_command_for_all_goes_to_the_bots_heard_from(self):
        hear_hub()
        hear_bot(HEARD_BOT_ID)

        response = send(bot_command(APIRequest.Nodes(all=True)))

        self.assertTrue(response.command_result.command_sent)
        self.assertEqual([m.command.bot_id for m in sent_messages()], [HEARD_BOT_ID])

    def test_engineering_command_reaches_a_bot_not_heard_from(self):
        hear_hub()
        self.assertNotIn(UNHEARD_BOT_ID, common.shared_data.data.bots)

        response = send(engineering_command(APIRequest.Nodes(bots=[UNHEARD_BOT_ID])))

        self.assertTrue(response.command_result.command_sent)
        self.assertEqual(list(response.target.bots), [UNHEARD_BOT_ID])
        self.assertEqual([m.engineering_command.bot_id for m in sent_messages()], [UNHEARD_BOT_ID])

    def test_engineering_command_is_not_sent_without_a_hub(self):
        response = send(engineering_command(APIRequest.Nodes(bots=[UNHEARD_BOT_ID])))

        self.assertFalse(response.command_result.command_sent)
        self.assertEqual(sent_messages(), [])

    def test_hub_command_reaches_a_hub_whose_portal_is_connected(self):
        hear_hub()
        hear_portal()

        response = send(hub_command(HUB_ID))

        self.assertTrue(response.command_result.command_sent)
        self.assertEqual([m.command_for_hub.hub_id for m in sent_messages()], [HUB_ID])

    def test_hub_command_for_a_hub_not_heard_from_is_refused(self):
        hear_hub()
        hear_portal()
        unheard_hub_id = HUB_ID + 1
        self.assertNotIn(unheard_hub_id, common.shared_data.data.hubs)

        with self.assertRaises(APIException) as raised:
            send(hub_command(unheard_hub_id))

        self.assertEqual(raised.exception.code, rest_api.API_ERROR__INVALID_TARGET)
        self.assertIn('not been heard from', raised.exception.details)
        self.assertEqual(sent_messages(), [])


class PortalHearingSeveralHubsTest(unittest.TestCase):
    """A hub with no rest_api.pb.cfg has one endpoint, labelled 1, that carries its own status as
    hub 2 and a relayed hub's. The endpoint label is not a hub ID, so commands must go once through
    the endpoint, never by hub ID (SW-2717)."""

    OWN_HUB_ID = 2
    RELAYED_HUB_ID = 30

    def setUp(self):
        forget_everything()
        hear_hub(self.OWN_HUB_ID)
        hear_hub(self.RELAYED_HUB_ID)
        hear_portal(self.OWN_HUB_ID)

    def test_bot_command_to_a_bot_not_heard_from_goes_once_through_the_portal(self):
        response = send(bot_command(APIRequest.Nodes(bots=[UNHEARD_BOT_ID])))

        self.assertTrue(response.command_result.command_sent)
        self.assertEqual([m.command.bot_id for m in sent_messages()], [UNHEARD_BOT_ID])

    def test_engineering_command_to_a_bot_not_heard_from_goes_once_through_the_portal(self):
        response = send(engineering_command(APIRequest.Nodes(bots=[UNHEARD_BOT_ID])))

        self.assertTrue(response.command_result.command_sent)
        self.assertEqual([m.engineering_command.bot_id for m in sent_messages()], [UNHEARD_BOT_ID])

    def test_hub_command_for_a_relayed_hub_is_refused(self):
        with self.assertRaises(APIException) as raised:
            send(hub_command(self.RELAYED_HUB_ID))

        self.assertEqual(raised.exception.code, rest_api.API_ERROR__INVALID_TARGET)
        self.assertIn('only heard through another hub', raised.exception.details)
        self.assertEqual(sent_messages(), [])

    def test_hub_command_for_all_goes_only_to_the_portal_s_own_hub(self):
        request = APIRequest(target=APIRequest.Nodes(all=True),
                             command_for_hub=CommandForHub(hub_id=0, time=0, type=CommandForHub.SCAN_FOR_BOTS))

        response = send(request)

        self.assertTrue(response.command_result.command_sent)
        self.assertEqual([m.command_for_hub.hub_id for m in sent_messages()], [self.OWN_HUB_ID])


class CloudHubOffloadTest(unittest.TestCase):
    """On the CloudHub, an offload command goes only to the CloudHub's own hub manager, which hands
    it to the field hub that most recently reached the bot; a bot no field hub has reached is
    refused."""

    CLOUDHUB_ID = 30
    CLOUDHUB_ENDPOINT = 30
    REACHED_BOT_ID = 2

    def setUp(self):
        forget_everything()
        common.shared_data.to_portal_queue[self.CLOUDHUB_ENDPOINT] = Queue()
        self.hear_hub_reaching(self.CLOUDHUB_ID, [UNHEARD_BOT_ID])
        self.hear_hub_reaching(1, [self.REACHED_BOT_ID])
        self.hear_hub_reaching(3, [])
        hear_portal(self.CLOUDHUB_ID, self.CLOUDHUB_ENDPOINT)

    def hear_hub_reaching(self, hub_id, bot_ids, endpoint=CLOUDHUB_ENDPOINT):
        status = HubStatus(hub_id=hub_id)
        for bot_id in bot_ids:
            status.reached_bot.add(bot_id=bot_id, last_reached_age=5)
        common.shared_data.data.process_portal_to_client_message(
            endpoint, PortalToClientMessage(hub_status=status))

    def offload(self, *bot_ids, command_type=Command.RECOVERED):
        return send(APIRequest(target=APIRequest.Nodes(bots=list(bot_ids)),
                               command=Command(bot_id=0, time=0, type=command_type)))

    def test_an_offload_goes_once_through_the_cloudhub_s_portal(self):
        for command_type in (Command.RECOVERED, Command.RETRY_DATA_OFFLOAD):
            response = self.offload(self.REACHED_BOT_ID, command_type=command_type)

            self.assertTrue(response.command_result.command_sent)
            self.assertFalse(response.command_result.HasField('details'))
            self.assertEqual([m.command.bot_id for m in sent_messages(self.CLOUDHUB_ENDPOINT)],
                             [self.REACHED_BOT_ID])

    def test_an_offload_for_a_bot_no_field_hub_has_reached_is_refused(self):
        with self.assertRaises(APIException) as raised:
            self.offload(UNHEARD_BOT_ID)

        self.assertEqual(raised.exception.code, rest_api.API_ERROR__INVALID_TARGET)
        self.assertEqual(raised.exception.details, f'no hub can reach bot {UNHEARD_BOT_ID}')
        self.assertEqual(sent_messages(self.CLOUDHUB_ENDPOINT), [])

    def test_only_the_bots_no_field_hub_has_reached_are_refused(self):
        response = self.offload(self.REACHED_BOT_ID, UNHEARD_BOT_ID)

        self.assertTrue(response.command_result.command_sent)
        self.assertEqual(response.command_result.details, f'no hub can reach bot {UNHEARD_BOT_ID}')
        self.assertEqual(list(response.target.bots), [self.REACHED_BOT_ID])
        self.assertEqual([m.command.bot_id for m in sent_messages(self.CLOUDHUB_ENDPOINT)],
                         [self.REACHED_BOT_ID])

    def test_other_commands_are_not_refused(self):
        response = send(bot_command(APIRequest.Nodes(bots=[UNHEARD_BOT_ID])))

        self.assertTrue(response.command_result.command_sent)
        self.assertEqual([m.command.bot_id for m in sent_messages(self.CLOUDHUB_ENDPOINT)],
                         [UNHEARD_BOT_ID])

    def test_a_field_hub_s_own_portal_gets_no_offload_command(self):
        # a REST API connected to a field hub's portal as well as the CloudHub's
        self.hear_hub_reaching(1, [self.REACHED_BOT_ID], endpoint=ENDPOINT)
        hear_portal(1, ENDPOINT)

        self.offload(self.REACHED_BOT_ID)
        self.assertEqual([m.command.bot_id for m in sent_messages(self.CLOUDHUB_ENDPOINT)],
                         [self.REACHED_BOT_ID])
        self.assertEqual(sent_messages(ENDPOINT), [])

        send(bot_command(APIRequest.Nodes(bots=[self.REACHED_BOT_ID])))
        self.assertEqual(len(sent_messages(self.CLOUDHUB_ENDPOINT)), 1)
        self.assertEqual(len(sent_messages(ENDPOINT)), 1)


class FieldHubOffloadTest(unittest.TestCase):
    def setUp(self):
        forget_everything()
        hear_hub()
        hear_portal()
        hear_hub(30)

    def test_a_field_hub_sends_an_offload_whatever_has_been_reached(self):
        response = send(APIRequest(target=APIRequest.Nodes(bots=[UNHEARD_BOT_ID]),
                                   command=Command(bot_id=0, time=0, type=Command.RECOVERED)))

        self.assertTrue(response.command_result.command_sent)
        self.assertEqual([m.command.bot_id for m in sent_messages()], [UNHEARD_BOT_ID])


class MissionNameTest(unittest.TestCase):
    def setUp(self):
        forget_everything()
        hear_hub()

    def send_mission(self, mission_name):
        request = APIRequest(target=APIRequest.Nodes(bots=[UNHEARD_BOT_ID]),
                             command=Command(bot_id=0, time=0, type=Command.MISSION_PLAN))
        request.command.plan.mission_name = mission_name
        send(request)
        return [m.command.plan.mission_name for m in sent_messages()]

    def test_a_name_that_fits_is_sent_unchanged(self):
        self.assertEqual(self.send_mission('Bay survey'), ['Bay survey'])

    def test_a_long_name_is_cut_to_the_hub2hub_limit(self):
        self.assertEqual(self.send_mission('n' * (MISSION_NAME_MAX_BYTES + 5)),
                         ['n' * MISSION_NAME_MAX_BYTES])

    def test_the_cut_never_splits_a_character(self):
        # é is 2 UTF-8 bytes, so the last one would end one byte past the limit
        name = 'n' * (MISSION_NAME_MAX_BYTES - 1) + 'é'
        self.assertEqual(self.send_mission(name), ['n' * (MISSION_NAME_MAX_BYTES - 1)])


class ActiveMissionPlansTest(unittest.TestCase):
    def setUp(self):
        forget_everything()
        hear_bot(HEARD_BOT_ID)

    def served_mission_names(self):
        response = send(APIRequest(target=APIRequest.Nodes(all=True), status=True))
        return {plan.bot_id: plan.mission_plan.mission_name
                for plan in response.status.active_mission_plans}

    def test_a_new_mission_shows_before_the_bot_reports_again(self):
        hear_active_mission_plans(HEARD_BOT_ID)
        self.assertEqual(self.served_mission_names(),
                         {HEARD_BOT_ID: f'bot {HEARD_BOT_ID} mission'})

    def test_a_restarted_hub_manager_s_empty_set_clears_the_missions(self):
        status = PortalToClientMessage(bot_status=BotStatus(bot_id=HEARD_BOT_ID))
        status.active_mission_plan.mission_name = 'before the restart'
        common.shared_data.data.process_portal_to_client_message(ENDPOINT, status)
        self.assertEqual(self.served_mission_names(), {HEARD_BOT_ID: 'before the restart'})
        hear_active_mission_plans()
        self.assertEqual(self.served_mission_names(), {})


if __name__ == '__main__':
    unittest.main()
