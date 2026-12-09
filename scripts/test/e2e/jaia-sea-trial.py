#!/usr/bin/env python3
"""Runs a fleet through a dive mission over the REST API and checks what came back.

Points --hub-url at any hub: the docker sim on localhost:9092, a VirtualHub, or a real
one. --peer-hub adds more hubs that hear it over hub-to-hub, such as another VirtualHub
and the fleet's CloudHub. Run with --help for the options.
"""

import argparse
import glob
import json
import os
import shlex
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from jaia_e2e import api, checks, junit, mission, wait

ACTIVATABLE = ('PRE_DEPLOYMENT__IDLE', 'PRE_DEPLOYMENT__FAILED',
               'PRE_DEPLOYMENT__WAIT_FOR_MISSION_PLAN', 'PRE_DEPLOYMENT__READY')
WAIT_FOR_PLAN = 'PRE_DEPLOYMENT__WAIT_FOR_MISSION_PLAN'
DIVE = 'DIVE'
# only the MissionTask.TaskType values this driver can build and check
TASK_TYPES = ('NONE', DIVE)
# a reset hub can catch up within seconds, so the check looks for its empty store this often
RESET_POLL_INTERVAL = 1.0
MARKER_PREFIX = 'jaia-sea-trial-marker-'

DAY_US = 86_400 * 1_000_000
# DCCL rounds a radio copy's time to the second
SAME_PACKET_US = 2_000_000


def packet_key(packet):
    return packet.get('bot_id'), packet.get('start_time')


def distinct_packets(packets):
    """One copy of each task packet. A copy sent over the radio carries only its time of
    day (dccl.time), dated by whichever hub received it, while an offloaded copy keeps
    the bot's own (possibly warped) date, so copies are matched on time of day."""
    kept = []
    for packet in packets:
        if 'start_time' not in packet:
            kept.append(packet)
            continue
        tod = int(packet['start_time']) % DAY_US
        def same(other):
            if other.get('bot_id') != packet.get('bot_id') or 'start_time' not in other:
                return False
            apart = abs(int(other['start_time']) % DAY_US - tod)
            return min(apart, DAY_US - apart) <= SAME_PACKET_US
        if not any(same(other) for other in kept):
            kept.append(packet)
    return kept


class TrialFailure(Exception):
    pass


def log(message):
    print(f'[{time.strftime("%H:%M:%S")}] {message}', flush=True)


def wait_for(predicate, timeout, what, interval, progress=None, report_every=0):
    wait.wait_for(predicate, timeout, what, interval, progress, log=log,
                  report_every=report_every, failure=TrialFailure)


class SeaTrial:
    def __init__(self, hub, args, peers=None):
        self.hub = hub
        self.args = args
        # every hub this trial talks to, by id, the --hub-url one first
        self.hubs = {args.hub_id: hub, **(peers or {})}
        self.observations = checks.Observations()
        self.hub_observations = {hub_id: checks.Observations() for hub_id in self.hubs}
        self.hub_observations[args.hub_id] = self.observations
        self.last_statuses = {}
        self.goals_by_bot = {}
        self.started_at = None
        self.preexisting_packets = set()
        self.last_status = None
        # where each bot's commands, and the fleet-wide ones, go once the hubs hear each other
        self.bot_hubs = {}
        self.fleet_hub = args.hub_id
        self.routing_errors = {}
        self.hub2hub_results = []
        # (where, file name) of each file placed in a hub's offload directory for the CloudHub
        self.markers = []
        self.cloudhub_results = []

    @property
    def joined(self):
        return bool(self.bot_hubs) or self.fleet_hub != self.args.hub_id

    def poll(self):
        # every sample is recorded, so progress reporting reads this rather than
        # asking the hub again and discarding what it sees
        self.last_status = self.hub.status()
        self.observations.ingest(self.last_status)
        self.last_statuses[self.args.hub_id] = self.last_status
        return self.last_status

    def poll_hub(self, hub_id):
        if hub_id == self.args.hub_id:
            return self.poll()
        status = self.hubs[hub_id].status()
        self.hub_observations[hub_id].ingest(status)
        self.last_statuses[hub_id] = status
        return status

    def poll_others(self):
        for hub_id in self.hubs:
            if hub_id != self.args.hub_id:
                self.poll_hub(hub_id)

    def _routed(self, hub_id, what, send):
        try:
            return send(self.hubs[hub_id])
        except api.ApiError as e:
            if hub_id != self.args.hub_id:
                self.routing_errors.setdefault(what, f'hub {hub_id}: {e}')
            raise

    def command(self, bot_id, command):
        hub_id = self.bot_hubs.get(bot_id, self.args.hub_id)
        return self._routed(hub_id, f'bot {bot_id}',
                            lambda hub: hub.command(bot_id, command))

    def command_all(self, command):
        return self._routed(self.fleet_hub, 'the fleet',
                            lambda hub: hub.command_all(command))

    def join_hubs(self, bots):
        """Waits for every hub to hear every other one and the bots, then shares the
        commands out among them. If they never do, every command stays on --hub-url so
        the other tiers still run."""
        if len(self.hubs) < 2:
            return
        hub_ids = sorted(self.hubs)

        def heard():
            for hub_id in hub_ids:
                self.poll_hub(hub_id)
            return all(set(hub_ids) <= set(checks.hub_ids(self.last_statuses[hub_id]))
                       and set(bots) <= set(api.bot_ids(self.last_statuses[hub_id]))
                       for hub_id in hub_ids)

        try:
            wait_for(heard, self.args.hub2hub_timeout,
                     f'hubs {hub_ids} to hear each other and the bots', self.args.poll_interval,
                     progress=lambda: '; '.join(
                         f'hub {h} hears hubs {checks.hub_ids(self.last_statuses.get(h))} and '
                         f'bots {api.bot_ids(self.last_statuses.get(h))}' for h in hub_ids))
            # a relay-only hub, such as the CloudHub, hears the bots only through the
            # others, so it sends the commands meant for all of them
            direct = [h for h in self.hubs if h not in self.args.relay_only_hub]
            self.bot_hubs = {bot_id: direct[index % len(direct)]
                             for index, bot_id in enumerate(bots)}
            self.fleet_hub = next((h for h in self.hubs if h in self.args.relay_only_hub),
                                  self.args.hub_id)
            log(f'commands for {self.bot_hubs} (bot: hub) and for the fleet through '
                f'hub {self.fleet_hub}')
        except TrialFailure as e:
            log(f'{e}; commanding everything through hub {self.args.hub_id}')
        self.hub2hub_results += checks.hub2hub_layout_checks(self.last_statuses, bots)
        if self.joined:
            self.probe_relayed_command_for_hub()

    def probe_relayed_command_for_hub(self):
        # a scan for bot 0 does nothing, so a hub that wrongly runs it comes to no harm
        probe = {'type': 'SCAN_FOR_BOTS', 'scan_for_bot_id': 0}
        for via_id, via in self.hubs.items():
            for target_id in self.hubs:
                if target_id == via_id:
                    continue
                response = via.try_command_for_hub(target_id, probe)
                self.hub2hub_results.append(checks.relayed_command_for_hub_check(
                    via_id, target_id, response, via.last_error_code, via.last_error))

    def bots_with_sent_missions(self, hub_id):
        plans = api.active_mission_plans(self.last_statuses.get(hub_id))
        return {bot_id for bot_id, goals in self.goals_by_bot.items()
                if checks.active_mission_mismatch(plans.get(bot_id), goals,
                                                  self.args.mission_name) is None}

    def holds_sent_missions(self, hub_id):
        return self.bots_with_sent_missions(hub_id) == set(self.goals_by_bot)

    def names_sent_missions(self, hub_id):
        status = self.last_statuses.get(hub_id)
        return all((api.bot_status(status, bot_id) or {}).get('mission_name')
                   == self.args.mission_name for bot_id in self.goals_by_bot)

    def describe_missions(self, hub_ids):
        def describe(hub_id, bot_id, goals):
            plan = api.active_mission_plans(self.last_statuses.get(hub_id)).get(bot_id)
            mismatch = checks.active_mission_mismatch(plan, goals, self.args.mission_name)
            return f'hub {hub_id} bot {bot_id}: {mismatch or "held"}'

        return '; '.join(describe(h, b, goals)
                         for h in hub_ids for b, goals in sorted(self.goals_by_bot.items()))

    def check_active_missions(self, when, while_underway=False):
        """Every hub holds the mission sent to every bot, which each JCC on it draws as the
        bot's ghost. While the bots are underway, each hub also names their missions."""
        if not self.joined:
            return
        hub_ids = sorted(self.hubs)

        def held():
            for hub_id in hub_ids:
                self.poll_hub(hub_id)
            return all(self.holds_sent_missions(h)
                       and (not while_underway or self.names_sent_missions(h))
                       for h in hub_ids)

        try:
            wait_for(held, self.args.hub2hub_timeout,
                     f"every hub to hold every bot's mission {when}", self.args.poll_interval,
                     progress=lambda: self.describe_missions(hub_ids))
        except TrialFailure:
            pass
        self.hub2hub_results += checks.active_mission_checks(
            {h: self.last_statuses.get(h) for h in hub_ids}, self.goals_by_bot,
            self.args.mission_name, when)

    def check_catch_up(self):
        """A hub that has lost its missions, as a restarted one has, gets them back from the
        others."""
        for hub_id, command in self.args.reset_hub_missions:
            name = f'hub {hub_id} forgets its missions when told'
            if not self.joined or hub_id not in self.hubs:
                self.hub2hub_results.append(checks.Check(
                    checks.HUB2HUB, name, False, f'hub {hub_id} is not one this trial joined'))
                continue
            log(f'making hub {hub_id} forget its missions: {command}')
            try:
                result = subprocess.run(command, shell=True, capture_output=True, text=True,
                                        timeout=self.args.api_timeout)
                forgot = result.returncode == 0
                detail = f'exit {result.returncode}: {(result.stderr or result.stdout)[-300:]}'
            except subprocess.TimeoutExpired:
                forgot, detail = False, f'still running after {self.args.api_timeout} s'

            def poll_reset_hub():
                # the bots are still underway, so the trace keeps going while this waits
                self.poll()
                return self.poll_hub(hub_id)

            # a bot's mission can come back before another's goes, so no one poll may show all gone
            bots_seen_without_missions = set()

            def lost():
                if poll_reset_hub() is None:
                    return False
                bots_seen_without_missions.update(
                    set(self.goals_by_bot) - self.bots_with_sent_missions(hub_id))
                return bots_seen_without_missions == set(self.goals_by_bot)

            # the REST API keeps serving the missions until the restarted hub manager publishes
            if forgot:
                try:
                    wait_for(lost, self.args.catch_up_timeout,
                             f"hub {hub_id} to lose every bot's mission", RESET_POLL_INTERVAL,
                             report_every=self.args.poll_interval,
                             progress=lambda: self.describe_missions([hub_id]))
                    detail = 'held none of the sent missions'
                except TrialFailure as e:
                    forgot, detail = False, str(e)
            self.hub2hub_results.append(checks.Check(checks.HUB2HUB, name, forgot, detail))
            if not forgot:
                continue

            def caught_up():
                poll_reset_hub()
                return self.holds_sent_missions(hub_id)

            try:
                wait_for(caught_up, self.args.catch_up_timeout,
                         f"hub {hub_id} to catch up every bot's mission", self.args.poll_interval,
                         progress=lambda: self.describe_missions([hub_id]))
            except TrialFailure:
                pass
            self.hub2hub_results += checks.active_mission_checks(
                {hub_id: self.last_statuses.get(hub_id)}, self.goals_by_bot,
                self.args.mission_name, 'after losing its missions')

    def check_control(self):
        """An operator's command on one hub shows every client of the others that it is no
        longer in control, until one of them takes control back."""
        if not self.joined:
            return
        expected = f'hub{self.fleet_hub}'
        others = [h for h in self.hubs if h != self.fleet_hub]
        controller = lambda h: (self.last_statuses.get(h) or {}).get('controlling_client_id')

        def moved():
            for hub_id in others:
                self.poll_hub(hub_id)
            return all(controller(h) == expected for h in others)

        # the last operator command was the fleet-wide one, at the offload
        try:
            wait_for(moved, self.args.control_timeout,
                     f'hubs {others} to hand control to {expected}', self.args.poll_interval,
                     progress=lambda: ', '.join(f'hub {h}: {controller(h)!r}' for h in others))
        except TrialFailure:
            pass

        for hub_id in others:
            hub = self.hubs[hub_id]
            took = controller(hub_id) == expected
            self.hub2hub_results.append(checks.Check(
                checks.HUB2HUB, f'a command through hub {self.fleet_hub} takes control on '
                                f'hub {hub_id}',
                took, f'controlled by {controller(hub_id)!r}, expected {expected!r}'))
            if not took:
                continue

            bot_id = sorted(self.bot_hubs)[0]
            response = hub.try_engineering_command(bot_id, {})
            refused = response is None and hub.last_error_code == 'API_ERROR__NOT_IN_CONTROL'
            self.hub2hub_results.append(checks.Check(
                checks.HUB2HUB, f'hub {hub_id} refuses engineering commands while {expected} '
                                'is in control', refused,
                'refused with API_ERROR__NOT_IN_CONTROL' if refused
                else f'answered {response if response is not None else hub.last_error}'))

            try:
                hub.take_control()
                regained = ((self.poll_hub(hub_id) or {}).get('controlling_client_id')
                            == hub.client_id)
                detail = f'controlled by {controller(hub_id)!r}'
            except api.ApiError as e:
                regained, detail = False, str(e)
            self.hub2hub_results.append(checks.Check(
                checks.HUB2HUB, f'hub {hub_id} gives control back to a client that takes it',
                regained, detail))

    def wait_for_fleet(self):
        log(f'waiting for the REST API at {self.hub.base}')
        wait_for(lambda: self.poll() is not None, self.args.api_timeout,
                 'the hub to answer', self.args.poll_interval,
                 progress=lambda: self.hub.last_error)
        wait_for(lambda: len(api.bot_ids(self.poll())) >= self.args.bots,
                 self.args.api_timeout, f'{self.args.bots} bots to report',
                 self.args.poll_interval,
                 progress=lambda: f'reporting {api.bot_ids(self.last_status)}')
        bots = api.bot_ids(self.last_status)[:self.args.bots]
        log(f'fleet up: bots {bots}')
        return bots

    def wait_for_portal(self, hub_id):
        # The REST API refuses a hub command until the hub's portal has sent its metadata,
        # which can come well after its first status
        hub = self.hubs[hub_id]

        def identified():
            try:
                metadata = hub.metadata()
            except api.ApiError:
                return False
            return any(h.get('hub_id') == hub_id for h in metadata.get('hubs', []))

        wait_for(identified, self.args.api_timeout, f'hub {hub_id} to report its metadata',
                 self.args.poll_interval, progress=lambda: hub.last_error or 'none yet')

    def set_hub_location(self):
        # the simulator will not place the fleet until the hub has a position; each hub is
        # told through its own REST API, as a hub command only reaches the hub it is sent to
        located = [self.args.hub_id]
        if self.joined:
            located += [h for h in self.hubs
                        if h != self.args.hub_id and h not in self.args.relay_only_hub]
        for hub_id in located:
            self.wait_for_portal(hub_id)
            log(f'setting hub {hub_id} location')
            self.hubs[hub_id].command_for_hub(hub_id, {
                'type': 'SET_HUB_LOCATION',
                'hub_location': {'lat': self.args.lat, 'lon': self.args.lon}})

    def activate(self, bot_id):
        def describe(bot_id):
            bot = api.bot_status(self.last_status, bot_id) or {}
            errors, warnings = api.bot_faults(bot)
            faults = ', '.join(errors or warnings)
            return bot.get('mission_state', '?') + (f' [{faults}]' if faults else '')

        # The self test passes exactly when health is not HEALTH__FAILED, so waiting for
        # that before activating is what keeps a bot out of PRE_DEPLOYMENT__FAILED: its
        # apps are still coming up for a while after it first reports status.
        def ready_to_activate():
            bot = api.bot_status(self.poll(), bot_id) or {}
            return (bot.get('mission_state', '') in ACTIVATABLE
                    and bot.get('health_state') != 'HEALTH__FAILED')

        wait_for(ready_to_activate, self.args.api_timeout,
                 f'bot {bot_id} to report healthy', self.args.poll_interval,
                 progress=lambda: describe(bot_id))

        start = api.bot_status(self.last_status, bot_id)
        if not start or 'location' not in start:
            raise TrialFailure(f'bot {bot_id} reports no location: {start}')
        if start.get('mission_state') == WAIT_FOR_PLAN:
            return start

        # PRE_DEPLOYMENT__FAILED reacts to ACTIVATE by running the self test again, and
        # the test is re-judged on each health report, so a bot whose error clears - a
        # GPS fix arriving, an app finishing its startup - needs another ACTIVATE to
        # pick that up. One that is really broken just fails the test again and this
        # times out, which is the answer we want from a trial.
        def passed_self_test():
            state = (api.bot_status(self.poll(), bot_id) or {}).get('mission_state', '')
            if state == WAIT_FOR_PLAN:
                return True
            if state in ACTIVATABLE and time.time() >= passed_self_test.next_attempt:
                self.command(bot_id, {'type': 'ACTIVATE'})
                passed_self_test.next_attempt = (time.time()
                                                 + self.args.activate_retry_interval)
            return False

        passed_self_test.next_attempt = 0.0
        wait_for(passed_self_test, self.args.api_timeout,
                 f'bot {bot_id} to pass its self test', self.args.poll_interval,
                 progress=lambda: describe(bot_id))
        return start

    def send_missions(self, bots):
        # packet times are in the simulator's warped clock, or only a time of day, so
        # what predates this run is told apart by what the hubs already held, not by time
        self.preexisting_packets = {packet_key(p) for p in self.hub_task_packets('all')}
        starts = {bot_id: self.activate(bot_id) for bot_id in bots}
        first = starts[bots[0]]['location']
        reference = (first['lat'], first['lon'])
        task = (mission.dive_task(self.args.dive_depth, self.args.depth_interval,
                                  self.args.hold_time, self.args.drift_time)
                if self.args.task == DIVE else None)

        for index, bot_id in enumerate(bots):
            origin = mission.offset_latlon(reference, -index * self.args.bot_separation,
                                           self.args.goal_spacing)
            goals = mission.lawnmower(origin, self.args.goals, self.args.goal_spacing)
            self.goals_by_bot[bot_id] = goals
            log(f'bot {bot_id}: {len(goals)} {self.args.task} goals from '
                f'{goals[0][0]:.6f},{goals[0][1]:.6f}')
            self.command(bot_id, mission.mission_plan(
                goals, task, self.args.mission_name,
                transit_speed=self.args.transit_speed,
                stationkeep_speed=self.args.stationkeep_speed))

        self.started_at = time.time()
        wait_for(lambda: all((api.bot_status(self.poll(), b) or {})
                             .get('mission_state', '').startswith('IN_MISSION__') for b in bots),
                 self.args.api_timeout, 'every bot to get underway',
                 self.args.poll_interval)
        log(f'bots {bots} underway')

    def mission_progress(self, bots):
        return '; '.join(
            f'bot {b} {(api.bot_status(self.last_status, b) or {}).get("mission_state", "?")}'
            + (f' [{self.observations.dive_cycles(b)} dives]' if self.args.task == DIVE else '')
            for b in bots)

    def run_mission(self, bots):
        def recovered():
            status = self.poll()
            return all((api.bot_status(status, b) or {}).get('mission_state', '')
                       .startswith(checks.RECOVERY) for b in bots)

        wait_for(recovered, self.args.mission_timeout,
                 'every bot to work its goals and reach recovery', self.args.poll_interval,
                 progress=lambda: self.mission_progress(bots))
        log('every bot is stopped at recovery')

    def offload(self, bots):
        # RECOVERED is what moves a bot into DATA_OFFLOAD, which is what the hub acts on
        self.command_all({'type': 'STOP'})
        self.command_all({'type': 'RECOVERED'})

        def settled():
            status = self.poll()
            if self.joined:
                self.poll_others()
            return all((api.bot_status(status, b) or {}).get('mission_state')
                       in (checks.POST_IDLE, checks.POST_FAILED) for b in bots)

        # faster than the mission's polling, as an offload moves from bot to bot in seconds
        try:
            wait_for(settled, self.args.offload_timeout, 'every bot to finish data offload',
                     self.args.offload_poll_interval,
                     report_every=self.args.poll_interval,
                     progress=lambda: '; '.join(
                         f'bot {b} {(api.bot_status(self.last_status, b) or {}).get("mission_state", "?")}'
                         for b in bots))
        except TrialFailure as e:
            # the offload tier reports this; a timeout here should not hide the content tier
            log(f'offload did not settle: {e}')

    def export(self):
        """The dives in formats that open on a chart, so a bad run can be looked at."""
        os.makedirs(self.args.output_dir, exist_ok=True)
        since = int(self.started_at * 1e6) if self.started_at else None
        for fmt, suffix in (('KMZ', 'kmz'), ('CSV', 'csv')):
            path = os.path.join(self.args.output_dir, f'task_packets.{suffix}')
            try:
                data = self.hub.export_task_packets(fmt, start_time=since)
            except api.ApiError as e:
                log(f'{fmt} export unavailable: {e}')
                continue
            if not data:
                log(f'{fmt} export was empty')
                continue
            with open(path, 'wb') as f:
                f.write(data)
            log(f'wrote {path} ({len(data)} bytes)')

    def hub_task_packets(self, target):
        # an offload lands on whichever hub finishes it first, so no one hub holds them all
        packets = []
        for hub in self.hubs.values():
            packets += hub.task_packets(target) or []
        return packets

    def collect(self, bots):
        packets = {}
        for bot_id in bots:
            fresh = [p for p in self.hub_task_packets(f'b{bot_id}')
                     if packet_key(p) not in self.preexisting_packets]
            packets[bot_id] = distinct_packets(fresh)
            log(f'bot {bot_id}: {len(packets[bot_id])} task packets')
        return packets

    def offload_listing(self, host):
        """(mtime, name) per file in a hub's offload directory, which is on the hub that
        ran the offload rather than wherever this trial is being driven from."""
        pattern = 'bot*_fleet*_*'
        if not host:
            return [(os.path.getmtime(path), os.path.basename(path))
                    for path in glob.glob(os.path.join(self.args.offload_dir, pattern))]
        find = (f'find {shlex.quote(self.args.offload_dir)} -maxdepth 1 '
                f'-name {shlex.quote(pattern)} -printf "%T@ %f\\n"')
        done = subprocess.run(['ssh', '-o', 'StrictHostKeyChecking=no', host, find],
                              capture_output=True, text=True)
        if done.returncode != 0:
            raise OSError(f'listing {host}:{self.args.offload_dir} '
                          f'failed: {done.stderr.strip()[:200]}')
        listing = []
        for line in done.stdout.splitlines():
            stamp, _, name = line.partition(' ')
            listing.append((float(stamp), name))
        return listing

    def place_markers(self):
        """A file in each hub's offload directory before the mission. The hubs have no reason
        to send it on but the catch-up the CloudHub's offload command asks of each of them."""
        if not self.args.cloudhub_offload_dir:
            return
        run_id = time.strftime('%Y%m%dT%H%M%S')
        for index, host in enumerate(self.args.offload_host or [''], 1):
            name = f'{MARKER_PREFIX}{run_id}-{index}.txt'
            where = (f'{host}:' if host else '') + self.args.offload_dir
            path = os.path.join(self.args.offload_dir, name)
            text = f'placed by the sea trial in {where}\n'
            try:
                if host:
                    write = f'printf %s {shlex.quote(text)} > {shlex.quote(path)}'
                    done = subprocess.run(['ssh', '-o', 'StrictHostKeyChecking=no', host, write],
                                          capture_output=True, text=True)
                    if done.returncode != 0:
                        raise OSError(done.stderr.strip()[:200])
                else:
                    with open(path, 'w') as f:
                        f.write(text)
            except OSError as e:
                self.cloudhub_results.append(checks.Check(
                    checks.OFFLOAD, f'the file placed in {where} reached the CloudHub', False,
                    f'could not place it: {e}'))
                continue
            log(f'placed {name} in {where}')
            self.markers.append((where, name))

    def cloudhub_listing(self):
        try:
            return set(os.listdir(self.args.cloudhub_offload_dir))
        except OSError as e:
            log(f'could not read {self.args.cloudhub_offload_dir}: {e}')
            return set()

    def catch_up_progress(self):
        parts = []
        for hub in api.hub_statuses(self.last_status):
            catch_up = hub.get('cloudhub_catch_up')
            if catch_up:
                parts.append(f'hub {hub.get("hub_id")} {catch_up.get("state")}, '
                             f'{catch_up.get("megabytes_left", "?")} MB left'
                             + (f' ({catch_up["failure_reason"]})'
                                if 'failure_reason' in catch_up else ''))
        return '; '.join(parts) or 'no catch-up reported'

    def check_cloudhub_copy(self, bots):
        """Every log the hubs offloaded, and every file placed before the mission, reaches the
        CloudHub: the hub each offload was handed to sends the logs it pulled, and every hub
        then sends whatever else the CloudHub lacks."""
        if not self.args.cloudhub_offload_dir:
            return
        offloaded = self.offloaded_logs(bots) or {}
        expected = {bot_id: sorted(name for name in offloaded.get(bot_id, [])
                                   if name.endswith('.goby'))
                    for bot_id in bots}
        wanted = {name for names in expected.values() for name in names}
        wanted |= {name for _, name in self.markers}

        def arrived():
            self.poll()
            return wanted <= self.cloudhub_listing()

        if wanted:
            try:
                wait_for(arrived, self.args.cloudhub_upload_timeout,
                         f'{len(wanted)} files to reach {self.args.cloudhub_offload_dir}',
                         self.args.poll_interval, progress=self.catch_up_progress,
                         report_every=max(self.args.poll_interval, 30))
            except TrialFailure as e:
                log(str(e))
        listing = self.cloudhub_listing()

        for bot_id in bots:
            names = expected[bot_id]
            missing = [name for name in names if name not in listing]
            if not names:
                detail = 'no offloaded log on a hub to look for'
            elif missing:
                detail = f'{len(missing)} of {len(names)} missing: {", ".join(missing[:3])}'
            else:
                detail = f'all {len(names)} there'
            self.cloudhub_results.append(checks.Check(
                checks.OFFLOAD, f"bot {bot_id}'s offloaded logs reached the CloudHub",
                bool(names) and not missing, detail))
        for where, name in self.markers:
            arrived_ = name in listing
            self.cloudhub_results.append(checks.Check(
                checks.OFFLOAD, f'the file placed in {where} reached the CloudHub', arrived_,
                'there' if arrived_ else f'{name} is not in {self.args.cloudhub_offload_dir}'))

    def offloaded_logs(self, bots):
        """The log files the hubs ended up holding, which is what an offload leaves
        behind; the DATA_OFFLOAD state can pass between two polls. Where several hubs
        hear a bot, the logs land on the one that pulled them: the commanding hub, or the
        one the CloudHub handed the offload to."""
        if not self.args.offload_dir:
            log('no --offload-dir given, so the offload tier judges by state alone')
            return None
        listings = {}
        for host in self.args.offload_host or ['']:
            where = (f'{host}:' if host else '') + self.args.offload_dir
            try:
                listings[where] = self.offload_listing(host)
            except OSError as e:
                log(f'could not read {where}: {e}')
        if not listings:
            # not being able to look is not the same as looking and finding nothing,
            # but neither one establishes that the data arrived
            return {}
        found = {}
        for bot_id in bots:
            found[bot_id] = []
            for where, listing in listings.items():
                mine = [(stamp, name) for stamp, name in listing
                        if name.startswith(f'bot{bot_id}_fleet')
                        and name.endswith(('.goby', '.h5'))]
                fresh = sorted(name for stamp, name in mine
                               if stamp >= (self.started_at or 0))
                found[bot_id] += fresh
                stale = len(mine) - len(fresh)
                log(f'bot {bot_id}: {len(fresh)} offloaded log files in {where}'
                    + (f' ({stale} from before this run)' if stale else ''))
        return found

    def evaluate(self, bots, packets):
        status = self.poll() or {}
        try:
            metadata = self.hub.metadata()
        except api.ApiError as e:
            log(f'metadata unavailable: {e}')
            metadata = {}
        results = []
        results += checks.liveness_checks(status, metadata, bots, self.args.expect_version)
        results += self.hub2hub_results
        if self.joined:
            routes = {f'bot {b}': h for b, h in sorted(self.bot_hubs.items())}
            routes['the fleet'] = self.fleet_hub
            for what, hub_id in routes.items():
                if hub_id == self.args.hub_id:
                    continue
                error = self.routing_errors.get(what)
                results.append(checks.Check(
                    checks.HUB2HUB, f'commands for {what} went through hub {hub_id}',
                    not error, error or 'every command sent'))
            results += checks.mission_name_checks(self.hub_observations, bots,
                                                  self.args.mission_name)
            for hub_id in self.args.relay_only_hub:
                if hub_id in self.hub_observations:
                    results += checks.relay_only_offload_checks(self.hub_observations[hub_id],
                                                                hub_id)
        results += checks.execution_checks(self.observations, bots, self.args.goals,
                                           self.goals_by_bot, self.args.position_tolerance)
        results += checks.offload_checks(self.observations, bots,
                                         self.offloaded_logs(bots))
        results += self.cloudhub_results
        # a hub's own status is the only one carrying its offload queue
        for hub_id, observations in self.hub_observations.items():
            if hub_id != self.args.hub_id:
                results += checks.offload_queue_checks(observations)
        if self.args.task == DIVE:
            results += checks.content_checks(packets, bots, self.args.goals,
                                             self.args.dive_depth, self.args.depth_tolerance,
                                             self.args.drift_time, self.args.drift_tolerance)
        return results


def parse_peer_hub(value):
    hub_id, _, url = value.partition('=')
    if not hub_id.isdigit() or not url:
        raise argparse.ArgumentTypeError(f'expected ID=URL, got {value!r}')
    return int(hub_id), url


def parse_hub_command(value):
    hub_id, _, command = value.partition('=')
    if not hub_id.isdigit() or not command:
        raise argparse.ArgumentTypeError(f'expected ID=COMMAND, got {value!r}')
    return int(hub_id), command


def parse_args(argv):
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--hub-url', default='http://localhost:9092',
                        help='base URL of the hub REST API (default: %(default)s)')
    parser.add_argument('--hub-id', type=int, default=1)
    parser.add_argument('--peer-hub', action='append', default=[], metavar='ID=URL',
                        type=parse_peer_hub,
                        help='REST API of another hub that hears --hub-url over hub-to-hub, '
                             'such as a second VirtualHub or the CloudHub; repeat for more. '
                             'Adds the hub2hub tier, and shares the bots\' commands out '
                             'among the hubs')
    parser.add_argument('--relay-only-hub', action='append', type=int, default=[],
                        metavar='ID',
                        help='a --peer-hub that hears the bots only through the others, such '
                             'as the CloudHub: it sends the fleet-wide commands and must '
                             'offload nothing')
    parser.add_argument('--hub2hub-timeout', type=float, default=300.0, metavar='S',
                        help='how long the two hubs have to start hearing each other')
    parser.add_argument('--control-timeout', type=float, default=60.0, metavar='S',
                        help='how long a command on one hub has to move control on the other')
    parser.add_argument('--reset-hub-missions', action='append', type=parse_hub_command,
                        default=[], metavar='ID=COMMAND',
                        help='a shell command that makes hub ID lose its stored missions, '
                             'for example by restarting its hub manager; run once the bots '
                             'are underway, after which the hub must catch up every bot\'s '
                             'mission from the others')
    parser.add_argument('--catch-up-timeout', type=float, default=300.0, metavar='S',
                        help='how long a reset hub has to lose its missions, and then to get '
                             'them back; not divided by --warp, as catch-up runs on wall-clock '
                             'resubscriptions (default: %(default)s)')
    parser.add_argument('--bots', type=int, default=2, help='number of bots to command')
    parser.add_argument('--goals', type=int, default=10,
                        help=f'goals per bot, at most {mission.MAX_GOALS}; over 10 the hub '
                             f'sends the plan in fragments (default: %(default)s)')
    parser.add_argument('--warp', type=float, default=1.0,
                        help='simulator warp, which every timeout below is divided by')
    # the hub's position, which is where the simulator places the fleet and so where
    # the goals are laid out from; out in the bay rather than over the land to its east
    parser.add_argument('--lat', type=float, default=41.6618)
    parser.add_argument('--lon', type=float, default=-71.2821)
    parser.add_argument('--goal-spacing', type=float, default=100.0, metavar='M')
    parser.add_argument('--bot-separation', type=float, default=500.0, metavar='M')
    parser.add_argument('--task', choices=TASK_TYPES, default=DIVE,
                        help='the task at every goal, as MissionTask.TaskType names it; NONE '
                             'leaves out the content tier, which judges the dives '
                             '(default: %(default)s)')
    parser.add_argument('--dive-depth', type=float, default=8.0, metavar='M')
    parser.add_argument('--depth-interval', type=float, default=1.0, metavar='M')
    parser.add_argument('--hold-time', type=float, default=5.0, metavar='S')
    parser.add_argument('--drift-time', type=float, default=45.0, metavar='S')
    parser.add_argument('--mission-name', default='sea-trial')
    # Speeds are uint32 with min 1, max 3 in mission.proto. Left unset the bot keeps
    # its configured speeds, which is what the VirtualBox suite has always done.
    parser.add_argument('--transit-speed', type=int, choices=[1, 2, 3], metavar='M_PER_S')
    parser.add_argument('--stationkeep-speed', type=int, choices=[1, 2, 3], metavar='M_PER_S')
    parser.add_argument('--expect-version', help='fail unless the hub reports this jaiabot version')
    parser.add_argument('--position-tolerance', type=float, default=25.0, metavar='M')
    parser.add_argument('--depth-tolerance', type=float, default=1.0, metavar='M')
    parser.add_argument('--drift-tolerance', type=float, default=10.0, metavar='S')
    parser.add_argument('--poll-interval', type=float, default=5.0, metavar='S',
                        help='seconds between status polls (default: %(default)s)')
    parser.add_argument('--offload-poll-interval', type=float, default=1.0, metavar='S',
                        help='seconds between status polls while bots offload '
                             '(default: %(default)s)')
    parser.add_argument('--activate-retry-interval', type=float, default=30.0, metavar='S',
                        help='how often to re-send ACTIVATE to a bot that failed its '
                             'self test (default: %(default)s)')
    parser.add_argument('--api-timeout', type=float, default=300.0, metavar='S')
    parser.add_argument('--mission-timeout', type=float, default=3600.0, metavar='S')
    parser.add_argument('--offload-timeout', type=float, default=1200.0, metavar='S')
    parser.add_argument('--offload-host', action='append', default=[],
                        help='ssh to this host to read --offload-dir, for when the hub '
                             'that ran the offload is not this machine; repeat for each '
                             'hub that hears the bots directly, as any of them may hold '
                             'a bot\'s logs')
    parser.add_argument('--offload-dir', default='',
                        help="the hub's bot_offload directory, when the trial runs "
                             "somewhere that can see it (usually the hub itself); "
                             "without it the offload tier cannot check that logs arrived")
    parser.add_argument('--cloudhub-offload-dir', default='',
                        help="the CloudHub's bot_offload directory, where this trial runs on "
                             "the CloudHub; with --offload-dir, checks that the hubs' "
                             "offloaded logs, and a file placed in each --offload-host's "
                             "offload directory before the mission, reach it")
    parser.add_argument('--cloudhub-upload-timeout', type=float, default=1800.0, metavar='S',
                        help='how long the hubs have to upload to the CloudHub after the '
                             'offload; not divided by --warp, as the upload is limited by '
                             'bandwidth (default: %(default)s)')
    parser.add_argument('--output-dir', default='.', help='where junit.xml and summary.json go')
    args = parser.parse_args(argv)

    if args.cloudhub_offload_dir and not args.offload_dir:
        parser.error('--cloudhub-offload-dir needs --offload-dir')

    if args.goals > mission.MAX_GOALS:
        parser.error(f'--goals may be at most {mission.MAX_GOALS}')
    # a mission at warp 10 finishes in a tenth of the wall clock, and so should its patience
    for name in ('mission_timeout', 'offload_timeout'):
        setattr(args, name, getattr(args, name) / max(args.warp, 1.0))
    return args


def main(argv):
    args = parse_args(argv)
    hub = api.HubApi(args.hub_url, client_id=f'sea-trial-hub{args.hub_id}')
    peers = {hub_id: api.HubApi(url, client_id=f'sea-trial-hub{hub_id}')
             for hub_id, url in args.peer_hub}
    trial = SeaTrial(hub, args, peers)
    started = time.time()
    failure = None
    results = []
    bots = []

    try:
        bots = trial.wait_for_fleet()
        trial.join_hubs(bots)
        trial.set_hub_location()
        trial.place_markers()
        trial.send_missions(bots)
        trial.check_active_missions('once sent', while_underway=True)
        trial.check_catch_up()
        trial.run_mission(bots)
        trial.offload(bots)
        trial.check_control()
        trial.check_active_missions('after the offload')
        trial.check_cloudhub_copy(bots)
        results = trial.evaluate(bots, trial.collect(bots))
        trial.export()
    except (TrialFailure, api.ApiError) as e:
        failure = str(e)
        log(f'TRIAL FAILED: {failure}')
        if bots:
            results = trial.evaluate(bots, trial.collect(bots))
            trial.export()
        results.append(checks.Check(checks.TRIAL, 'the trial ran to completion', False, failure))

    os.makedirs(args.output_dir, exist_ok=True)
    junit.write(os.path.join(args.output_dir, 'junit.xml'), results)
    summary = junit.summary(results)
    summary['elapsed_seconds'] = round(time.time() - started, 1)
    summary['bots'] = bots
    summary['failure'] = failure
    with open(os.path.join(args.output_dir, 'summary.json'), 'w') as f:
        json.dump(summary, f, indent=2)

    for check in results:
        if not check.passed:
            log(f'FAIL [{check.tier}] {check.name}: {check.detail}')
    log(f'{summary["passed"]}/{summary["total"]} checks passed'
        + (f'; first failing tier: {summary["first_failing_tier"]}'
           if summary['first_failing_tier'] else ''))
    return 1 if summary['failed'] else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
