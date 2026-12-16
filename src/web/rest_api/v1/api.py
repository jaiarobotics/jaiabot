import google.protobuf.json_format
import jaiabot.messages.rest_api_pb2 as rest_api
from jaiabot.messages.rest_api_pb2 import TaskPacketQuery, APIRequest, APIResponse, RecordQuery
import jaiabot.messages.portal_pb2
from jaiabot.messages.jaia_dccl_pb2 import Command, Hub2HubCommand
import dccl.option_extensions_pb2

from pyjaia.kmz import getKMZ
from pyjaia.csv import task_packets_to_csv
from pyjaia.contours import task_packets_to_geojson

import common.shared_data
from common.crudl_records import RecordNotFound, InvalidRecordName
from common.time import utc_now_microseconds
from common.api_exception import APIException
from v1 import pam_audio as pam_audio_files

import logging
from pathlib import Path
import io
import zipfile
import shutil
import subprocess
from http import HTTPStatus
from flask import Response, request, send_file


l = logging.getLogger(__name__)


def bot_ids_to_command(target: APIRequest.Nodes):
    """Gets the IDs of the bots a command for a REST Nodes object goes to: every bot heard from for
    `all`, otherwise every bot requested, heard from or not.

    WARNING:
        This function is not thread safe and should only be called within a `with common.shared_data.data_lock:` block.

    Args:
        target (APIRequest.Nodes): The Nodes object containing the target information.

    Returns:
        list: The bot IDs.
    """
    if target.all:
        return list(common.shared_data.data.bots.keys())
    # The hub can reach a bot over XBee or Iridium that this API hasn't heard from since it started
    return list(target.bots)


def process_request(jaia_request: APIRequest) -> APIResponse:
    action = jaia_request.WhichOneof("action")
    # call function in this module with the same name as action
    if action in globals():
        return globals()[action](jaia_request)
    else:
        raise APIException(rest_api.API_ERROR__NOT_IMPLEMENTED, "Action '" + action + "' has not yet been implemented in the REST API")

def send_client_to_portal_message(endpoint, msg):
    client_id = requesting_client_id()
    if client_id is not None:
        msg.client_id = client_id

    # queue.Queue is threadsafe
    common.shared_data.get_queue(endpoint).put(msg)


MISSION_NAME_MAX_BYTES = Hub2HubCommand.DESCRIPTOR.fields_by_name['mission_name'].GetOptions().Extensions[
    dccl.option_extensions_pb2.field].max_length


def fit_mission_name(name):
    """The name's longest leading part that fits Hub2HubCommand.mission_name, cut between UTF-8 characters."""
    return name.encode('utf-8')[:MISSION_NAME_MAX_BYTES].decode('utf-8', errors='ignore')


def requesting_client_id():
    """The operator client (JCC or JED) that sent the request, or None for other API users."""
    return request.headers.get('clientId')


def take_control_for_requesting_client():
    """Makes the requesting client the controlling client, as JCC expects when it sends a command.

    WARNING:
        This function is not thread safe and should only be called within a `with common.shared_data.data_lock:` block.
    """
    client_id = requesting_client_id()
    if client_id is not None:
        common.shared_data.data.controlling_client_id = client_id

def status(jaia_request: APIRequest) -> APIResponse:
    jaia_response = APIResponse()

    with common.shared_data.data_lock:
        if jaia_request.target.all:
            for bot_id,bot_status in common.shared_data.data.bots.items():
                jaia_response.status.bots.extend([bot_status])
                jaia_response.target.bots.append(bot_id)

            for hub_id,hub_status in common.shared_data.data.hubs.items():
                jaia_response.status.hubs.extend([hub_status])
                jaia_response.target.hubs.append(hub_id)
        else:
            for bot_id in jaia_request.target.bots:
                if bot_id in common.shared_data.data.bots.keys():
                    jaia_response.status.bots.extend([common.shared_data.data.bots[bot_id]])
                    jaia_response.target.bots.append(bot_id)
                else: # empty bot status to indicate we haven't heard from this bot
                    empty = jaia_response.status.bots.add()
                    empty.bot_id=bot_id
                    empty.time=0

            for hub_id in jaia_request.target.hubs:
                if hub_id in common.shared_data.data.hubs.keys():
                    jaia_response.status.hubs.extend([common.shared_data.data.hubs[hub_id]])
                    jaia_response.target.hubs.append(hub_id)
                else: # empty hub status to indicate we haven't heard from this hub
                    empty = jaia_response.status.hubs.add()
                    empty.hub_id=hub_id
                    empty.time=0

        for bot_id in jaia_response.target.bots:
            if bot_id in common.shared_data.data.active_mission_plans:
                active_mission_plan = jaia_response.status.active_mission_plans.add()
                active_mission_plan.bot_id = bot_id
                active_mission_plan.mission_plan.CopyFrom(common.shared_data.data.active_mission_plans[bot_id])

        if common.shared_data.data.controlling_client_id is not None:
            jaia_response.status.controlling_client_id = common.shared_data.data.controlling_client_id

    jaia_response.status.time = utc_now_microseconds()
    return jaia_response

def engineering_status(jaia_request: APIRequest) -> APIResponse:
    jaia_response = APIResponse()
    jaia_response.engineering_status.SetInParent()

    with common.shared_data.data_lock:
        bots_engineering = common.shared_data.data.bots_engineering
        bot_ids = bots_engineering.keys() if jaia_request.target.all else [bot_id for bot_id in jaia_request.target.bots if bot_id in bots_engineering]

        for bot_id in bot_ids:
            jaia_response.engineering_status.bots.extend([bots_engineering[bot_id]])
            jaia_response.target.bots.append(bot_id)

    return jaia_response

def metadata(jaia_request: APIRequest) -> APIResponse:
    jaia_response = APIResponse()
    with common.shared_data.data_lock:
        # We only serve hub metadata as this isn't currently sent over XBee
        if jaia_request.target.bots:
            raise APIException(rest_api.API_ERROR__INVALID_TARGET, 'Metadata is only available for hubs (not bots) through this API')

        if jaia_request.target.all:
            for hub_id,hub_metadata in common.shared_data.data.hub_metadata.items():
                jaia_response.metadata.hubs.extend([common.shared_data.data.hub_metadata[hub_id]])
                jaia_response.target.hubs.append(hub_id)
        else:
            for hub_id in jaia_request.target.hubs:
                if hub_id in common.shared_data.data.hub_metadata:
                    jaia_response.metadata.hubs.extend([common.shared_data.data.hub_metadata[hub_id]])
                    jaia_response.target.hubs.append(hub_id)
                else: # empty hub metadata to indicate we haven't heard from this hub
                    empty = jaia_response.metadata.hubs.add()
                    empty.hub_id=hub_id

    return jaia_response


def task_packets(jaia_request: APIRequest):
    if jaia_request.target.all:
        bot_ids = None
    else:
        bot_ids = jaia_request.target.bots

    start_time = jaia_request.task_packets.start_time if jaia_request.task_packets.HasField('start_time') else None
    end_time = jaia_request.task_packets.end_time if jaia_request.task_packets.HasField('end_time') else None
    mission_names = list(jaia_request.task_packets.mission_name) or None

    if jaia_request.task_packets.excluded_only:
        included = False
    elif jaia_request.task_packets.included_only:
        included = True
    else:
        included = None

    is_json = jaia_request.task_packets.format == TaskPacketQuery.JSON

    with common.shared_data.data_lock:
        task_packet_database = common.shared_data.data.task_packet_database
        # Offloaded task packets are loaded when a hub reports a successful offload, not on every
        # poll: scanning the offload directory here ran once a second per JCC, under data_lock
        version = task_packet_database.task_packets_version

        if is_json and jaia_request.task_packets.HasField('known_version') and jaia_request.task_packets.known_version == version:
            jaia_response = APIResponse()
            jaia_response.task_packets.version = version
            jaia_response.task_packets.unchanged = True
            return jaia_response

        task_packets = task_packet_database.query_task_packets(bot_ids, start_time, end_time, included=included, mission_names=mission_names, limit=jaia_request.task_packets.limit)

    if is_json:
        jaia_response = APIResponse()
        jaia_response.task_packets.packets.extend(task_packets)
        jaia_response.task_packets.version = version
        return jaia_response

    elif jaia_request.task_packets.format == TaskPacketQuery.KMZ:
        kmz_data = getKMZ(task_packets)
        return kmz_data, {'Content-Type': 'application/vnd.google-earth.kmz'}

    elif jaia_request.task_packets.format == TaskPacketQuery.CSV:
        csv_string = task_packets_to_csv(task_packets)
        return csv_string, {'Content-Type': 'text/csv'}

    elif jaia_request.task_packets.format == TaskPacketQuery.GEOJSON_CONTOURS:
        geojson_contours = task_packets_to_geojson(task_packets)
        return geojson_contours, {'Content-Type': 'application/vnd.geo+json'}

    else:
        l.warning("Invalid format type for task packets: " + str(jaia_request.task_packets.format))
        raise APIException(rest_api.API_ERROR__INVALID_TYPE, "Invalid format type for task packets: " + str(jaia_request.task_packets.format))


def missions(jaia_request: APIRequest) -> APIResponse:
    jaia_response = APIResponse()
    with common.shared_data.data_lock:
        if jaia_request.target.all:
            bot_ids = None
        else:
            bot_ids = jaia_request.target.bots

        start_time = jaia_request.missions.start_time if jaia_request.missions.HasField('start_time') else None
        end_time = jaia_request.missions.end_time if jaia_request.missions.HasField('end_time') else None

        mission_summaries = common.shared_data.data.task_packet_database.query_mission_summaries(bot_ids, start_time, end_time)
        jaia_response.missions.mission_summaries.extend(mission_summaries)
    return jaia_response


def command(jaia_request: APIRequest) -> APIResponse:
    jaia_response = APIResponse()

    # Bots to send Command to
    bots = list()

    # Hubs to send Command from
    hubs = list()    

    with common.shared_data.data_lock:
        bots = bot_ids_to_command(jaia_request.target)

        if not jaia_request.target.hubs:
            # if no hubs specified, send via all hubs
            hubs = common.shared_data.data.hubs.keys()
        else:
            # don't bother to send commands via hubs we haven't heard from
            hubs = [value for value in jaia_request.target.hubs if value in common.shared_data.data.hubs.keys()] 

        command = jaia_request.command
        command.time = utc_now_microseconds()
        # the hubs cut the name the same way, so task packets from both sources match
        if command.plan.HasField('mission_name'):
            command.plan.mission_name = fit_mission_name(command.plan.mission_name)

        for bot_id in bots:
            jaia_response.target.bots.append(bot_id)

        for hub_id in hubs:
            jaia_response.target.hubs.append(hub_id)

        endpoints = common.shared_data.data.endpoints_for_hubs(hubs)
        for endpoint in endpoints:
            for bot_id in bots:
                command.bot_id = bot_id

                client_to_portal_msg = jaiabot.messages.portal_pb2.ClientToPortalMessage()
                client_to_portal_msg.command.CopyFrom(command)

                send_client_to_portal_message(endpoint, client_to_portal_msg)

        jaia_response.command_result.command_sent = (len(endpoints) > 0 and len(bots) > 0)

        if jaia_response.command_result.command_sent:
            take_control_for_requesting_client()

            # Lets task packets be grouped by the mission that produced them
            if command.type == Command.MISSION_PLAN and command.plan.HasField('mission_name'):
                for bot_id in bots:
                    common.shared_data.data.task_packet_database.add_mission_command(command.plan.mission_name, bot_id, command.time)
    
    return jaia_response


def command_for_hub(jaia_request: APIRequest) -> APIResponse:
    jaia_response = APIResponse()

    with common.shared_data.data_lock:
        if jaia_request.target.all:
            # all the hubs we know about
            hubs = list(common.shared_data.data.hubs.keys())
        else:
            hubs = list(jaia_request.target.hubs)

        # A portal runs a CommandForHub on its own hub whatever hub_id it names, so a hub
        # only heard through another hub's portal can't be sent one
        portal_endpoints = dict(common.shared_data.data.portal_endpoints)
        unreachable = [hub_id for hub_id in hubs if hub_id not in portal_endpoints]
        if unreachable and not jaia_request.target.all:
            unheard = [hub_id for hub_id in unreachable if hub_id not in common.shared_data.data.hubs]
            if unheard:
                raise APIException(rest_api.API_ERROR__INVALID_TARGET, f"Hub {', '.join(str(hub_id) for hub_id in unheard)} has not been heard from, so there is no connection to send the command through.")
            identified_endpoints = set(portal_endpoints.values())
            unidentified = [hub_id for hub_id in unreachable
                            if common.shared_data.data.hub_endpoints.get(hub_id) not in identified_endpoints]
            if unidentified:
                raise APIException(rest_api.API_ERROR__INVALID_TARGET, f"Hub {', '.join(str(hub_id) for hub_id in unidentified)} is heard through a portal that has not yet sent its metadata, so it is not yet known whether that portal runs on it. Try again shortly.")
            raise APIException(rest_api.API_ERROR__INVALID_TARGET, f"Hub {', '.join(str(hub_id) for hub_id in unreachable)} is not connected to this REST API, only heard through another hub. Send the command from that hub's JCC.")
        hubs = [hub_id for hub_id in hubs if hub_id in portal_endpoints]

    for hub_id in hubs:
        command = jaia_request.command_for_hub
        command.hub_id = hub_id
        command.time = utc_now_microseconds()

        client_to_portal_msg = jaiabot.messages.portal_pb2.ClientToPortalMessage()
        client_to_portal_msg.command_for_hub.CopyFrom(command)

        send_client_to_portal_message(portal_endpoints[hub_id], client_to_portal_msg)
        jaia_response.target.hubs.append(hub_id)

    jaia_response.command_result.command_sent = len(hubs) > 0

    if jaia_response.command_result.command_sent:
        with common.shared_data.data_lock:
            take_control_for_requesting_client()

    return jaia_response


def depth_contours(jaia_request: APIRequest):
    geojson_contours = task_packets_to_geojson(jaia_request.depth_contours.packets)
    return geojson_contours, {'Content-Type': 'application/vnd.geo+json'}


def take_control(jaia_request: APIRequest) -> APIResponse:
    jaia_response = APIResponse()
    with common.shared_data.data_lock:
        common.shared_data.data.controlling_client_id = jaia_request.take_control
        jaia_response.controlling_client_id = common.shared_data.data.controlling_client_id
    return jaia_response


def engineering_command(jaia_request: APIRequest) -> APIResponse:
    jaia_response = APIResponse()
    with common.shared_data.data_lock:
        client_id = requesting_client_id()
        controlling_client_id = common.shared_data.data.controlling_client_id
        # Engineering changes from a second operator would fight the one in control
        if client_id is not None and controlling_client_id is not None and client_id != controlling_client_id:
            raise APIException(rest_api.API_ERROR__NOT_IN_CONTROL, f"Client {client_id} is not in control. Take control before sending engineering commands.")

        bots = bot_ids_to_command(jaia_request.target)
        hubs = list(common.shared_data.data.hubs.keys())
        endpoints = common.shared_data.data.endpoints_for_hubs(hubs)

        engineering_command = jaia_request.engineering_command
        engineering_command.time = utc_now_microseconds()

        for endpoint in endpoints:
            for bot_id in bots:
                engineering_command.bot_id = bot_id

                client_to_portal_msg = jaiabot.messages.portal_pb2.ClientToPortalMessage()
                client_to_portal_msg.engineering_command.CopyFrom(engineering_command)

                send_client_to_portal_message(endpoint, client_to_portal_msg)

        jaia_response.target.bots.extend(bots)
        jaia_response.target.hubs.extend(hubs)
        jaia_response.command_result.command_sent = len(endpoints) > 0 and len(bots) > 0

        if jaia_response.command_result.command_sent:
            take_control_for_requesting_client()

    return jaia_response


def task_packet_include(jaia_request: APIRequest) -> APIResponse:
    jaia_response = APIResponse()
    with common.shared_data.data_lock:
        common.shared_data.data.task_packet_database.set_task_packet_included(
            jaia_request.task_packet_include.task_packet_id,
            jaia_request.task_packet_include.include
        )
        jaia_response.task_packet_include_response.success = True
    return jaia_response


def download_ctd_profiles(_: APIRequest) -> Response:
    """Provides access to CTD files on the Hub
    """
    dir = Path("/var/log/jaiabot/bot_offload")
    downloaded_dir = Path("/var/log/jaiabot/ctd_downloaded")
    downloaded_dir.mkdir(parents=True, exist_ok=True)
    files = [
        path
        for path in dir.glob("*.unb")
        if not (downloaded_dir / path.name).exists()
    ] if dir.exists() else []

    if len(files) == 0:
        return Response(status=HTTPStatus.NO_CONTENT)

    zip_file = io.BytesIO()
    with zipfile.ZipFile(zip_file, "w", zipfile.ZIP_DEFLATED) as zf:
        for path in files:
            zf.write(path, arcname=path.name)
    zip_file.seek(0)
    zip_name = "jaia-ctd.zip"

    # Move zipped files to archive so they are not re-zipped
    ctd_archive = dir / "ctd_archive"
    ctd_archive.mkdir(parents=True, exist_ok=True)
    for ctd_file in files:
        archived_file = ctd_archive / ctd_file.name
        try:
            shutil.move(str(ctd_file), archived_file)
        except PermissionError:
            if not archived_file.exists():
                raise
            l.warning(
                f"CTD profile archived but source could not be removed: {ctd_file}"
            )
        (downloaded_dir / ctd_file.name).touch()
    
    return send_file(
        zip_file,
        as_attachment=True,
        download_name=zip_name,
        mimetype="application/zip",
    )



def record_query(jaia_request: APIRequest) -> APIResponse:
    jaia_response = APIResponse()
    records_request = jaia_request.record_query

    if records_request.type == RecordQuery.RecordType.EXCLUSION_ZONE:
        records = common.shared_data.data.exclusion_zones
    else:
        records = common.shared_data.data.mission_sets

    try:
        with common.shared_data.data_lock:
            if records_request.HasField("list"):
                jaia_response.record_query_response.names.extend(records.list())
            if records_request.HasField("get_name"):
                jaia_response.record_query_response.content = records.get(records_request.get_name)
            if records_request.HasField("delete_name"):
                records.delete(records_request.delete_name)
            if records_request.HasField("save_name"):
                records.save(records_request.save_name, records_request.save_content)
    except RecordNotFound as e:
        raise APIException(rest_api.API_ERROR__RECORD_NOT_FOUND, str(e))
    except InvalidRecordName as e:
        raise APIException(rest_api.API_ERROR__INVALID_RECORD_NAME, str(e))

    return jaia_response


pam_audio_transfers = pam_audio_files.Transfers()


def pam_audio_bot_link(bot_id: int) -> pam_audio_files.BotLink:
    """The way to reach a bot's PAM audio: over the fleet Wi-Fi, or on this machine in simulation."""
    with common.shared_data.data_lock:
        hubs = list(common.shared_data.data.hubs.values())
        metadata = list(common.shared_data.data.hub_metadata.values())
    if any(m.is_simulation for m in metadata):
        return pam_audio_files.BotLink(None)
    if not hubs:
        raise APIException(rest_api.API_ERROR__BOT_UNREACHABLE, 'No hub status yet, so the fleet is not known')
    try:
        address = subprocess.run(['jaia_ip', '--query_type', 'addr', '--node_type', 'bot', '--ip_net', 'wlan',
                                  '--fleet_id', str(hubs[0].fleet_id), '--node_id', str(bot_id)],
                                 capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError) as e:
        raise APIException(rest_api.API_ERROR__INTERNAL_ERROR, f'Could not work out the address of bot {bot_id}: {e}')
    return pam_audio_files.BotLink(address)


def pam_audio(jaia_request: APIRequest) -> APIResponse:
    jaia_response = APIResponse()
    query = jaia_request.pam_audio
    response = jaia_response.pam_audio
    response.SetInParent()

    try:
        if query.action == rest_api.PamAudioQuery.LIST:
            database = common.shared_data.data.task_packet_database
            response.recordings.extend(pam_audio_files.list_recordings(
                pam_audio_bot_link(query.bot_id), query.bot_id, database.mission_name_for_command))
        elif query.action == rest_api.PamAudioQuery.DOWNLOAD:
            response.transfer.CopyFrom(pam_audio_transfers.start(
                pam_audio_bot_link(query.bot_id), query.bot_id, list(query.audio_file),
                common.shared_data.data.task_packet_database.mission_name_for_command))
            return jaia_response
    except pam_audio_files.BotUnreachable as e:
        raise APIException(rest_api.API_ERROR__BOT_UNREACHABLE,
                           f'Could not reach bot {query.bot_id} over the fleet Wi-Fi: {e}')
    except pam_audio_files.TransferInProgress as e:
        raise APIException(rest_api.API_ERROR__TRANSFER_IN_PROGRESS, str(e))
    except ValueError as e:
        raise APIException(rest_api.API_ERROR__INVALID_TYPE, str(e))

    transfer = pam_audio_transfers.status(query.bot_id)
    if transfer is not None:
        response.transfer.CopyFrom(transfer)
    return jaia_response
