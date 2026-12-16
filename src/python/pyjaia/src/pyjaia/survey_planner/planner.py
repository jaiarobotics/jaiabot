"""Plans a lane survey as the JCC survey planner does (grid-layer.ts, grid-plan.ts and the APPROVED
case of survey-handlers.ts), except that a mission plan over a limit is refused rather than cut down.
"""

import math

from jaiabot.messages.mission_pb2 import MissionPlan, MissionTask
from jaiabot.messages.rest_api_pb2 import SurveyPlanRequest, SurveyPlanResult
from pyjaia import geodesy

from . import limits

# Task types the JCC survey planner offers and the parameters each uses, all of which the JCC always sends;
# parameters of other types are dropped
_TASK_PARAMETERS = {
    MissionTask.NONE: (),
    MissionTask.DIVE: ('dive.max_depth', 'dive.depth_interval', 'dive.hold_time', 'surface_drift.drift_time'),
    MissionTask.SURFACE_DRIFT: ('surface_drift.drift_time',),
    MissionTask.CONSTANT_HEADING: ('constant_heading.constant_heading', 'constant_heading.constant_heading_time',
                                   'constant_heading.constant_heading_speed'),
    MissionTask.STATION_KEEP: ('station_keep.station_keep_time',),
}
_TASK_FIELDS = ('survey_task', 'start_task', 'end_task')

MIN_POINT_SPACING = 1  # meters; the API's own floor, not a DCCL limit


class SurveyPlanError(Exception):
    """A survey that can't be planned as requested; the message says why."""


class InvalidSurveyRequest(SurveyPlanError):
    """A request with a field missing or a value that can't be used."""


class SurveyExceedsLimit(SurveyPlanError):
    """A survey whose mission plans would be over a mission plan limit."""


def _position(coordinate):
    return (coordinate.lon, coordinate.lat)


def _wrap_longitude(lon):
    # turf's rhumb lines keep longitude continuous, so lanes past the antimeridian can exceed 180
    return (lon + 180) % 360 - 180 if not -180 <= lon <= 180 else lon


def _task_for_bot(task):
    packaged = MissionTask(type=task.type)
    for name in {path.split('.')[0] for path in _TASK_PARAMETERS.get(task.type, ())}:
        getattr(packaged, name).CopyFrom(getattr(task, name))
    packaged.start_pam = task.start_pam
    return packaged


def _missing_task_parameters(task, task_name):
    missing = []
    for path in _TASK_PARAMETERS.get(task.type, ()):
        parameters, field = path.split('.')
        if not (task.HasField(parameters) and getattr(task, parameters).HasField(field)):
            missing.append(f'{task_name}.{path}')
    return missing


def _check_request(request):
    missing = request.FindInitializationErrors()
    if request.HasField('speeds'):
        missing += [f'speeds.{field}' for field in ('transit', 'stationkeep_outer') if not request.speeds.HasField(field)]
    for task_name in _TASK_FIELDS:
        if request.HasField(task_name):
            missing += _missing_task_parameters(getattr(request, task_name), task_name)
    if missing:
        raise InvalidSurveyRequest(f'Missing required fields: {", ".join(missing)}')
    if request.WhichOneof('pattern') != 'lanes':
        raise InvalidSurveyRequest("Set a survey pattern: 'lanes'")

    # Only the parameters the missions keep need to be within bounds
    kept = SurveyPlanRequest()
    kept.CopyFrom(request)
    for task_name in _TASK_FIELDS:
        if request.HasField(task_name):
            getattr(kept, task_name).CopyFrom(_task_for_bot(getattr(request, task_name)))
    problems = limits.out_of_bounds(kept)
    for task_name in _TASK_FIELDS:
        task_type = getattr(request, task_name).type
        if request.HasField(task_name) and task_type not in _TASK_PARAMETERS:
            problems.append(f'{task_name}.type is {MissionTask.TaskType.Name(task_type)}; it must be one of '
                            f'{", ".join(MissionTask.TaskType.Name(offered) for offered in _TASK_PARAMETERS)}')
    if request.HasField('repeats') and not limits.MIN_REPEATS <= request.repeats <= limits.MAX_REPEATS:
        problems.append(f'repeats is {request.repeats}; it must be from {limits.MIN_REPEATS} to {limits.MAX_REPEATS}')
    name_bytes = len(request.mission_name.encode('utf-8'))
    if name_bytes > limits.MAX_MISSION_NAME_BYTES:
        problems.append(f'mission_name is {name_bytes} bytes of UTF-8; it must be at most {limits.MAX_MISSION_NAME_BYTES}')

    lanes = request.lanes
    if lanes.num_lanes < 1:
        problems.append('lanes.num_lanes is 0; it must be at least 1')
    if not (math.isfinite(lanes.point_spacing) and lanes.point_spacing >= MIN_POINT_SPACING):
        problems.append(f'lanes.point_spacing is {lanes.point_spacing:g}; it must be at least {MIN_POINT_SPACING}')
    if not math.isfinite(lanes.lane_spacing):
        problems.append(f'lanes.lane_spacing is {lanes.lane_spacing:g}; it must be a finite number')
    elif lanes.num_lanes > 1 and lanes.lane_spacing <= 0:
        problems.append(f'lanes.lane_spacing is {lanes.lane_spacing:g}; it must be greater than 0 with more than one lane')
    if geodesy.distance(_position(lanes.centerline_start), _position(lanes.centerline_end)) == 0:
        problems.append('lanes.centerline_start and lanes.centerline_end are the same point')
    problems += _pole_problems(lanes)

    if problems:
        raise InvalidSurveyRequest('; '.join(problems))


def _pole_problems(lanes):
    """Descriptions of a centerline end at a pole, or of outer lanes that could reach one."""
    ends = {'lanes.centerline_start': lanes.centerline_start.lat, 'lanes.centerline_end': lanes.centerline_end.lat}
    at_pole = [f'{name}.lat is {lat:g}; it must be strictly between -90 and 90'
               for name, lat in ends.items() if abs(lat) >= 90]
    if at_pole:
        return at_pole
    if not math.isfinite(lanes.lane_spacing) or (lanes.num_lanes > 1 and lanes.lane_spacing <= 0):
        return []

    # An offset moves latitude by at most its length, so no lane reaches a pole if this passes
    outer_lane_offset = (lanes.num_lanes - 1) * lanes.lane_spacing / 2
    clear_of_poles = math.radians(90 - max(abs(lat) for lat in ends.values())) * geodesy.EARTH_RADIUS
    if outer_lane_offset < clear_of_poles:
        return []
    return [f'lanes.lane_spacing is {lanes.lane_spacing:g} with {lanes.num_lanes} lanes, which puts the outer lanes '
            f'{outer_lane_offset:g} m from the centerline; they must be less than {clear_of_poles:.0f} m from it '
            f'to stay clear of the poles']


def _check_lanes_per_bot(num_lanes, num_bots):
    lanes_per_bot = math.ceil(num_lanes / num_bots)
    if lanes_per_bot > limits.MAX_LANES_PER_BOT:
        raise SurveyExceedsLimit(
            f'{num_lanes} lanes on {num_bots} bot{"" if num_bots == 1 else "s"} puts {lanes_per_bot} lanes on a bot, '
            f'{lanes_per_bot - limits.MAX_LANES_PER_BOT} over the limit of {limits.MAX_LANES_PER_BOT} lanes per bot. '
            f'Use at least {math.ceil(num_lanes / limits.MAX_LANES_PER_BOT)} bots or plan fewer lanes.')


def _lane_lines(survey, mission_start):
    """Lanes parallel to the centerline and centered on it, ordered outward from the mission start."""
    centerline = [_position(survey.centerline_start), _position(survey.centerline_end)]
    direction = geodesy.rhumb_bearing(centerline[0], centerline[1]) + 90
    offset = (((survey.num_lanes - 1) * survey.lane_spacing) / 2) * -1
    lines = []
    for _ in range(survey.num_lanes):
        lines.append(geodesy.translate(centerline, offset, direction))
        offset += survey.lane_spacing

    start = _position(mission_start)
    if geodesy.distance(lines[0][0], start) > geodesy.distance(lines[-1][0], start):
        lines.reverse()
    return lines


def _lane_points(line, point_spacing):
    """A point every point_spacing along the lane, starting at its start and short of its end, up
    to one point more than a mission can hold."""
    length = geodesy.line_length(line)
    points = []
    along = 0
    while along < length and len(points) <= limits.MAX_WAYPOINTS:
        points.append(geodesy.along(line, along))
        along += point_spacing
    return points


def _lane_waypoints(request, points):
    """One lane as its own mission: the mission start, the lane's points and the mission end, each
    with its task. The last lane point gets the end task."""
    start_task = _task_for_bot(request.start_task) if request.HasField('start_task') else _task_for_bot(MissionTask())
    survey_task = _task_for_bot(request.survey_task)
    end_task = _task_for_bot(request.end_task) if request.HasField('end_task') else survey_task
    waypoints = [(_position(request.mission_start), start_task)]
    waypoints += [(point, survey_task) for point in points[:-1]]
    waypoints.append((points[-1], end_task))
    waypoints.append((_position(request.mission_end), _task_for_bot(MissionTask())))
    return waypoints


def _fit_lanes_to_bots(lanes, num_bots):
    """Merges adjacent lanes into one mission per bot, the first bots taking the extra lanes. The
    mission start and end appear once per mission, not once per lane.

    Returns:
        list[tuple[list, list[int]]]: Each mission's waypoints and the goal index each lane starts at.
    """
    lanes_per_bot, extra_lanes = divmod(len(lanes), num_bots)
    missions = []
    covered = 0
    while covered < len(lanes):
        count = lanes_per_bot + (1 if extra_lanes > 0 else 0)
        extra_lanes = max(extra_lanes - 1, 0)
        waypoints = []
        lane_starts = []
        for i in range(covered, covered + count):
            lane = lanes[i]
            is_first = i == covered
            is_last = i + 1 == covered + count
            lane_starts.append(len(waypoints) + (1 if is_first else 0))
            waypoints += lane[0 if is_first else 1:len(lane) if is_last else len(lane) - 1]
        missions.append((waypoints, lane_starts))
        covered += count
    return missions


def _build_plan(request, waypoints, lane_starts):
    plan = MissionPlan(start=MissionPlan.START_IMMEDIATELY, movement=MissionPlan.TRANSIT)
    for (lon, lat), task in waypoints:
        goal = plan.goal.add()
        goal.location.lat = lat
        goal.location.lon = _wrap_longitude(lon)
        goal.task.CopyFrom(task)
    plan.recovery.recover_at_final_goal = True
    plan.speeds.transit = request.speeds.transit
    plan.speeds.stationkeep_outer = request.speeds.stationkeep_outer
    plan.repeats = request.repeats
    plan.mission_name = request.mission_name

    segment = plan.segments.add(start_goal_index=0, speed=request.speeds.transit)
    if request.HasField('safety_return'):
        segment.bottom_depth_safety_params.CopyFrom(request.safety_return)
    segment.lane_start_goal_indices.extend(lane_starts)
    return plan


def plan_survey(request, bot_ids):
    """Plans a survey for the given bots as the JCC survey planner does.

    Args:
        request (SurveyPlanRequest): The survey to plan.
        bot_ids (list[int]): Bots to plan for, in any order.

    Returns:
        SurveyPlanResult: One mission plan per bot that gets lanes, in ascending bot ID order, and the
        bots left without one.

    Raises:
        InvalidSurveyRequest: For a request with a field missing or a value that can't be used.
        SurveyExceedsLimit: For mission plans that would be over a limit.
        ValueError: For no bots.
    """
    bot_ids = sorted(bot_ids)
    if not bot_ids:
        raise ValueError('No bots to plan the survey for')
    _check_request(request)
    _check_lanes_per_bot(request.lanes.num_lanes, len(bot_ids))

    lanes = [_lane_waypoints(request, _lane_points(line, request.lanes.point_spacing))
             for line in _lane_lines(request.lanes, request.mission_start)]
    missions = _fit_lanes_to_bots(lanes, len(bot_ids))

    largest = max(range(len(missions)), key=lambda i: len(missions[i][0]))
    count = len(missions[largest][0])
    if count > limits.MAX_WAYPOINTS:
        if any(len(lane) - 2 > limits.MAX_WAYPOINTS for lane in lanes):
            size = f'more than the limit of {limits.MAX_WAYPOINTS} waypoints, mission start and end included'
        else:
            size = (f'{count} waypoints, mission start and end included, '
                    f'{count - limits.MAX_WAYPOINTS} over the limit of {limits.MAX_WAYPOINTS}')
        raise SurveyExceedsLimit(
            f"Bot {bot_ids[largest]}'s mission has {size}. Use a wider point spacing, a shorter centerline or more bots.")

    result = SurveyPlanResult()
    for bot_id, (waypoints, lane_starts) in zip(bot_ids, missions):
        result.mission_plans.add(bot_id=bot_id, mission_plan=_build_plan(request, waypoints, lane_starts))
    result.idle_bot_ids.extend(bot_ids[len(missions):])
    return result
