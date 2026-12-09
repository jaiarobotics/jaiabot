#!/usr/bin/env python3

# Runs without a hub: python3 -m unittest test_survey_planner, with src/web/rest_api and the
# compiled jaiabot messages on PYTHONPATH. CTest runs it as jaiabot_test_rest_api_survey_planner.

import json
import unittest
from pathlib import Path
from unittest import mock

from google.protobuf import json_format

import jaiabot.messages.rest_api_pb2 as rest_api
from common.api_exception import APIException
from common.target import RECENT_STATUS_TIMEOUT, target_bot_ids_with_recent_status
from jaiabot.messages.jaia_dccl_pb2 import BotStatus
from jaiabot.messages.mission_pb2 import MissionPlan, MissionTask
from jaiabot.messages.rest_api_pb2 import APIRequest, SurveyPlanRequest
from survey_planner import geodesy, limits, plan_survey

# Written by src/web/data/survey_planner/__tests__/survey-plan-fixtures.test.ts from the JCC planner
FIXTURE_DIR = Path(__file__).parent / 'survey_planner_fixtures'
GOAL_TOLERANCE = 0.1  # meters

ORIGIN = (-71.27, 41.66)


def coordinate(position):
    return {'lon': position[0], 'lat': position[1]}


def offset(bearing, meters, origin=ORIGIN):
    return geodesy.rhumb_destination(origin, meters, bearing)


def make_request(**changes):
    """A one-lane survey running 110 m north, with changes applied to its JSON form."""
    request = {
        'mission_start': coordinate(offset(180, 50)),
        'mission_end': coordinate(offset(200, 60)),
        'lanes': {
            'centerline_start': coordinate(ORIGIN),
            'centerline_end': coordinate(offset(0, 110)),
            'num_lanes': 1,
            'lane_spacing': 20,
            'point_spacing': 25,
        },
        'survey_task': {
            'type': 'DIVE',
            'dive': {'max_depth': 10, 'depth_interval': 2, 'hold_time': 5},
            'surface_drift': {'drift_time': 15},
        },
        'speeds': {'transit': 3, 'stationkeep_outer': 1},
    }
    for key, value in changes.items():
        if key in request['lanes'] and key not in request:
            request['lanes'][key] = value
        else:
            request[key] = value
    return json_format.ParseDict(request, SurveyPlanRequest())


def task_types(plan):
    return [MissionTask.TaskType.Name(goal.task.type) for goal in plan.goal]


class JCCParityTest(unittest.TestCase):
    def assertPlansMatch(self, actual, expected):
        self.assertEqual(len(actual.goal), len(expected.goal))
        for i, (actual_goal, expected_goal) in enumerate(zip(actual.goal, expected.goal)):
            gap = geodesy.distance((actual_goal.location.lon, actual_goal.location.lat),
                                   (expected_goal.location.lon, expected_goal.location.lat))
            self.assertLess(gap, GOAL_TOLERANCE, f'goal {i} is {gap:.3g} m from the JCC goal')

        actual_rest, expected_rest = MissionPlan(), MissionPlan()
        actual_rest.CopyFrom(actual)
        expected_rest.CopyFrom(expected)
        for goal in list(actual_rest.goal) + list(expected_rest.goal):
            goal.ClearField('location')
        self.assertEqual(actual_rest, expected_rest)

    def test_matches_jcc_fixtures(self):
        paths = sorted(FIXTURE_DIR.glob('*.json'))
        self.assertTrue(paths)
        for path in paths:
            with self.subTest(path.stem):
                fixture = json.loads(path.read_text())
                bot_ids = list(range(1, fixture['num_bots'] + 1))
                expected = [json_format.ParseDict(plan, MissionPlan()) for plan in fixture['plans']]

                result = plan_survey(json_format.ParseDict(fixture['request'], SurveyPlanRequest()), bot_ids)

                self.assertEqual([bot_plan.bot_id for bot_plan in result.bot_plans], bot_ids[:len(expected)])
                self.assertEqual(list(result.idle_bot_ids), bot_ids[len(expected):])
                for bot_plan, plan in zip(result.bot_plans, expected):
                    self.assertPlansMatch(bot_plan.plan, plan)


class SurveyPlannerTest(unittest.TestCase):
    def assertRefused(self, code, request, bot_ids=(1,)):
        with self.assertRaises(APIException) as raised:
            plan_survey(request, list(bot_ids))
        self.assertEqual(raised.exception.code, code)
        return raised.exception.details

    def test_defaults(self):
        plan = plan_survey(make_request(), [1]).bot_plans[0].plan

        self.assertEqual(task_types(plan), ['NONE', 'DIVE', 'DIVE', 'DIVE', 'DIVE', 'DIVE', 'NONE'])
        self.assertEqual(plan.goal[-2].task, plan.goal[1].task)
        self.assertEqual((plan.speeds.transit, plan.speeds.stationkeep_outer), (3, 1))
        self.assertEqual(plan.segments[0].speed, 3)
        self.assertEqual(plan.repeats, 1)
        self.assertEqual(plan.mission_name, '')
        self.assertEqual(plan.start, MissionPlan.START_IMMEDIATELY)
        self.assertTrue(plan.recovery.recover_at_final_goal)
        self.assertFalse(plan.segments[0].HasField('bottom_depth_safety_params'))

    def test_end_task_goes_on_the_last_point_of_every_lane(self):
        request = make_request(num_lanes=3, end_task={'type': 'STATION_KEEP', 'station_keep': {'station_keep_time': 30}})

        plan = plan_survey(request, [1]).bot_plans[0].plan

        lane_ends = [index - 1 for index in plan.segments[0].lane_start_goal_indices[1:]] + [len(plan.goal) - 2]
        station_keeps = [i for i, goal in enumerate(plan.goal) if goal.task.type == MissionTask.STATION_KEEP]
        self.assertEqual(station_keeps, lane_ends)
        self.assertEqual(plan.goal[-1].task.type, MissionTask.NONE)

    def test_safety_return_on_every_mission(self):
        safety_return = {'constant_heading': 90, 'constant_heading_time': 30,
                         'constant_heading_speed': 2, 'safety_depth': 4}

        result = plan_survey(make_request(num_lanes=3, safety_return=safety_return), [1, 2, 3])

        for bot_plan in result.bot_plans:
            self.assertEqual(bot_plan.plan.segments[0].bottom_depth_safety_params.safety_depth, 4)

    def test_drops_parameters_of_other_task_types(self):
        survey_task = {'type': 'SURFACE_DRIFT', 'surface_drift': {'drift_time': 20},
                       'dive': {'max_depth': 10, 'depth_interval': 2, 'hold_time': 5},
                       'station_keep': {'station_keep_time': 30}}

        plan = plan_survey(make_request(survey_task=survey_task), [1]).bot_plans[0].plan

        task = plan.goal[1].task
        self.assertTrue(task.HasField('surface_drift'))
        self.assertFalse(task.HasField('dive'))
        self.assertFalse(task.HasField('station_keep'))

    def test_does_not_check_the_bounds_of_dropped_parameters(self):
        survey_task = {'type': 'SURFACE_DRIFT', 'surface_drift': {'drift_time': 20},
                       'dive': {'max_depth': 60, 'depth_interval': 2, 'hold_time': 5}}

        plan = plan_survey(make_request(survey_task=survey_task), [1]).bot_plans[0].plan

        self.assertFalse(plan.goal[1].task.HasField('dive'))

    def test_plans_go_to_bots_in_ascending_order(self):
        result = plan_survey(make_request(num_lanes=2), [7, 3, 5])

        self.assertEqual([bot_plan.bot_id for bot_plan in result.bot_plans], [3, 5])
        self.assertEqual(list(result.idle_bot_ids), [7])

    def test_centerline_shorter_than_the_point_spacing_gives_one_point_per_lane(self):
        request = make_request(num_lanes=2, centerline_end=coordinate(offset(0, 8)), point_spacing=10)

        for bot_plan in plan_survey(request, [1, 2]).bot_plans:
            self.assertEqual(len(bot_plan.plan.goal), 3)

    def test_refuses_lanes_that_cannot_be_laid_out(self):
        cases = {
            'zero-length centerline': make_request(centerline_end=coordinate(ORIGIN)),
            'point spacing 0': make_request(point_spacing=0),
            'negative point spacing': make_request(point_spacing=-5),
            'point spacing under a meter': make_request(point_spacing=0.5),
            'lane spacing 0 with two lanes': make_request(num_lanes=2, lane_spacing=0),
            'no lanes': make_request(num_lanes=0),
        }
        for name, request in cases.items():
            with self.subTest(name):
                self.assertRefused(rest_api.API_ERROR__INVALID_PARAMETER, request)

    def test_accepts_a_point_spacing_of_one_meter(self):
        plan = plan_survey(make_request(centerline_end=coordinate(offset(0, 5)), point_spacing=1), [1]).bot_plans[0].plan

        self.assertEqual(len(plan.goal), 7)

    def test_lane_spacing_is_unused_with_one_lane(self):
        self.assertEqual(len(plan_survey(make_request(lane_spacing=0), [1]).bot_plans), 1)

    def test_refuses_a_lane_spacing_that_is_not_finite_with_one_lane(self):
        for lane_spacing in ('NaN', 'Infinity'):
            with self.subTest(lane_spacing):
                details = self.assertRefused(rest_api.API_ERROR__INVALID_PARAMETER, make_request(lane_spacing=lane_spacing))
                self.assertIn('lanes.lane_spacing', details)

    def test_refuses_values_outside_the_message_bounds(self):
        dive = {'type': 'DIVE', 'dive': {'max_depth': 60, 'depth_interval': 2, 'hold_time': 5},
                'surface_drift': {'drift_time': 15}}
        straight_dive = {'type': 'DIVE', 'dive': {'max_depth': 10, 'depth_interval': 0, 'hold_time': 5},
                         'surface_drift': {'drift_time': 15}}
        cases = {
            'survey_task.dive.max_depth': make_request(survey_task=dive),
            'survey_task.dive.depth_interval': make_request(survey_task=straight_dive),
            'speeds.transit': make_request(speeds={'transit': 4, 'stationkeep_outer': 1}),
            'mission_start.lat': make_request(mission_start={'lat': 91, 'lon': 0}),
            'safety_return.constant_heading_time': make_request(safety_return={
                'constant_heading': 90, 'constant_heading_time': 400,
                'constant_heading_speed': 2, 'safety_depth': 4}),
            'repeats': make_request(repeats=101),
            'mission_name': make_request(mission_name='é' * 33),
        }
        for field, request in cases.items():
            with self.subTest(field):
                self.assertIn(field, self.assertRefused(rest_api.API_ERROR__INVALID_PARAMETER, request))

    def test_accepts_a_mission_name_of_the_most_bytes(self):
        plan = plan_survey(make_request(mission_name='é' * 32), [1]).bot_plans[0].plan

        self.assertEqual(plan.mission_name, 'é' * 32)

    def test_refuses_missing_fields(self):
        missing_pattern = make_request()
        missing_pattern.ClearField('lanes')
        missing_speeds = make_request()
        missing_speeds.ClearField('speeds')
        cases = {
            'safety_return.safety_depth': make_request(safety_return={'constant_heading': 90}),
            'speeds': missing_speeds,
            'speeds.stationkeep_outer': make_request(speeds={'transit': 2}),
        }

        self.assertRefused(rest_api.API_ERROR__INVALID_PARAMETER, missing_pattern)
        for field, request in cases.items():
            with self.subTest(field):
                self.assertIn(field, self.assertRefused(rest_api.API_ERROR__INVALID_PARAMETER, request))

    def test_refuses_tasks_missing_a_parameter_their_type_uses(self):
        cases = {
            'survey_task.dive.max_depth': make_request(survey_task={
                'type': 'DIVE', 'dive': {'depth_interval': 2, 'hold_time': 5}, 'surface_drift': {'drift_time': 15}}),
            'survey_task.surface_drift.drift_time': make_request(survey_task={
                'type': 'DIVE', 'dive': {'max_depth': 10, 'depth_interval': 2, 'hold_time': 5}}),
            'start_task.station_keep.station_keep_time': make_request(start_task={'type': 'STATION_KEEP'}),
            'end_task.constant_heading.constant_heading_speed': make_request(end_task={
                'type': 'CONSTANT_HEADING',
                'constant_heading': {'constant_heading': 90, 'constant_heading_time': 10}}),
        }
        for field, request in cases.items():
            with self.subTest(field):
                self.assertIn(field, self.assertRefused(rest_api.API_ERROR__INVALID_PARAMETER, request))

    def test_refuses_task_types_the_survey_planner_does_not_offer(self):
        cases = {
            'survey_task.type is STORM_CTD_PROFILE': make_request(survey_task={'type': 'STORM_CTD_PROFILE'}),
            'start_task.type is STORM_AIR_DESCENT': make_request(start_task={'type': 'STORM_AIR_DESCENT'}),
        }
        for problem, request in cases.items():
            with self.subTest(problem):
                self.assertIn(problem, self.assertRefused(rest_api.API_ERROR__INVALID_PARAMETER, request))

    def test_task_without_parameters_needs_none(self):
        plan = plan_survey(make_request(survey_task={'type': 'NONE'}), [1]).bot_plans[0].plan

        self.assertEqual(plan.goal[1].task, MissionTask(type=MissionTask.NONE, start_pam=False))

    def test_lanes_per_bot_limit(self):
        self.assertEqual(len(plan_survey(make_request(num_lanes=14), [1, 2]).bot_plans), 2)

        details = self.assertRefused(rest_api.API_ERROR__PLAN_EXCEEDS_LIMIT, make_request(num_lanes=15), [1, 2])
        self.assertIn('8 lanes on a bot', details)

    def test_waypoint_limit_counts_the_mission_start_and_end(self):
        # 2 lanes of 39 points plus the mission start and end
        at_limit = make_request(num_lanes=2, centerline_end=coordinate(offset(0, 385)), point_spacing=10)
        self.assertEqual(len(plan_survey(at_limit, [1]).bot_plans[0].plan.goal), 80)

        over_limit = make_request(num_lanes=2, centerline_end=coordinate(offset(0, 395)), point_spacing=10)
        details = self.assertRefused(rest_api.API_ERROR__PLAN_EXCEEDS_LIMIT, over_limit)
        self.assertIn('82 waypoints', details)
        self.assertIn('2 over', details)

    def test_stops_laying_out_a_lane_once_it_is_over_the_waypoint_limit(self):
        request = make_request(centerline_end=coordinate(offset(0, 10_000)), point_spacing=1)

        with mock.patch.object(geodesy, 'along', wraps=geodesy.along) as along:
            details = self.assertRefused(rest_api.API_ERROR__PLAN_EXCEEDS_LIMIT, request)

        self.assertLessEqual(along.call_count, limits.MAX_WAYPOINTS + 1)
        self.assertIn('more than the limit of 80 waypoints', details)

    def test_lanes_across_the_antimeridian(self):
        origin = (179.9999, 0)
        request = make_request(num_lanes=3, mission_start=coordinate(offset(180, 50, origin)),
                               mission_end=coordinate(offset(180, 60, origin)),
                               centerline_start=coordinate(origin), centerline_end=coordinate(offset(0, 110, origin)))

        plan = plan_survey(request, [1]).bot_plans[0].plan

        lons = [goal.location.lon for goal in plan.goal]
        self.assertTrue(all(-180 <= lon <= 180 for lon in lons))
        self.assertTrue(any(lon < 0 for lon in lons) and any(lon > 0 for lon in lons))
        # Adjacent lanes stay one lane spacing apart across the antimeridian
        lane_firsts = [plan.goal[index].location for index in plan.segments[0].lane_start_goal_indices]
        for first, second in zip(lane_firsts, lane_firsts[1:]):
            self.assertAlmostEqual(geodesy.distance((first.lon, first.lat), (second.lon, second.lat)), 20, places=3)

    def test_refuses_no_bots(self):
        self.assertRefused(rest_api.API_ERROR__INVALID_TARGET, make_request(), [])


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

    def test_no_bots_is_an_invalid_target(self):
        for name, target, bots in [('all, none heard recently', APIRequest.Nodes(all=True), self.bots_heard(b1=60)),
                                   ('no bots listed', APIRequest.Nodes(hubs=[1]), {})]:
            with self.subTest(name):
                with self.assertRaises(APIException) as raised:
                    target_bot_ids_with_recent_status(target, bots, self.NOW)
                self.assertEqual(raised.exception.code, rest_api.API_ERROR__INVALID_TARGET)


if __name__ == '__main__':
    unittest.main()
