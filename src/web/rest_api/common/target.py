##
## Parses target string into Protobuf Target object
##

import re
import dccl.option_extensions_pb2
import jaiabot.messages.rest_api_pb2
from jaiabot.messages.jaia_dccl_pb2 import Command

from common.api_exception import APIException

def validate(target_str):
    pattern = re.compile(r'^(all|((h\d+|b\d+)(,(h\d+|b\d+))*))$')
    if not pattern.match(target_str):
        raise APIException(jaiabot.messages.rest_api_pb2.API_ERROR__INVALID_TARGET, "Target '" + target_str + "' is invalid. It must be 'all', or a comma-delimited string of 'hN' for hub, 'bM' for bot N. For example 'h1,b2,b3,b4' or 'b1,b10'")

def parse(target_str):
    validate(target_str)
    
    target = jaiabot.messages.rest_api_pb2.APIRequest.Nodes()
    
    if target_str.strip() == "all":
        target.all = True
        return target
    
    elements = target_str.split(',')

    # use a set to remove duplicates
    bots=set()
    hubs=set()
    for element in elements:
        element = element.strip()
        if re.match(r"h\d+", element):
            hub_number = int(re.findall(r"\d+", element)[0])
            hubs.add(hub_number)
        elif re.match(r"b\d+", element):
            bot_number = int(re.findall(r"\d+", element)[0])
            bots.add(bot_number)

    for b in sorted(bots):
        target.bots.append(b)

    for b in sorted(hubs):
        target.hubs.append(b)

        
    return target


# The JCC's autoAssign treats a bot as available for this long after its last status
RECENT_STATUS_TIMEOUT = 30  # seconds

_BOT_ID_OPTIONS = Command.DESCRIPTOR.fields_by_name['bot_id'].GetOptions().Extensions[dccl.option_extensions_pb2.field]
MIN_BOT_ID = int(_BOT_ID_OPTIONS.min)
MAX_BOT_ID = int(_BOT_ID_OPTIONS.max)


def target_bot_ids_with_recent_status(target, bots, now):
    """IDs of the target bots, in ascending order: the bots listed, heard from or not, or for `all`,
    every bot whose status arrived less than RECENT_STATUS_TIMEOUT ago.

    Args:
        target (APIRequest.Nodes): Requested target.
        bots (dict[int, BotStatus]): Latest status of each bot heard from, with its received_time set.
        now (int): Current time in microseconds since the epoch.

    Returns:
        list[int]: The bot IDs.

    Raises:
        APIException: API_ERROR__INVALID_TARGET if there are no such bots, or a listed bot ID is outside
            the range a Command can carry.
    """
    if not target.all:
        bot_ids = sorted(set(target.bots))
        if not bot_ids:
            raise APIException(jaiabot.messages.rest_api_pb2.API_ERROR__INVALID_TARGET,
                               "Target at least one bot, or 'all'")
        out_of_range = [bot_id for bot_id in bot_ids if not MIN_BOT_ID <= bot_id <= MAX_BOT_ID]
        if out_of_range:
            raise APIException(jaiabot.messages.rest_api_pb2.API_ERROR__INVALID_TARGET,
                               f"Bot IDs must be {MIN_BOT_ID} to {MAX_BOT_ID}, not {', '.join(map(str, out_of_range))}")
        return bot_ids

    oldest = now - RECENT_STATUS_TIMEOUT * 1_000_000
    bot_ids = sorted(bot_id for bot_id, status in bots.items() if status.received_time > oldest)
    if not bot_ids:
        raise APIException(jaiabot.messages.rest_api_pb2.API_ERROR__INVALID_TARGET,
                           f"No bot's status has arrived in the last {RECENT_STATUS_TIMEOUT} s, "
                           "so 'all' matches no bots")
    return bot_ids
