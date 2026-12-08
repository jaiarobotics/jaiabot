##
## Parses target string into Protobuf Target object
##

import re
import jaiabot.messages.rest_api_pb2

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
SURVEY_PLAN_REPORTING_TIMEOUT = 30  # seconds


def survey_plan_bot_ids(target, bots, now):
    """IDs of the bots a survey is planned for, in ascending order: the bots listed, heard from or
    not, or for `all`, every bot whose status arrived less than SURVEY_PLAN_REPORTING_TIMEOUT ago.

    Args:
        target (APIRequest.Nodes): Requested target.
        bots (dict[int, BotStatus]): Latest status of each bot heard from, with its received_time set.
        now (int): Current time in microseconds since the epoch.

    Returns:
        list[int]: The bot IDs.

    Raises:
        APIException: API_ERROR__INVALID_TARGET if there are no such bots.
    """
    if not target.all:
        bot_ids = sorted(set(target.bots))
        if not bot_ids:
            raise APIException(jaiabot.messages.rest_api_pb2.API_ERROR__INVALID_TARGET,
                               "Target at least one bot, or 'all'")
        return bot_ids

    oldest = now - SURVEY_PLAN_REPORTING_TIMEOUT * 1_000_000
    bot_ids = sorted(bot_id for bot_id, status in bots.items() if status.received_time > oldest)
    if not bot_ids:
        raise APIException(jaiabot.messages.rest_api_pb2.API_ERROR__INVALID_TARGET,
                           f"No bot's status has arrived in the last {SURVEY_PLAN_REPORTING_TIMEOUT} s, "
                           "so 'all' matches no bots")
    return bot_ids
