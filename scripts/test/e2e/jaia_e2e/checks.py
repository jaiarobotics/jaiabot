"""Tiered assertions, so a failure names the layer that broke rather than just the run."""

import collections
import itertools

from . import api, mission

LIVENESS, EXECUTION, OFFLOAD, CONTENT = 'liveness', 'execution', 'offload', 'content'
# before execution, since bots commanded through a hub that cannot reach them fail there too
HUB2HUB = 'hub2hub'
# last, so that first_failing_tier names the layer that broke rather than the fact
# that the run stopped
TRIAL = 'trial'
TIERS = (LIVENESS, HUB2HUB, EXECUTION, OFFLOAD, CONTENT, TRIAL)

DIVE = 'IN_MISSION__UNDERWAY__TASK__DIVE__'
DIVE_STATES = (
    'IN_MISSION__UNDERWAY__TASK__DIVE__POWERED_DESCENT',
    'IN_MISSION__UNDERWAY__TASK__DIVE__HOLD',
    'IN_MISSION__UNDERWAY__TASK__DIVE__UNPOWERED_ASCENT',
    'IN_MISSION__UNDERWAY__TASK__DIVE__REACQUIRE_GPS',
    'IN_MISSION__UNDERWAY__TASK__DIVE__SURFACE_DRIFT',
)
READY = 'PRE_DEPLOYMENT__READY'
# recover_at_final_goal leaves a bot station-keeping at the recovery point; it only
# stops once told to, so any recovery state means it finished its goals
RECOVERY = 'IN_MISSION__UNDERWAY__RECOVERY'
RECOVERY_STOPPED = RECOVERY + '__STOPPED'
DATA_OFFLOAD = 'POST_DEPLOYMENT__DATA_OFFLOAD'
POST_IDLE = 'POST_DEPLOYMENT__IDLE'
POST_FAILED = 'POST_DEPLOYMENT__FAILED'
ABORT = 'IN_MISSION__UNDERWAY__ABORT'
OFFLOAD_FAILED_WARNING = 'WARNING__MISSION__DATA_OFFLOAD_FAILED'
# hub-to-hub carries a waypoint with DCCL's rounding, well within a metre
WAYPOINT_MATCH_TOLERANCE_M = 2.0


class Check:
    def __init__(self, tier, name, passed, detail=''):
        self.tier, self.name, self.passed, self.detail = tier, name, passed, detail

    def __repr__(self):
        return f'<{self.tier}/{self.name} {"pass" if self.passed else "FAIL"}: {self.detail}>'


class Observations:
    """What the poll trace saw, since a bot's state is only visible while it is in it."""

    def __init__(self):
        self.states = collections.defaultdict(collections.Counter)
        self.transitions = collections.defaultdict(list)
        self.last_location = {}
        # a bot drifts once it leaves recovery, and over a slow link such as Iridium
        # offload can take long enough for that to carry it well off its last goal
        self.recovery_location = {}
        self.health = collections.defaultdict(set)
        self.errors = collections.defaultdict(set)
        self.warnings = collections.defaultdict(set)
        # keyed by state as well, since a fault named beside a state the bot has left
        # is as likely to be from somewhere else in the run
        self.faults_in_state = collections.defaultdict(
            lambda: collections.defaultdict(set))
        self.hub_offload_percentage = {}
        self.last_warnings = {}
        # bots each hub was seen offloading, from the hub's own status: a hub heard over
        # hub-to-hub never carries bot_offload, as it is not in that link's encoding
        self.hub_offloaded_bots = collections.defaultdict(set)
        # times a hub's queue went missing while bots still waited and then came back,
        # which JCC shows as the queue emptying and filling again
        self.hub_offload_gaps = collections.defaultdict(int)
        self._last_bot_offload = {}
        # a queue that drains between two polls also goes missing with bots waiting, so
        # a dropout is only a gap once the queue comes back
        self._hubs_with_dropped_queue = set()
        # the mission names the hub gave each bot's status
        self.mission_names = collections.defaultdict(set)

    def ingest(self, status):
        for bot in api.bot_statuses(status):
            bot_id = bot.get('bot_id')
            if bot_id is None:
                continue
            state = bot.get('mission_state', '')
            if state:
                self.states[bot_id][state] += 1
                if not self.transitions[bot_id] or self.transitions[bot_id][-1] != state:
                    self.transitions[bot_id].append(state)
            if 'location' in bot:
                self.last_location[bot_id] = (bot['location']['lat'], bot['location']['lon'])
                if state.startswith(RECOVERY):
                    self.recovery_location[bot_id] = self.last_location[bot_id]
            if bot.get('health_state'):
                self.health[bot_id].add(bot['health_state'])
            if bot.get('mission_name'):
                self.mission_names[bot_id].add(bot['mission_name'])
            errors, warnings = api.bot_faults(bot)
            self.errors[bot_id].update(errors)
            self.warnings[bot_id].update(warnings)
            if state:
                self.faults_in_state[bot_id][state].update(errors or warnings)
            self.last_warnings[bot_id] = warnings
        for hub in api.hub_statuses(status):
            hub_id = hub.get('hub_id')
            bot_offload = hub.get('bot_offload')
            percentage = (bot_offload or {}).get('data_offload_percentage')
            if percentage is not None:
                self.hub_offload_percentage[hub_id] = percentage
            if bot_offload and 'bot_id' in bot_offload:
                self.hub_offloaded_bots[hub_id].add(bot_offload['bot_id'])
            if bot_offload and hub_id in self._hubs_with_dropped_queue:
                self._hubs_with_dropped_queue.discard(hub_id)
                self.hub_offload_gaps[hub_id] += 1
            elif not bot_offload and (self._last_bot_offload.get(hub_id) or {}).get('bots_pending'):
                self._hubs_with_dropped_queue.add(hub_id)
            self._last_bot_offload[hub_id] = bot_offload

    def saw(self, bot_id, state):
        return self.states[bot_id][state] > 0

    def dive_cycles(self, bot_id):
        """Dives the trace entered, counting each unbroken run of DIVE substates once.

        The hub only holds a dive's task packet once the bot offloads, so this is what
        a running mission can be counted by. A cycle short enough to fall entirely
        between two polls is missed, which undercounts rather than inventing a dive.
        """
        return sum(1 for in_dive, _ in itertools.groupby(
            self.transitions[bot_id], lambda state: state.startswith(DIVE)) if in_dive)

    def reached_recovery(self, bot_id):
        return any(s.startswith(RECOVERY) for s in self.states[bot_id])


def liveness_checks(status, metadata, expected_bots, expected_version=None):
    checks = []
    reporting = api.bot_ids(status)
    missing = sorted(set(expected_bots) - set(reporting))
    checks.append(Check(LIVENESS, 'all bots report status', not missing,
                        f'reporting {reporting}, missing {missing}' if missing
                        else f'bots {reporting}'))
    checks.append(Check(LIVENESS, 'a hub reports status', bool(api.hub_statuses(status)),
                        f'{len(api.hub_statuses(status))} hub(s)'))
    for bot in api.bot_statuses(status):
        health = bot.get('health_state', '')
        errors, warnings = api.bot_faults(bot)
        detail = health or '(none reported)'
        if errors:
            detail += f'; errors: {", ".join(errors)}'
        if warnings:
            detail += f'; warnings: {", ".join(warnings)}'
        checks.append(Check(LIVENESS, f'bot {bot["bot_id"]} health',
                            health != 'HEALTH__FAILED' and not errors, detail))
    if expected_version:
        for hub in metadata.get('hubs', []):
            reported = hub.get('jaiabot_version', {}).get('full_version', '')
            checks.append(Check(LIVENESS, 'hub reports the expected jaiabot version',
                                reported == expected_version,
                                f'reported {reported!r}, expected {expected_version!r}'))
    return checks


def execution_checks(observations, expected_bots, expected_dives, goals_by_bot,
                     position_tolerance_m):
    checks = []
    # What the bot did is judged by whether the mission ran to recovery and by the task
    # packets it sent, not by which states a 5-second poll happened to catch. A state the
    # bot passes through quickly - reacquiring GPS, a powered descent under warp - is
    # routinely missed, and asserting on that reddens runs that dived perfectly well.
    for bot_id in expected_bots:
        checks.append(Check(EXECUTION, f'bot {bot_id} never aborted',
                            not observations.saw(bot_id, ABORT),
                            'entered ABORT' if observations.saw(bot_id, ABORT) else 'no abort'))
        # POST_DEPLOYMENT__FAILED belongs to the offload tier; counting it here would
        # redden two tiers for one fault and hide which layer actually broke
        failed = sorted(s for s in observations.states[bot_id]
                        if s.endswith('__FAILED') and not s.startswith('POST_DEPLOYMENT__'))
        # only what the bot reported while it was in the state being named: the run-wide
        # set would pin an unrelated mid-mission warning on a startup failure
        faults = sorted({fault for state in failed
                         for fault in observations.faults_in_state[bot_id][state]})
        checks.append(Check(EXECUTION, f'bot {bot_id} entered no failed state', not failed,
                            f'{", ".join(failed)} '
                            f'({", ".join(faults) or "no fault reported while in it"})'
                            if failed else 'none'))
        checks.append(Check(EXECUTION, f'bot {bot_id} reached recovery',
                            observations.reached_recovery(bot_id),
                            'recovered' if observations.reached_recovery(bot_id)
                            else f'last state {observations.transitions[bot_id][-1:]}'))
        final_goal = goals_by_bot.get(bot_id, [])[-1:]
        here = (observations.recovery_location.get(bot_id)
                or observations.last_location.get(bot_id))
        if final_goal and here:
            distance = mission.distance_m(here, final_goal[0])
            checks.append(Check(EXECUTION, f'bot {bot_id} finished near its last goal',
                                distance <= position_tolerance_m,
                                f'{distance:.1f} m away, tolerance {position_tolerance_m} m'))
    return checks


def offload_checks(observations, expected_bots, offloaded_logs=None):
    """offloaded_logs maps a bot to the log files the hub holds for it, where the run
    can see the hub's offload directory; the DATA_OFFLOAD state itself is too short
    to poll for reliably."""
    checks = offload_queue_checks(observations)
    for bot_id in expected_bots:
        if offloaded_logs is not None:
            logs = offloaded_logs.get(bot_id, [])
            checks.append(Check(OFFLOAD, f'bot {bot_id} offloaded its data', bool(logs),
                                f'{len(logs)} log files on the hub' if logs
                                else 'no log files reached the hub'))
        checks.append(Check(OFFLOAD, f'bot {bot_id} finished post-deployment idle',
                            observations.saw(bot_id, POST_IDLE)
                            and not observations.saw(bot_id, POST_FAILED),
                            'POST_DEPLOYMENT__FAILED' if observations.saw(bot_id, POST_FAILED)
                            else ('idle' if observations.saw(bot_id, POST_IDLE) else 'never idle')))
        warned = OFFLOAD_FAILED_WARNING in observations.last_warnings.get(bot_id, [])
        checks.append(Check(OFFLOAD, f'bot {bot_id} reports no failed offload', not warned,
                            OFFLOAD_FAILED_WARNING if warned else 'no offload warning'))
    return checks


def offload_queue_checks(observations):
    # a gap only fails a run when a poll happens to land in it, so polling can miss one
    # but never invent one
    checks = []
    for hub_id in sorted(observations.hub_offloaded_bots, key=str):
        gaps = observations.hub_offload_gaps[hub_id]
        checks.append(Check(OFFLOAD, f'hub {hub_id} kept its offload queue between bots',
                            not gaps,
                            f'the queue went missing with bots still waiting and came back '
                            f'{gaps} time(s)'
                            if gaps else 'never missing while bots waited'))
    return checks


def hub_ids(status):
    return sorted(hub['hub_id'] for hub in api.hub_statuses(status) if 'hub_id' in hub)


def hub2hub_layout_checks(statuses, expected_bots):
    """Whether every hub hears every other one, and the bots, as a fleet's hubs and its
    CloudHub do. statuses maps each hub to the status its own REST API last reported."""
    checks = []
    for hub_id, status in sorted(statuses.items()):
        missing = sorted(set(statuses) - set(hub_ids(status)))
        checks.append(Check(HUB2HUB, f'hub {hub_id} hears every other hub', not missing,
                            f'missing hubs {missing}' if missing
                            else f'hears hubs {hub_ids(status)}'))
        missing = sorted(set(expected_bots) - set(api.bot_ids(status)))
        checks.append(Check(HUB2HUB, f'hub {hub_id} hears every bot', not missing,
                            f'missing bots {missing}' if missing
                            else f'hears bots {api.bot_ids(status)}'))
    return checks


def relayed_command_for_hub_check(via_id, target_id, response, error_code, error):
    """A portal runs a CommandForHub on its own hub whatever hub it names, so one for a hub
    the REST API only hears relayed must be refused rather than sent."""
    refused = response is None and error_code == 'API_ERROR__INVALID_TARGET'
    if refused:
        detail = 'refused with API_ERROR__INVALID_TARGET'
    elif response is None:
        detail = f'failed otherwise: {error}'
    else:
        detail = f'sent, so it would run on hub {via_id}'
    return Check(HUB2HUB, f'hub {via_id} refuses a command for hub {target_id} as JSON',
                 refused, detail)


def active_mission_mismatch(plan, goals, mission_name):
    """How a hub's stored mission differs from the one sent, or None when it matches."""
    if plan is None:
        return 'holds no mission'
    held = [(goal['location']['lat'], goal['location']['lon']) for goal in plan.get('goal', [])]
    if len(held) != len(goals):
        return f'holds {len(held)} waypoints, {len(goals)} were sent'
    misplaced = [number for number, (a, b) in enumerate(zip(held, goals), 1)
                 if mission.distance_m(a, b) > WAYPOINT_MATCH_TOLERANCE_M]
    if misplaced:
        return f'waypoints {misplaced} are not where they were sent'
    if plan.get('mission_name', '') != mission_name:
        return f'named {plan.get("mission_name", "")!r}, sent as {mission_name!r}'
    return None


def active_mission_checks(statuses, goals_by_bot, mission_name, when):
    """Whether each hub holds the mission sent to each bot, which every JCC on it draws as
    that bot's ghost. statuses maps each hub to the status its own REST API last reported."""
    checks = []
    for hub_id, status in sorted(statuses.items()):
        plans = api.active_mission_plans(status)
        for bot_id, goals in sorted(goals_by_bot.items()):
            mismatch = active_mission_mismatch(plans.get(bot_id), goals, mission_name)
            checks.append(Check(HUB2HUB, f"hub {hub_id} holds bot {bot_id}'s mission {when}",
                                mismatch is None,
                                mismatch or f'{len(goals)} waypoints, named {mission_name!r}'))
    return checks


def mission_name_checks(observations_by_hub, expected_bots, mission_name):
    """Whether each hub named each bot's status after the mission it was sent."""
    checks = []
    for hub_id, observations in sorted(observations_by_hub.items()):
        for bot_id in expected_bots:
            names = sorted(observations.mission_names[bot_id])
            checks.append(Check(HUB2HUB, f"hub {hub_id} names bot {bot_id}'s mission",
                                mission_name in names,
                                f'named {names}' if names else 'never named it'))
    return checks


def relay_only_offload_checks(observations, hub_id):
    offloaded = sorted(observations.hub_offloaded_bots.get(hub_id, ()))
    return [Check(HUB2HUB, f'hub {hub_id} offloads no bot it only hears relayed',
                  not offloaded, f'offloaded bots {offloaded}' if offloaded else 'none')]


def content_checks(packets_by_bot, expected_bots, expected_dives, commanded_depth,
                   depth_tolerance_m, commanded_drift_time, drift_tolerance_s,
                   goals_by_bot=None, position_tolerance_m=None):
    checks = []
    for bot_id in expected_bots:
        dives = [p for p in packets_by_bot.get(bot_id, []) if p.get('type') == 'DIVE']
        checks.append(Check(CONTENT, f'bot {bot_id} sent {expected_dives} dive task packets',
                            len(dives) >= expected_dives, f'{len(dives)} packets'))

        goals = (goals_by_bot or {}).get(bot_id)
        if goals and position_tolerance_m is not None:
            located = [p for p in dives if p.get('dive', {}).get('start_location')]
            astray = [p for p in located
                      if min(mission.distance_m(_latlon(p['dive']['start_location']), goal)
                             for goal in goals) > position_tolerance_m]
            checks.append(Check(CONTENT, f'bot {bot_id} dived at its goals', not astray,
                                f'{len(astray)} of {len(located)} started more than '
                                f'{position_tolerance_m} m from every goal' if astray
                                else f'all {len(located)} within {position_tolerance_m} m '
                                     f'of a goal'))

        shallow = [p for p in dives
                   if abs(p.get('dive', {}).get('depth_achieved', 0) - commanded_depth)
                   > depth_tolerance_m]
        checks.append(Check(CONTENT, f'bot {bot_id} dives reached the commanded depth',
                            not shallow,
                            f'{len(shallow)} of {len(dives)} outside {commanded_depth}'
                            f'±{depth_tolerance_m} m' if shallow else f'all within tolerance'))

        without_measurements = [p for p in dives if not p.get('dive', {}).get('measurement')]
        checks.append(Check(CONTENT, f'bot {bot_id} dives carry measurements',
                            not without_measurements,
                            f'{len(without_measurements)} of {len(dives)} empty'
                            if without_measurements else 'all populated'))

        non_monotonic = [p for p in dives if not _monotonic_depths(p)]
        checks.append(Check(CONTENT, f'bot {bot_id} measurement depths increase',
                            not non_monotonic,
                            f'{len(non_monotonic)} of {len(dives)} out of order'
                            if non_monotonic else 'monotonic'))

        drifts = [p for p in dives if p.get('drift')]
        checks.append(Check(CONTENT, f'bot {bot_id} dives are paired with a drift',
                            len(drifts) == len(dives),
                            f'{len(drifts)} of {len(dives)} carry a drift'))

        if commanded_drift_time:
            mistimed = [p for p in drifts
                        if abs(p['drift'].get('drift_duration', 0) - commanded_drift_time)
                        > drift_tolerance_s]
            checks.append(Check(CONTENT, f'bot {bot_id} drifts lasted as commanded',
                                not mistimed,
                                f'{len(mistimed)} of {len(drifts)} outside {commanded_drift_time}'
                                f'±{drift_tolerance_s} s' if mistimed else 'all within tolerance'))
    return checks


def _latlon(location):
    return (location['lat'], location['lon'])


def _monotonic_depths(packet):
    depths = [m.get('mean_depth') for m in packet.get('dive', {}).get('measurement', [])]
    depths = [d for d in depths if d is not None]
    return all(a <= b for a, b in zip(depths, depths[1:]))
