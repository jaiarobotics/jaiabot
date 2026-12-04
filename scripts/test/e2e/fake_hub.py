"""A hub's REST API, faked well enough to drive the sea trial without a fleet.

Bots advance one mission state per status poll, so a whole trial runs in milliseconds.
"""

import copy
import json
import http.server
import os
import shutil
import threading

from jaia_e2e import checks

# a healthy bot self-tests straight through to waiting for a plan; one left in IDLE
# needs an ACTIVATE, which is the path that exercises the self test from the outside
PRE_DEPLOYMENT = ['PRE_DEPLOYMENT__STARTING_UP', 'PRE_DEPLOYMENT__SELF_TEST',
                  'PRE_DEPLOYMENT__WAIT_FOR_MISSION_PLAN']
PRE_DEPLOYMENT_IDLE = ['PRE_DEPLOYMENT__STARTING_UP', 'PRE_DEPLOYMENT__SELF_TEST',
                       'PRE_DEPLOYMENT__IDLE']
POST_MISSION = ['POST_DEPLOYMENT__RECOVERED', checks.DATA_OFFLOAD, checks.POST_IDLE]

# enough of what each web app puts in front of a client for a page check to know it
WEB_APPS = {
    '/': '<html><head><title>Jaia Command &amp; Control</title></head></html>',
    '/jcu/': '<html><body><script>window.wtd="abc123";</script></body></html>',
    '/jdv/': '<html><head><title>JDV - JaiaBot Data Vision</title></head></html>',
}


MISSION_START_US = 1_700_000_000 * 1_000_000
DIVE_SPACING_US = 180 * 1_000_000


class FakeBot:
    def __init__(self, bot_id, lat, lon, goals, dives_to_run, depth_error=0.0,
                 idle_until_activated=False):
        self.bot_id = bot_id
        self.depth_error = depth_error
        self.lat, self.lon = lat, lon
        self.goals = goals
        self.dives_to_run = dives_to_run
        self.states = list(PRE_DEPLOYMENT_IDLE if idle_until_activated else PRE_DEPLOYMENT)
        self.underway = []
        self.dives_done = 0
        self.recovered = False
        self.packets = []

    @property
    def state(self):
        return self.states[0] if self.states else self.last_state

    def start_mission(self, goals, depth=None, drift_time=None):
        """depth None runs the goals with no task, so no dives and no packets."""
        self.last_state = checks.RECOVERY_STOPPED
        if depth is None:
            self.underway.extend(['IN_MISSION__UNDERWAY__MOVEMENT__TRANSIT'] * len(goals))
        for _ in range(self.dives_to_run if depth is not None else 0):
            self.underway.extend(['IN_MISSION__UNDERWAY__MOVEMENT__TRANSIT'])
            start_time = MISSION_START_US + len(self.packets) * DIVE_SPACING_US
            self.underway.extend(checks.DIVE_STATES)
            achieved = depth - self.depth_error
            self.packets.append({
                'bot_id': self.bot_id, 'type': 'DIVE', 'start_time': start_time,
                'dive': {'depth_achieved': achieved, 'dive_rate': 0.5,
                         'reached_min_depth': True,
                         'measurement': [{'mean_depth': d, 'mean_temperature': 12.0,
                                          'mean_salinity': 32.0}
                                         for d in (achieved / 3, achieved * 2 / 3, achieved)]},
                'drift': {'drift_duration': drift_time,
                          'estimated_drift': {'speed': 0.2, 'heading': 90.0}},
            })
        self.underway.append(checks.RECOVERY_STOPPED)
        self.states = list(self.underway)
        if goals:
            self.lat, self.lon = goals[-1]

    def advance(self):
        if len(self.states) > 1:
            self.states.pop(0)
        elif self.states:
            self.last_state = self.states[0]

    def status(self):
        return {'bot_id': self.bot_id, 'mission_state': self.state,
                'health_state': 'HEALTH__OK',
                'location': {'lat': self.lat, 'lon': self.lon}}


class FakeHub:
    def __init__(self, bots=2, dives_to_run=10, lat=41.6618, lon=-71.2731,
                 depth_error=0.0, idle_until_activated=False, offload_dir=None,
                 pages=None, hub_id=1, cloudhub_offload_dir=None):
        self.hub_id = hub_id
        self.offload_dir = offload_dir
        # the CloudHub catch-up: at the offload, the hub sends its whole offload directory here
        self.cloudhub_offload_dir = cloudhub_offload_dir
        self.pages = dict(WEB_APPS if pages is None else pages)
        self.bots = {i: FakeBot(i, lat, lon - 0.01 * i, [], dives_to_run, depth_error,
                                idle_until_activated)
                     for i in range(1, bots + 1)}
        self.hub_location = None
        self.commands = []
        # the hubs this one hears over hub-to-hub, and relays its commands to
        self.heard_hubs = []
        self.peers = []
        self.relays_control = True
        self.refuses_other_hubs = True
        self.advances_bots = True
        self.controlling_client_id = None
        # the last mission sent to each bot, as hub_manager stores it, and how this hub
        # takes the ones relayed to it from the other hubs
        self.mission_plans = {}
        self.truncates_relayed_missions = False
        self.drops_mission_names = False
        self.clears_missions_on_recovery = False
        # a reset makes it forget them; it gets them back from the others after a few
        # polls, as catch-up would, unless catch_up_after_polls is None
        self.forget_missions_file = None
        self.forgets_missions_when_reset = True
        self.catch_up_after_polls = 2
        self._polls_until_caught_up = None
        # each poll after a reset forgets the next bot's mission and gets the previous one's
        # back, so no one poll shows them all gone
        self.forgets_bots_in_turn = False
        self._reset_steps = []
        self.failed_polls_after_reset = 0
        self._polls_to_fail = 0

    def bot_offload(self):
        return {'data_offload_percentage': 100}

    def hub_statuses(self):
        own = {'hub_id': self.hub_id}
        offload = self.bot_offload()
        if offload:
            own['bot_offload'] = offload
        return [own] + [{'hub_id': hub_id} for hub_id in self.heard_hubs]

    def store_mission(self, bot_id, plan, relayed=False):
        plan = copy.deepcopy(plan)
        if relayed and self.truncates_relayed_missions:
            plan['goal'] = plan['goal'][:10]
        if relayed and self.drops_mission_names:
            plan.pop('mission_name', None)
        self.mission_plans[bot_id] = plan
        if not relayed:
            for peer in self.peers:
                peer.store_mission(bot_id, plan, relayed=True)

    def _forget_or_catch_up(self):
        if self.forget_missions_file and os.path.exists(self.forget_missions_file):
            os.remove(self.forget_missions_file)
            self._polls_to_fail = self.failed_polls_after_reset
            if not self.forgets_missions_when_reset:
                return
            if self.forgets_bots_in_turn:
                bot_ids = sorted(self.mission_plans)
                self._reset_steps = list(zip(bot_ids + [None], [None] + bot_ids))
            else:
                self.mission_plans = {}
                self._polls_until_caught_up = self.catch_up_after_polls
        if self._reset_steps:
            forget, catch_up = self._reset_steps.pop(0)
            self.mission_plans.pop(forget, None)
            if catch_up is not None:
                self._catch_up(catch_up)
        if self._polls_until_caught_up is None:
            return
        if self._polls_until_caught_up > 0:
            self._polls_until_caught_up -= 1
            return
        self._polls_until_caught_up = None
        for peer in self.peers:
            for bot_id in list(peer.mission_plans):
                self._catch_up(bot_id)

    def _catch_up(self, bot_id):
        for peer in self.peers:
            if bot_id in peer.mission_plans:
                self.store_mission(bot_id, peer.mission_plans[bot_id], relayed=True)

    def bot_status(self, bot):
        status = bot.status()
        name = self.mission_plans.get(bot.bot_id, {}).get('mission_name')
        if name and status['mission_state'].startswith('IN_MISSION__'):
            status['mission_name'] = name
        return status

    def handle(self, path, payload, client_id=None):
        if path.startswith('/status/'):
            self._forget_or_catch_up()
            if self._polls_to_fail > 0:
                self._polls_to_fail -= 1
                return {'error': {'code': 'API_ERROR__UNKNOWN', 'details': 'failed poll'}}
            statuses = [self.bot_status(bot) for bot in self.bots.values()]
            if self.advances_bots:
                for bot in self.bots.values():
                    bot.advance()
            status = {'bots': statuses, 'hubs': self.hub_statuses(),
                      'active_mission_plans': [{'bot_id': bot_id, 'mission_plan': plan}
                                               for bot_id, plan in self.mission_plans.items()]}
            if self.controlling_client_id:
                status['controlling_client_id'] = self.controlling_client_id
            return {'status': status}

        if path.startswith('/metadata/'):
            return {'metadata': {'hubs': [{'hub_id': self.hub_id, 'jaiabot_version':
                                           {'full_version': '3.0.0'}}]}}

        if path.startswith('/command_for_hub/'):
            if self.refuses_other_hubs and path.rsplit('/h', 1)[1] != str(self.hub_id):
                return {'error': {'code': 'API_ERROR__INVALID_TARGET', 'details': path}}
            self.commands.append(payload)
            if payload.get('type') == 'SET_HUB_LOCATION':
                self.hub_location = payload['hub_location']
            return {'command_result': {'command_sent': True}}

        if path.startswith('/engineering_command/'):
            if self.controlling_client_id not in (None, client_id):
                return {'error': {'code': 'API_ERROR__NOT_IN_CONTROL', 'details': client_id}}
            return {'command_result': {'command_sent': True}}

        if path == '' and 'take_control' in payload:
            self.controlling_client_id = payload['take_control']
            return {'controlling_client_id': self.controlling_client_id}

        if path.startswith('/command/'):
            self.commands.append(payload)
            if client_id:
                self.controlling_client_id = client_id
            if self.relays_control:
                for peer in self.peers:
                    peer.controlling_client_id = f'hub{self.hub_id}'
            target = path.rsplit('/', 1)[1]
            targets = (self.bots.values() if target == 'all'
                       else [self.bots[int(target.lstrip('b'))]])
            for bot in targets:
                self._apply(bot, payload)
            return {'command_result': {'command_sent': True}}

        if path.startswith('/task_packets/'):
            target = path.rsplit('/', 1)[1]
            packets = ([p for bot in self.bots.values() for p in bot.packets]
                       if target == 'all' else self.bots[int(target.lstrip('b'))].packets)
            fmt = payload.get('format', 'JSON')
            if fmt != 'JSON':
                return f'{fmt} export of {len(packets)} packets'.encode()
            return {'task_packets': {'packets': packets}}

        if path.startswith('/missions/'):
            total = sum(len(bot.packets) for bot in self.bots.values())
            return {'missions': {'mission_summaries': [{'task_packet_count': total}]}}

        return {'error': {'code': 'NOT_FOUND', 'details': path}}

    def _apply(self, bot, payload):
        kind = payload.get('type')
        if kind == 'ACTIVATE':
            bot.states = ['PRE_DEPLOYMENT__WAIT_FOR_MISSION_PLAN']
        elif kind == 'MISSION_PLAN':
            self.store_mission(bot.bot_id, payload['plan'])
            goals = [(g['location']['lat'], g['location']['lon'])
                     for g in payload['plan']['goal']]
            task = payload['plan']['goal'][0].get('task')
            if task:
                bot.start_mission(goals, task['dive']['max_depth'],
                                  task['surface_drift']['drift_time'])
            else:
                bot.start_mission(goals)
        elif kind == 'RECOVERED':
            bot.states = list(POST_MISSION)
            for hub in [self, *self.peers]:
                if hub.clears_missions_on_recovery:
                    hub.mission_plans.pop(bot.bot_id, None)
            if self.offload_dir:
                path = os.path.join(self.offload_dir,
                                    f'bot{bot.bot_id}_fleet9_20240101T000000.goby')
                with open(path, 'wb') as f:
                    f.write(b'log')
                if self.cloudhub_offload_dir:
                    for name in os.listdir(self.offload_dir):
                        shutil.copy2(os.path.join(self.offload_dir, name),
                                     self.cloudhub_offload_dir)


class FakePeerHub(FakeHub):
    """Another hub that hears `hub`, its bots and its other peers over hub-to-hub, as a
    fleet's hubs and its CloudHub hear each other: they share bots, and each relays the
    others' commands."""

    def __init__(self, hub, hub_id=30):
        super().__init__(bots=0, hub_id=hub_id)
        self.bots = hub.bots
        # the bots move on each poll of the hub the trial drives, not of this one too
        self.advances_bots = False
        for other in [hub, *hub.peers]:
            other.peers.append(self)
            self.peers.append(other)
            other.heard_hubs.append(hub_id)
            self.heard_hubs.append(other.hub_id)

    def bot_offload(self):
        return None


class _Handler(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        if '/jaia/v1' not in self.path:
            return self._serve_page()
        length = int(self.headers.get('Content-Length', 0))
        payload = json.loads(self.rfile.read(length) or b'{}')
        result = self.server.hub.handle(self.path.split('/jaia/v1', 1)[1], payload,
                                        self.headers.get('clientId'))
        binary = isinstance(result, bytes)
        body = result if binary else json.dumps(result).encode()
        self.send_response(200)
        self.send_header('Content-Type',
                         'application/octet-stream' if binary else 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    do_GET = do_POST

    def _serve_page(self):
        page = self.server.hub.pages.get(self.path)
        body = (page or f'no app at {self.path}').encode()
        self.send_response(200 if page else 404)
        self.send_header('Content-Type', 'text/html')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def serve(hub):
    """Returns (base url, shutdown callable)."""
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), _Handler)
    server.hub = hub
    threading.Thread(target=server.serve_forever, daemon=True).start()

    def stop():
        server.shutdown()
        server.server_close()

    return f'http://127.0.0.1:{server.server_address[1]}', stop
