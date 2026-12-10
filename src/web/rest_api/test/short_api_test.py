#!/usr/bin/env python3

import requests
import json
import datetime
import os
import argparse


parser = argparse.ArgumentParser(description="Parse API host and port from command line.")
parser.add_argument('--api_host', type=str, default="127.0.0.1", help='The API host')
parser.add_argument('--api_port', type=int, default=9092, help='The API port')
parser.add_argument('--https', action='store_true', help='Use HTTPS')
parser.add_argument('--https-skip-verify', action='store_true', help='Skip https verification')

args = parser.parse_args()

verify=True
if args.https_skip_verify:
    verify=False


def is_subset(subset, superset):
    """
    Check if the subset dictionary is a subset of the superset dictionary.
    This works recursively for nested dictionaries.
    """
    for key, value in subset.items():
        if key not in superset:
            return False
        if isinstance(value, dict):
            if not isinstance(superset[key], dict):
                return False
            if not is_subset(value, superset[key]):
                return False
        else:
            if superset[key] != value:
                return False
    return True

    
def run_request(req_json, expected_response_subset=dict()):
    print("#### REQUEST ####")
    print(json.dumps(req_json))

    http='http'
    if args.https or args.api_port == 443:
        http='https'
    res = requests.post(f'{http}://{args.api_host}:{args.api_port}/jaia/v1', json=req_json, verify=verify)
    assert(res.ok)
    print("#### RESPONSE ####")
    print(json.dumps(res.json()))
    assert(is_subset(expected_response_subset, res.json()))
    print("")

run_request({"target": {"all": True}, "status": True},
            expected_response_subset={"request": {"status": True, "target": {"all": True}}, "status": {}})

run_request({"target": {"all": True}, "metadata": True},
            expected_response_subset={"request": {"metadata": True, "target": {"all": True}}, "metadata": {}})

run_request({"target": {"all": True}, "command": {"type": "STOP"}},
            expected_response_subset={"request": {"command": {"type": "STOP"}, "target": {"all": True}}, "command_result": { "command_sent": True}})

run_request({"target": {"all": True}, "command_for_hub": {"type": "SET_HUB_LOCATION", "hub_location": { "lat": 41.7, "lon": -70.3 }}},
            expected_response_subset={"request": {"command_for_hub": {"type": "SET_HUB_LOCATION"}, "target": {"all": True}}, "command_result": { "command_sent": True}})

# Invalid field: API_ERROR__COULD_NOT_PARSE_API_REQUEST_JSON
run_request({"target": {"bots": [1]}, "foo": True},
            expected_response_subset={"error": {"code": "API_ERROR__COULD_NOT_PARSE_API_REQUEST_JSON"}})

# Not initialized: API_ERROR__REQUEST_NOT_INITIALIZED
run_request({"target": {"all": True}, "command_for_hub": {"type": "SET_HUB_LOCATION", "hub_location": { "lat": 41.7 }}},
            expected_response_subset={"error": {"code": "API_ERROR__REQUEST_NOT_INITIALIZED"}})


run_request({"target": {"bots": [1]}, "metadata": True},
            expected_response_subset={"error": {"code": "API_ERROR__INVALID_TARGET"}})

SURVEY = {"mission_start": {"lat": 41.6612, "lon": -71.2735}, "mission_end": {"lat": 41.6610, "lon": -71.2738},
          "lanes": {"centerline_start": {"lat": 41.6615, "lon": -71.2730}, "centerline_end": {"lat": 41.6624, "lon": -71.2730},
                    "num_lanes": 2, "lane_spacing": 20, "point_spacing": 25},
          "survey_task": {"type": "SURFACE_DRIFT", "surface_drift": {"drift_time": 10}},
          "speeds": {"transit": 2, "stationkeep_outer": 1}}

run_request({"target": {"all": True}, "survey_plan": SURVEY},
            expected_response_subset={"request": {"target": {"all": True}}, "survey_plan_result": {}})

run_request({"target": {"bots": [1, 2]}, "survey_plan": SURVEY},
            expected_response_subset={"request": {"target": {"bots": [1, 2]}}, "target": {"bots": [1, 2]},
                                      "survey_plan_result": {}})

run_request({"target": {"bots": [1]}, "survey_plan": {**SURVEY, "lanes": {**SURVEY["lanes"], "point_spacing": 0}}},
            expected_response_subset={"error": {"code": "API_ERROR__INVALID_PARAMETER"}})

run_request({"target": {"bots": [1]}, "survey_plan": {**SURVEY, "lanes": {**SURVEY["lanes"], "num_lanes": 8}}},
            expected_response_subset={"error": {"code": "API_ERROR__PLAN_EXCEEDS_LIMIT"}})

# Test and time the task packet endpoint
now_micros = int(datetime.datetime.now().timestamp() * 1e6)
DAY = 1e6 * 60 * 60 * 24 # microseconds in a day

run_request({"target": {"bots": [1]}, "task_packets": {"start_time": now_micros - 28 * DAY, "end_time": now_micros + DAY}},
            expected_response_subset={"request": {"task_packets": {}, "target": {"bots": [1]}}, "task_packets": {}})
