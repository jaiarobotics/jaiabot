#!/usr/bin/env python3

import os
import re
import sys
import unittest

SOURCE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
sys.path.insert(0, os.path.join(SOURCE_DIR, "src", "python", "pyjaia", "src"))

from pyjaia.rest_api_methods import READ_ONLY_ACTIONS, allowed_over_get

REST_API_PROTO = os.path.join(SOURCE_DIR, "src", "lib", "messages", "rest_api.proto")


def proto_block(text, opening):
    """The text between the braces that follow `opening`."""
    start = text.index("{", text.index(opening)) + 1
    depth = 1
    for i in range(start, len(text)):
        depth += {"{": 1, "}": -1}.get(text[i], 0)
        if depth == 0:
            return text[start:i]
    raise ValueError(f"unbalanced braces after {opening!r}")


def top_level_field_names(block):
    """The names of the fields declared directly in a message or oneof block, not in nested blocks."""
    top_level, depth = [], 0
    for c in block:
        depth += {"{": 1, "}": -1}.get(c, 0)
        top_level.append(c if depth == 0 or c in "{}" else " ")
    return re.findall(r"(?:optional\s+|required\s+|repeated\s+)?[\w.]+\s+(\w+)\s*=\s*\d+", "".join(top_level))


class TestAllowedOverGet(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(REST_API_PROTO) as f:
            proto = re.sub(r"//[^\n]*", "", f.read())
        api_request = proto_block(proto, "message APIRequest")
        cls.actions = set(top_level_field_names(proto_block(api_request, "oneof action")))
        cls.record_query_fields = set(top_level_field_names(proto_block(proto, "message RecordQuery")))

    def test_proto_parsed(self):
        self.assertIn("status", self.actions)
        self.assertIn("command", self.actions)
        self.assertIn("save_name", self.record_query_fields)

    def test_read_only_actions_exist(self):
        self.assertLessEqual(set(READ_ONLY_ACTIONS), self.actions)
        for action, fields in READ_ONLY_ACTIONS.items():
            if fields is not None:
                self.assertEqual(action, "record_query")
                self.assertLessEqual(fields, self.record_query_fields)

    def test_queries_allowed(self):
        for action in ("status", "metadata", "engineering_status", "task_packets", "missions", "depth_contours"):
            self.assertTrue(allowed_over_get(action), action)
        self.assertTrue(allowed_over_get("task_packets", ["start_time", "end_time", "format"]))

    def test_state_changing_actions_refused(self):
        for action in ("command", "command_for_hub", "take_control", "engineering_command",
                       "task_packet_include", "download_ctd_profiles"):
            self.assertFalse(allowed_over_get(action), action)

    def test_every_other_action_refused(self):
        for action in self.actions - set(READ_ONLY_ACTIONS):
            self.assertFalse(allowed_over_get(action), action)

    def test_unknown_action_refused(self):
        self.assertFalse(allowed_over_get("reboot_bot"))
        self.assertFalse(allowed_over_get(""))

    def test_record_query_reads_only(self):
        self.assertTrue(allowed_over_get("record_query", ["type", "list"]))
        self.assertTrue(allowed_over_get("record_query", ["type", "get_name"]))
        self.assertTrue(allowed_over_get("record_query", []))
        self.assertFalse(allowed_over_get("record_query", ["type", "save_name", "save_content"]))
        self.assertFalse(allowed_over_get("record_query", ["type", "delete_name"]))
        self.assertFalse(allowed_over_get("record_query", ["type", "list", "delete_name"]))

    def test_record_query_writes_refused(self):
        for field in self.record_query_fields - {"type", "list", "get_name"}:
            self.assertFalse(allowed_over_get("record_query", ["type", field]), field)

    def test_fields_given_as_generator(self):
        self.assertFalse(allowed_over_get("record_query", (f for f in ["delete_name"])))


if __name__ == "__main__":
    unittest.main()
