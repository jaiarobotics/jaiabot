"""Limits each survey mission plan must meet, read from the DCCL options in the message definitions."""

import math

import dccl.option_extensions_pb2
from google.protobuf.descriptor import FieldDescriptor
from jaiabot.messages.jaia_dccl_pb2 import Hub2HubCommand
from jaiabot.messages.mission_pb2 import MissionPlan


def _dccl_options(descriptor, field_name):
    return descriptor.fields_by_name[field_name].GetOptions().Extensions[dccl.option_extensions_pb2.field]


# The hub sends a mission plan in fragments of at most max_repeat goals each
MAX_WAYPOINTS = (_dccl_options(MissionPlan.DESCRIPTOR, 'goal').max_repeat *
                 int(_dccl_options(MissionPlan.DESCRIPTOR, 'expected_fragments').max))
MAX_LANES_PER_BOT = _dccl_options(MissionPlan.Segment.DESCRIPTOR, 'lane_start_goal_indices').max_repeat
MIN_REPEATS = int(_dccl_options(MissionPlan.DESCRIPTOR, 'repeats').min)
MAX_REPEATS = int(_dccl_options(MissionPlan.DESCRIPTOR, 'repeats').max)
# MissionPlan.mission_name is not sent over the radio; hub-to-hub messages carry it with this limit
MAX_MISSION_NAME_BYTES = _dccl_options(Hub2HubCommand.DESCRIPTOR, 'mission_name').max_length

_NUMERIC_TYPES = {
    FieldDescriptor.TYPE_DOUBLE, FieldDescriptor.TYPE_FLOAT,
    FieldDescriptor.TYPE_INT32, FieldDescriptor.TYPE_INT64, FieldDescriptor.TYPE_SINT32,
    FieldDescriptor.TYPE_SINT64, FieldDescriptor.TYPE_UINT32, FieldDescriptor.TYPE_UINT64,
}


def _format(value):
    return f'{value:g}'


def out_of_bounds(message, path=''):
    """Every numeric field set in a message, nested messages included, whose value is outside its
    DCCL min and max.

    Args:
        message: Message to check.
        path (str): Dotted path of the message, prefixed to the field names reported.

    Returns:
        list[str]: One description per field out of bounds, naming the field, its value and its bounds.
    """
    problems = []
    for field, value in message.ListFields():
        field_path = f'{path}{field.name}'
        if field.type == FieldDescriptor.TYPE_MESSAGE:
            if field.label != FieldDescriptor.LABEL_REPEATED:
                problems += out_of_bounds(value, field_path + '.')
            continue
        if field.type not in _NUMERIC_TYPES:
            continue
        options = field.GetOptions().Extensions[dccl.option_extensions_pb2.field]
        if not options.HasField('min') and not options.HasField('max'):
            continue
        low = options.min if options.HasField('min') else -math.inf
        high = options.max if options.HasField('max') else math.inf
        if not low <= value <= high:
            problems.append(f'{field_path} is {_format(value)}; it must be from {_format(low)} to {_format(high)}')
    return problems
