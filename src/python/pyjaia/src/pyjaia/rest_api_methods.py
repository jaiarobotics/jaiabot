from typing import Iterable

# Any web page the operator's browser loads can send a GET without asking the user, so GET
# is limited to requests that change nothing.

# Actions GET may request, each with the fields of its message GET may set (None: all of them)
READ_ONLY_ACTIONS = {
    'status': None,
    'metadata': None,
    'engineering_status': None,
    'task_packets': None,
    'missions': None,
    'depth_contours': None,
    'record_query': frozenset({'type', 'list', 'get_name'}),
}


def allowed_over_get(action: str, fields_set: Iterable[str] = ()) -> bool:
    """Whether a request for `action` that sets the action's fields `fields_set` may be made with GET."""
    if action not in READ_ONLY_ACTIONS:
        return False
    read_only_fields = READ_ONLY_ACTIONS[action]
    return read_only_fields is None or set(fields_set) <= read_only_fields
