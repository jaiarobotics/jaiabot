#!/usr/bin/env python3
"""Drives the whole sea-trial CLI against a fake hub; no fleet and no network required."""

import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
import unittest.mock
import xml.etree.ElementTree as ET

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import fake_hub
from jaia_e2e import checks

_spec = importlib.util.spec_from_file_location('sea_trial',
                                               os.path.join(HERE, 'jaia-sea-trial.py'))
sea_trial = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sea_trial)


class SeaTrialAgainstFakeHub(unittest.TestCase):
    def run_trial(self, hub, extra=()):
        url, shutdown = fake_hub.serve(hub)
        directory = tempfile.mkdtemp()
        try:
            code = sea_trial.main([
                '--hub-url', url, '--bots', str(len(hub.bots)), '--goals', '10',
                '--poll-interval', '0', '--api-timeout', '30', '--mission-timeout', '120',
                '--offload-timeout', '60', '--offload-poll-interval', '0',
                '--output-dir', directory, *extra])
        finally:
            shutdown()
        with open(os.path.join(directory, 'summary.json')) as f:
            summary = json.load(f)
        return code, summary, directory

    def test_a_good_run_passes_every_tier(self):
        code, summary, directory = self.run_trial(fake_hub.FakeHub(bots=2, dives_to_run=10))
        self.assertEqual(code, 0, summary['tiers'])
        self.assertEqual(summary['failed'], 0)
        self.assertIsNone(summary['first_failing_tier'])
        self.assertEqual(summary['bots'], [1, 2])
        self.assertTrue(os.path.exists(os.path.join(directory, 'junit.xml')))
        # 'trial' only appears when the run stops short, so a clean run has the
        # four system tiers and nothing else
        self.assertEqual(set(summary['tiers']),
                         {checks.LIVENESS, checks.EXECUTION, checks.OFFLOAD, checks.CONTENT})

    def run_joined_trial(self, hub, peers, relay_only=(), extra=()):
        served = [(peer, *fake_hub.serve(peer)) for peer in peers]
        try:
            return self.run_trial(hub, [
                *(arg for peer, url, _ in served for arg in ('--peer-hub', f'{peer.hub_id}={url}')),
                *(arg for hub_id in relay_only for arg in ('--relay-only-hub', str(hub_id))),
                *extra])
        finally:
            for _, _, shutdown in served:
                shutdown()

    def hub2hub_failures(self, summary):
        return [f['name'] for f in summary['tiers'].get(checks.HUB2HUB, {}).get('failures', [])]

    def ci_fleet(self, dives=10):
        """Two VirtualHubs and a CloudHub that hears the bots only through them, as CI runs."""
        hub = fake_hub.FakeHub(bots=2, dives_to_run=dives)
        return hub, fake_hub.FakePeerHub(hub, 2), fake_hub.FakePeerHub(hub, 30)

    def test_a_joined_run_passes_every_tier_including_hub2hub(self):
        hub, second, cloudhub = self.ci_fleet()
        code, summary, _ = self.run_joined_trial(hub, [second, cloudhub], relay_only=[30])
        self.assertEqual(code, 0, summary['tiers'])
        self.assertEqual(summary['tiers'][checks.HUB2HUB]['failed'], 0)
        # bot 2 through the second VirtualHub, and the fleet-wide commands through the CloudHub
        self.assertIn('MISSION_PLAN', [c.get('type') for c in second.commands])
        self.assertNotIn('MISSION_PLAN', [c.get('type') for c in cloudhub.commands])
        self.assertIn('RECOVERED', [c.get('type') for c in cloudhub.commands])
        self.assertNotIn('RECOVERED', [c.get('type') for c in hub.commands])
        # each hub was told its location through its own REST API, the CloudHub excepted
        self.assertIsNotNone(second.hub_location)
        self.assertIsNone(cloudhub.hub_location)
        # control went to the CloudHub, and each VirtualHub's own client took it back
        self.assertEqual((hub.controlling_client_id, second.controlling_client_id),
                         ('sea-trial-hub1', 'sea-trial-hub2'))
        names = [f['name'] for f in summary['tiers'][checks.HUB2HUB].get('failures', [])]
        self.assertEqual(names, [])

    def test_two_hubs_without_a_relay_only_one_share_the_bots(self):
        hub = fake_hub.FakeHub(bots=2, dives_to_run=10)
        second = fake_hub.FakePeerHub(hub, 2)
        code, summary, _ = self.run_joined_trial(hub, [second])
        self.assertEqual(code, 0, summary['tiers'])
        self.assertIn('MISSION_PLAN', [c.get('type') for c in second.commands])
        # with no relay-only hub the fleet-wide commands stay on the first
        self.assertIn('RECOVERED', [c.get('type') for c in hub.commands])

    def test_hubs_that_never_hear_each_other_fail_only_the_hub2hub_tier(self):
        hub, second, cloudhub = self.ci_fleet()
        for each in (hub, second, cloudhub):
            each.heard_hubs = []
        code, summary, _ = self.run_joined_trial(hub, [second, cloudhub], relay_only=[30],
                                                 extra=['--hub2hub-timeout', '1'])
        self.assertEqual(code, 1)
        self.assertEqual(summary['first_failing_tier'], checks.HUB2HUB)
        self.assertEqual(self.hub2hub_failures(summary),
                         ['hub 1 hears every other hub', 'hub 2 hears every other hub',
                          'hub 30 hears every other hub'])
        # everything fell back to the first hub, so the rest of the run is still judged
        for tier in (checks.EXECUTION, checks.OFFLOAD, checks.CONTENT):
            self.assertEqual(summary['tiers'][tier]['failed'], 0, tier)
        self.assertEqual(second.commands, [])
        self.assertEqual(cloudhub.commands, [])

    def test_a_hub_that_offloads_bots_it_only_hears_relayed_fails_hub2hub(self):
        class OffloadsRelayedBots(fake_hub.FakePeerHub):
            def bot_offload(self):
                return {'bot_id': 1, 'data_offload_percentage': 10}

        hub = fake_hub.FakeHub(bots=2, dives_to_run=10)
        second = fake_hub.FakePeerHub(hub, 2)
        code, summary, _ = self.run_joined_trial(
            hub, [second, OffloadsRelayedBots(hub, 30)], relay_only=[30])
        self.assertEqual(code, 1)
        self.assertEqual(self.hub2hub_failures(summary),
                         ['hub 30 offloads no bot it only hears relayed'])
        self.assertEqual(summary['tiers'][checks.OFFLOAD]['failed'], 0)

    def test_a_command_for_a_relayed_hub_that_is_sent_fails_hub2hub(self):
        hub, second, cloudhub = self.ci_fleet()
        cloudhub.refuses_other_hubs = False
        _, summary, _ = self.run_joined_trial(hub, [second, cloudhub], relay_only=[30])
        self.assertEqual(self.hub2hub_failures(summary),
                         ['hub 30 refuses a command for hub 1 as JSON',
                          'hub 30 refuses a command for hub 2 as JSON'])

    def test_a_hub_that_keeps_control_after_anothers_command_fails_hub2hub(self):
        hub, second, cloudhub = self.ci_fleet()
        cloudhub.relays_control = False
        _, summary, _ = self.run_joined_trial(hub, [second, cloudhub], relay_only=[30],
                                              extra=['--control-timeout', '1'])
        self.assertEqual(self.hub2hub_failures(summary),
                         ['a command through hub 30 takes control on hub 1',
                          'a command through hub 30 takes control on hub 2'])

    def test_a_second_hub_whose_queue_drops_out_fails_the_offload_tier(self):
        class DropsQueueBetweenBots(fake_hub.FakePeerHub):
            polls = 0

            def bot_offload(self):
                queue = [{'bot_id': 1, 'data_offload_percentage': 100, 'bots_pending': [2]},
                         None, {'bot_id': 2, 'data_offload_percentage': 0}]
                index, self.polls = self.polls, self.polls + 1
                return queue[index] if index < len(queue) else None

        hub = fake_hub.FakeHub(bots=2, dives_to_run=10)
        second = DropsQueueBetweenBots(hub, 2)
        _, summary, _ = self.run_joined_trial(hub, [second])
        names = [f['name'] for f in summary['tiers'][checks.OFFLOAD]['failures']]
        self.assertEqual(names, ['hub 2 kept its offload queue between bots'])

    def test_an_offload_queue_that_drops_out_between_bots_fails_the_offload_tier(self):
        class DropsQueueBetweenBots(fake_hub.FakeHub):
            polls_since_recovered = None

            def bot_offload(self):
                if self.polls_since_recovered is None:
                    return None
                queue = [{'bot_id': 1, 'data_offload_percentage': 100, 'bots_pending': [2]},
                         None,
                         {'bot_id': 2, 'data_offload_percentage': 0}]
                index, self.polls_since_recovered = (self.polls_since_recovered,
                                                     self.polls_since_recovered + 1)
                return queue[index] if index < len(queue) else None

            def _apply(self, bot, payload):
                if payload.get('type') == 'RECOVERED':
                    self.polls_since_recovered = 0
                super()._apply(bot, payload)

        code, summary, _ = self.run_trial(DropsQueueBetweenBots(bots=2, dives_to_run=10))
        self.assertEqual(code, 1)
        self.assertEqual(summary['first_failing_tier'], checks.OFFLOAD)
        names = [f['name'] for f in summary['tiers'][checks.OFFLOAD]['failures']]
        self.assertEqual(names, ['hub 1 kept its offload queue between bots'])

    def test_a_hub_command_waits_for_the_portal_to_report_its_metadata(self):
        # as the REST API does, refuse hub commands until the portal's metadata arrives
        class LateMetadata(fake_hub.FakeHub):
            metadata_requests = 0

            def handle(self, path, payload, client_id=None):
                if path.startswith('/metadata/'):
                    self.metadata_requests += 1
                    if self.metadata_requests <= 3:
                        return {'metadata': {}}
                elif path.startswith('/command_for_hub/') and self.metadata_requests <= 3:
                    return {'error': {'code': 'API_ERROR__INVALID_TARGET', 'details': path}}
                return super().handle(path, payload, client_id)

        hub = LateMetadata(bots=1, dives_to_run=10)
        code, summary, _ = self.run_trial(hub)
        self.assertEqual(code, 0, summary['tiers'])
        self.assertIsNotNone(hub.hub_location)

    def test_a_good_run_exports_the_dives_for_charting(self):
        _, _, directory = self.run_trial(fake_hub.FakeHub(bots=1, dives_to_run=10))
        for name in ('task_packets.kmz', 'task_packets.csv'):
            path = os.path.join(directory, name)
            self.assertTrue(os.path.exists(path), f'{name} was not written')
            self.assertGreater(os.path.getsize(path), 0, f'{name} is empty')

    def test_the_progress_line_counts_the_dives_seen_so_far(self):
        hub_state = fake_hub.FakeHub(bots=2, dives_to_run=4)
        url, shutdown = fake_hub.serve(hub_state)
        try:
            args = sea_trial.parse_args(['--hub-url', url, '--bots', '2', '--goals', '4',
                                         '--poll-interval', '0', '--api-timeout', '30'])
            trial = sea_trial.SeaTrial(sea_trial.api.HubApi(url), args)
            bots = trial.wait_for_fleet()
            trial.set_hub_location()
            trial.send_missions(bots)
            # counted from the trace, so the first dive shows while the bot is in it;
            # on a real hub no task packet exists for it until the offload
            self.assertIn('[1 dives]', trial.mission_progress(bots))
            trial.run_mission(bots)
            line = trial.mission_progress(bots)
            self.assertIn('bot 1 IN_MISSION', line)
            # the count rises with the mission rather than waiting on the offload
            self.assertEqual(line.count('[4 dives]'), 2)
        finally:
            shutdown()

    def test_a_failed_run_still_exports_what_there_is(self):
        _, summary, directory = self.run_trial(fake_hub.FakeHub(bots=1, dives_to_run=3))
        self.assertEqual(summary['first_failing_tier'], checks.CONTENT)
        self.assertTrue(os.path.exists(os.path.join(directory, 'task_packets.kmz')))

    def test_a_short_run_is_caught_by_the_packets_not_the_poll_trace(self):
        # the bot dived through every state, just not often enough, so the count has to
        # come from the task packets rather than from how often polling caught a state
        code, summary, _ = self.run_trial(fake_hub.FakeHub(bots=1, dives_to_run=3))
        self.assertEqual(code, 1)
        self.assertEqual(summary['first_failing_tier'], checks.CONTENT)
        self.assertEqual(summary['tiers'][checks.EXECUTION]['failed'], 0)
        detail = summary['tiers'][checks.CONTENT]['failures'][0]['detail']
        self.assertIn('3 packets', detail)

    def test_a_shallow_dive_fails_only_the_content_tier(self):
        code, summary, _ = self.run_trial(
            fake_hub.FakeHub(bots=1, dives_to_run=10, depth_error=4.0))
        self.assertEqual(code, 1)
        self.assertEqual(summary['first_failing_tier'], checks.CONTENT)
        for tier in (checks.LIVENESS, checks.EXECUTION, checks.OFFLOAD):
            self.assertEqual(summary['tiers'][tier]['failed'], 0, tier)
        names = [f['name'] for f in summary['tiers'][checks.CONTENT]['failures']]
        self.assertIn('bot 1 dives reached the commanded depth', names)

    def test_a_bots_packets_count_on_whichever_hub_holds_them(self):
        # In CI a bot's offload can land on hub 2 alone, so hub 1, the --hub-url one,
        # never holds that bot's packets. The content tier must still find them on hub 2.
        class MissesBot2(fake_hub.FakeHub):
            def handle(self, path, payload, client_id=None):
                if path == '/task_packets/b2':
                    return {'task_packets': {'packets': []}}
                return super().handle(path, payload, client_id)

        hub = MissesBot2(bots=2, dives_to_run=10)
        peers = [fake_hub.FakePeerHub(hub, 2), fake_hub.FakePeerHub(hub, 30)]
        code, summary, _ = self.run_joined_trial(hub, peers, relay_only=[30])
        self.assertEqual(summary['tiers'][checks.CONTENT]['failed'], 0, summary['tiers'])
        self.assertEqual(code, 0)

    def test_packets_a_hub_held_before_the_run_are_not_counted(self):
        # Packet times can't separate this run from the last (warped clock, or a time of
        # day only), so a bot that dived 3 times now and 10 times before still comes up short.
        hub = fake_hub.FakeHub(bots=1, dives_to_run=3)
        hub.bots[1].packets = [
            {'bot_id': 1, 'type': 'DIVE', 'start_time': 1000 * i * 1_000_000}
            for i in range(1, 11)]
        code, summary, _ = self.run_trial(hub)
        self.assertEqual(code, 1)
        detail = summary['tiers'][checks.CONTENT]['failures'][0]['detail']
        self.assertIn('3 packets', detail)

    def test_copies_of_a_packet_count_once(self):
        # The same dive as offloaded (warped date, sub-second time), as received over the
        # radio (time of day only, so the hub's own date, rounded to the second), and as
        # held by a second hub.
        day = sea_trial.DAY_US
        offloaded = {'bot_id': 1, 'start_time': 100_000 * day + 3_600_400_000}
        radio = {'bot_id': 1, 'start_time': 20_000 * day + 3_601_000_000}
        other_bot = {'bot_id': 2, 'start_time': offloaded['start_time']}
        next_dive = {'bot_id': 1, 'start_time': offloaded['start_time'] + 180_000_000}
        kept = sea_trial.distinct_packets(
            [offloaded, radio, dict(offloaded), other_bot, next_dive])
        self.assertEqual(kept, [offloaded, other_bot, next_dive])

    def test_copies_either_side_of_midnight_count_once(self):
        day = sea_trial.DAY_US
        before = {'bot_id': 1, 'start_time': 5 * day - 500_000}
        after = {'bot_id': 1, 'start_time': 9 * day + 500_000}
        self.assertEqual(sea_trial.distinct_packets([before, after]), [before])

    def test_a_version_mismatch_fails_the_liveness_tier(self):
        code, summary, _ = self.run_trial(fake_hub.FakeHub(bots=1, dives_to_run=10),
                                          extra=['--expect-version', 'not-this-version'])
        self.assertEqual(code, 1)
        self.assertEqual(summary['first_failing_tier'], checks.LIVENESS)

    def test_a_bot_that_failed_its_self_test_is_retried_but_still_fails_the_trial(self):
        # PRE_DEPLOYMENT__FAILED reacts to ACTIVATE by re-running the self test, so a
        # fault that clears is retried rather than waited out - and the run still goes
        # red, because a bot that failed its self test is exactly what a trial is for
        class FailsSelfTestTwice(fake_hub.FakeHub):
            activations = 0

            def _apply(self, bot, payload):
                if payload.get('type') == 'ACTIVATE':
                    FailsSelfTestTwice.activations += 1
                    if FailsSelfTestTwice.activations <= 2:
                        bot.states = ['PRE_DEPLOYMENT__FAILED']
                        return
                super()._apply(bot, payload)

        FailsSelfTestTwice.activations = 0
        code, summary, _ = self.run_trial(
            FailsSelfTestTwice(bots=1, dives_to_run=10, idle_until_activated=True),
            extra=['--activate-retry-interval', '0'])
        self.assertGreaterEqual(FailsSelfTestTwice.activations, 3)
        self.assertEqual(code, 1)
        self.assertEqual(summary['first_failing_tier'], checks.EXECUTION)
        names = [f['name'] for f in summary['tiers'][checks.EXECUTION]['failures']]
        self.assertIn('bot 1 entered no failed state', names)
        # it still got far enough to dive and offload, so the run is diagnosable
        self.assertEqual(summary['tiers'][checks.CONTENT]['failed'], 0)
        self.assertEqual(summary['tiers'][checks.OFFLOAD]['failed'], 0)

    def test_a_bot_stuck_failing_its_self_test_fails_the_trial(self):
        class AlwaysFailsSelfTest(fake_hub.FakeHub):
            def _apply(self, bot, payload):
                if payload.get('type') == 'ACTIVATE':
                    bot.states = ['PRE_DEPLOYMENT__FAILED']
                    return
                super()._apply(bot, payload)

        code, summary, _ = self.run_trial(
            AlwaysFailsSelfTest(bots=1, dives_to_run=10, idle_until_activated=True),
            extra=['--activate-retry-interval', '0', '--api-timeout', '3'])
        self.assertEqual(code, 1)
        self.assertIn('self test', summary['failure'])

    def test_a_failed_offload_fails_the_offload_tier(self):
        class NeverOffloads(fake_hub.FakeHub):
            def _apply(self, bot, payload):
                if payload.get('type') == 'RECOVERED':
                    bot.states = [checks.POST_FAILED]
                else:
                    super()._apply(bot, payload)

        code, summary, _ = self.run_trial(NeverOffloads(bots=1, dives_to_run=10))
        self.assertEqual(code, 1)
        self.assertEqual(summary['first_failing_tier'], checks.OFFLOAD)
        names = [f['name'] for f in summary['tiers'][checks.OFFLOAD]['failures']]
        self.assertIn('bot 1 finished post-deployment idle', names)

    def test_the_offload_tier_reads_the_logs_the_hub_holds(self):
        offload_dir = tempfile.mkdtemp()
        _, summary, _ = self.run_trial(
            fake_hub.FakeHub(bots=1, dives_to_run=10, offload_dir=offload_dir),
            extra=['--offload-dir', offload_dir])
        self.assertEqual(summary['tiers'][checks.OFFLOAD]['failed'], 0)
        self.assertEqual(summary['tiers'][checks.OFFLOAD]['total'], 3)

    def test_the_offload_tier_fails_when_no_logs_reached_the_hub(self):
        _, summary, _ = self.run_trial(fake_hub.FakeHub(bots=1, dives_to_run=10),
                                       extra=['--offload-dir', tempfile.mkdtemp()])
        self.assertEqual(summary['first_failing_tier'], checks.OFFLOAD)
        names = [f['name'] for f in summary['tiers'][checks.OFFLOAD]['failures']]
        self.assertEqual(names, ['bot 1 offloaded its data'])

    def run_cloudhub_trial(self, uploads=True):
        offload_dir, cloudhub_dir = tempfile.mkdtemp(), tempfile.mkdtemp()
        hub = fake_hub.FakeHub(bots=2, dives_to_run=10, offload_dir=offload_dir,
                               cloudhub_offload_dir=cloudhub_dir if uploads else None)
        _, summary, _ = self.run_trial(hub, extra=[
            '--offload-dir', offload_dir, '--cloudhub-offload-dir', cloudhub_dir,
            '--cloudhub-upload-timeout', '1'])
        return summary, offload_dir, cloudhub_dir

    def test_the_offloaded_logs_and_the_placed_file_reach_the_cloudhub(self):
        summary, offload_dir, cloudhub_dir = self.run_cloudhub_trial()
        self.assertEqual(summary['tiers'][checks.OFFLOAD]['failed'], 0,
                         summary['tiers'][checks.OFFLOAD])
        # three for each bot, then each bot's logs and the one placed file on the CloudHub
        self.assertEqual(summary['tiers'][checks.OFFLOAD]['total'], 2 * 3 + 3)
        markers = [n for n in os.listdir(offload_dir) if n.startswith(sea_trial.MARKER_PREFIX)]
        self.assertEqual(len(markers), 1)
        self.assertIn(markers[0], os.listdir(cloudhub_dir))

    def test_logs_and_files_that_never_reach_the_cloudhub_fail_the_offload_tier(self):
        summary, _, _ = self.run_cloudhub_trial(uploads=False)
        self.assertEqual(summary['first_failing_tier'], checks.OFFLOAD)
        names = sorted(f['name'] for f in summary['tiers'][checks.OFFLOAD]['failures'])
        self.assertEqual(names[:2], ["bot 1's offloaded logs reached the CloudHub",
                                     "bot 2's offloaded logs reached the CloudHub"])
        self.assertEqual(len(names), 3)
        self.assertTrue(names[2].startswith('the file placed in '), names)

    def test_a_marker_is_placed_in_each_hub_s_offload_directory_over_ssh(self):
        trial = self.offline_trial('--offload-dir', '/var/log/jaiabot/bot_offload',
                                   '--offload-host', 'jaia@hub1', '--offload-host', 'jaia@hub2',
                                   '--cloudhub-offload-dir', tempfile.mkdtemp())
        placed = subprocess.CompletedProcess([], 0, stdout='', stderr='')
        with unittest.mock.patch.object(sea_trial.subprocess, 'run',
                                        return_value=placed) as run:
            trial.place_markers()
        hosts = [call[0][0][3] for call in run.call_args_list]
        self.assertEqual(hosts, ['jaia@hub1', 'jaia@hub2'])
        self.assertTrue(all('/var/log/jaiabot/bot_offload/' + sea_trial.MARKER_PREFIX
                            in call[0][0][4] for call in run.call_args_list))
        self.assertEqual([where for where, _ in trial.markers],
                         ['jaia@hub1:/var/log/jaiabot/bot_offload',
                          'jaia@hub2:/var/log/jaiabot/bot_offload'])
        self.assertEqual(len({name for _, name in trial.markers}), 2)

    def test_the_cloudhub_check_needs_the_hubs_offload_directory(self):
        with self.assertRaises(SystemExit):
            sea_trial.parse_args(['--cloudhub-offload-dir', '/tmp'])

    def offline_trial(self, *extra):
        args = sea_trial.parse_args(['--hub-url', 'http://hub', *extra])
        trial = sea_trial.SeaTrial(sea_trial.api.HubApi('http://hub'), args)
        trial.started_at = 1000.0
        return trial

    def test_the_offload_tier_reads_the_hub_that_ran_the_offload_over_ssh(self):
        trial = self.offline_trial('--offload-dir', '/var/log/jaiabot/bot_offload',
                                   '--offload-host', 'hub1-virtualfleet9')
        listed = subprocess.CompletedProcess([], 0, stderr='', stdout=(
            '1500.5 bot1_fleet9_20260915T210000.goby\n'
            '900.0 bot1_fleet9_20260101T000000.goby\n'
            '1600.0 bot2_fleet9_20260915T210000.h5\n'
            '1600.0 bot2_fleet9_20260915T210000.txt\n'))
        with unittest.mock.patch.object(sea_trial.subprocess, 'run',
                                        return_value=listed) as run:
            found = trial.offloaded_logs([1, 2])
        command = run.call_args[0][0]
        self.assertEqual(command[0], 'ssh')
        self.assertIn('hub1-virtualfleet9', command)
        self.assertIn('/var/log/jaiabot/bot_offload', command[-1])
        # the .txt is not a log, and the 900.0 file predates the run
        self.assertEqual(found, {1: ['bot1_fleet9_20260915T210000.goby'],
                                 2: ['bot2_fleet9_20260915T210000.h5']})

    def test_a_bots_logs_count_on_whichever_hub_offloaded_it(self):
        # where two hubs hear a bot, both offload it and the first to finish gets the logs
        trial = self.offline_trial('--offload-dir', '/var/log/jaiabot/bot_offload',
                                   '--offload-host', 'hub1', '--offload-host', 'hub2')
        listings = {
            'hub1': '1500.0 bot1_fleet9_20260915T210000.goby\n',
            'hub2': '1500.0 bot2_fleet9_20260915T210000.goby\n',
        }

        def run(command, **_):
            return subprocess.CompletedProcess([], 0, stderr='', stdout=listings[command[3]])

        with unittest.mock.patch.object(sea_trial.subprocess, 'run', side_effect=run):
            found = trial.offloaded_logs([1, 2])
        self.assertEqual(found, {1: ['bot1_fleet9_20260915T210000.goby'],
                                 2: ['bot2_fleet9_20260915T210000.goby']})

    def test_an_unreadable_hub_does_not_hide_the_logs_another_holds(self):
        trial = self.offline_trial('--offload-dir', '/var/log/jaiabot/bot_offload',
                                   '--offload-host', 'hub1', '--offload-host', 'hub2')

        def run(command, **_):
            if command[3] == 'hub1':
                return subprocess.CompletedProcess([], 255, stdout='', stderr='refused')
            return subprocess.CompletedProcess(
                [], 0, stderr='', stdout='1500.0 bot1_fleet9_20260915T210000.goby\n')

        with unittest.mock.patch.object(sea_trial.subprocess, 'run', side_effect=run):
            found = trial.offloaded_logs([1])
        self.assertEqual(found, {1: ['bot1_fleet9_20260915T210000.goby']})

    def test_an_unreadable_offload_directory_fails_the_tier(self):
        trial = self.offline_trial('--offload-dir', '/var/log/jaiabot/bot_offload',
                                   '--offload-host', 'hub1-virtualfleet9')
        refused = subprocess.CompletedProcess([], 255, stdout='',
                                              stderr='ssh: Could not resolve hostname')
        with unittest.mock.patch.object(sea_trial.subprocess, 'run', return_value=refused):
            found = trial.offloaded_logs([1])
        self.assertEqual(found, {})
        result = checks.offload_checks(checks.Observations(), [1], found)
        self.assertFalse([c for c in result if 'offloaded its data' in c.name][0].passed)

    def test_the_mission_plan_reaches_the_hub(self):
        hub = fake_hub.FakeHub(bots=1, dives_to_run=10)
        self.run_trial(hub)
        kinds = [c.get('type') for c in hub.commands]
        self.assertEqual(kinds[0], 'SET_HUB_LOCATION')
        self.assertIn('MISSION_PLAN', kinds)
        self.assertIn('STOP', kinds)
        self.assertIn('RECOVERED', kinds)
        self.assertEqual(hub.hub_location['lat'], 41.6618)

        plan = next(c for c in hub.commands if c.get('type') == 'MISSION_PLAN')['plan']
        self.assertEqual(len(plan['goal']), 10)
        self.assertTrue(plan['recovery']['recover_at_final_goal'])

    def test_an_unreachable_hub_fails_without_a_traceback(self):
        directory = tempfile.mkdtemp()
        code = sea_trial.main(['--hub-url', 'http://127.0.0.1:1', '--bots', '1',
                               '--poll-interval', '0', '--api-timeout', '1',
                               '--output-dir', directory])
        self.assertEqual(code, 1)
        with open(os.path.join(directory, 'summary.json')) as f:
            summary = json.load(f)
        self.assertIn('timed out', summary['failure'])

    def test_warp_shortens_the_mission_timeout(self):
        args = sea_trial.parse_args(['--warp', '10', '--mission-timeout', '3600'])
        self.assertAlmostEqual(args.mission_timeout, 360.0)
        args = sea_trial.parse_args(['--mission-timeout', '3600'])
        self.assertAlmostEqual(args.mission_timeout, 3600.0)

    def test_too_many_goals_is_refused(self):
        with self.assertRaises(SystemExit):
            sea_trial.parse_args(['--goals', '81'])

    def test_more_than_ten_goals_are_accepted(self):
        self.assertEqual(sea_trial.parse_args(['--goals', '12']).goals, 12)

    def test_the_task_is_a_dive_unless_told_otherwise(self):
        self.assertEqual(sea_trial.parse_args([]).task, 'DIVE')
        self.assertEqual(sea_trial.parse_args(['--task', 'NONE']).task, 'NONE')
        with self.assertRaises(SystemExit):
            sea_trial.parse_args(['--task', 'STATION_KEEP'])

    def test_a_run_without_tasks_sends_bare_goals_and_skips_the_content_tier(self):
        hub = fake_hub.FakeHub(bots=2, dives_to_run=10)
        code, summary, _ = self.run_trial(hub, ['--task', 'NONE'])
        self.assertEqual(code, 0, summary['tiers'])
        self.assertEqual(set(summary['tiers']),
                         {checks.LIVENESS, checks.EXECUTION, checks.OFFLOAD})
        plan = next(c for c in hub.commands if c.get('type') == 'MISSION_PLAN')['plan']
        self.assertEqual(len(plan['goal']), 10)
        self.assertFalse([goal for goal in plan['goal'] if 'task' in goal])

    # over ten, so the hub relays the missions in fragments
    TWELVE_GOALS = ['--goals', '12']

    def passed_checks(self, directory):
        root = ET.parse(os.path.join(directory, 'junit.xml')).getroot()
        return {case.get('name') for case in root.iter('testcase')
                if case.find('failure') is None}

    def forget_command(self, hub):
        hub.forget_missions_file = os.path.join(tempfile.mkdtemp(), 'forget')
        return f'{hub.hub_id}=touch {hub.forget_missions_file}'

    def test_every_hub_holds_and_names_every_mission_over_ten_waypoints(self):
        hub, second, cloudhub = self.ci_fleet(dives=12)
        code, summary, directory = self.run_joined_trial(
            hub, [second, cloudhub], relay_only=[30], extra=self.TWELVE_GOALS)
        self.assertEqual(code, 0, summary['tiers'])
        passed = self.passed_checks(directory)
        for hub_id in (1, 2, 30):
            for bot_id in (1, 2):
                self.assertIn(f"hub {hub_id} holds bot {bot_id}'s mission once sent", passed)
                self.assertIn(f"hub {hub_id} holds bot {bot_id}'s mission after the offload",
                              passed)
                self.assertIn(f"hub {hub_id} names bot {bot_id}'s mission", passed)

    def test_a_joined_run_without_tasks_holds_every_mission_over_ten_waypoints(self):
        hub, second, cloudhub = self.ci_fleet()
        code, summary, directory = self.run_joined_trial(
            hub, [second, cloudhub], relay_only=[30],
            extra=[*self.TWELVE_GOALS, '--task', 'NONE'])
        self.assertEqual(code, 0, summary['tiers'])
        self.assertNotIn(checks.CONTENT, summary['tiers'])
        passed = self.passed_checks(directory)
        for hub_id in (1, 2, 30):
            for bot_id in (1, 2):
                self.assertIn(f"hub {hub_id} holds bot {bot_id}'s mission after the offload",
                              passed)

    def test_a_hub_that_truncates_relayed_missions_fails_hub2hub(self):
        hub, second, cloudhub = self.ci_fleet(dives=12)
        cloudhub.truncates_relayed_missions = True
        code, summary, _ = self.run_joined_trial(
            hub, [second, cloudhub], relay_only=[30],
            extra=[*self.TWELVE_GOALS, '--hub2hub-timeout', '1'])
        self.assertEqual(code, 1)
        failures = summary['tiers'][checks.HUB2HUB]['failures']
        self.assertIn({'name': "hub 30 holds bot 1's mission once sent",
                       'detail': 'holds 10 waypoints, 12 were sent'}, failures)
        self.assertEqual(summary['tiers'][checks.EXECUTION]['failed'], 0)

    def test_a_hub_that_drops_mission_names_fails_hub2hub(self):
        hub, second, cloudhub = self.ci_fleet(dives=12)
        second.drops_mission_names = True
        _, summary, _ = self.run_joined_trial(
            hub, [second, cloudhub], relay_only=[30],
            extra=[*self.TWELVE_GOALS, '--hub2hub-timeout', '1'])
        failures = self.hub2hub_failures(summary)
        # bot 1 was commanded through hub 1, so hub 2 only had its mission relayed
        self.assertIn("hub 2 holds bot 1's mission once sent", failures)
        self.assertIn("hub 2 names bot 1's mission", failures)
        self.assertNotIn("hub 2 names bot 2's mission", failures)

    def test_a_hub_that_loses_its_missions_catches_up(self):
        hub, second, cloudhub = self.ci_fleet(dives=12)
        code, summary, directory = self.run_joined_trial(
            hub, [second, cloudhub], relay_only=[30],
            extra=[*self.TWELVE_GOALS, '--reset-hub-missions', self.forget_command(cloudhub)])
        self.assertEqual(code, 0, summary['tiers'])
        self.assertFalse(os.path.exists(cloudhub.forget_missions_file))
        passed = self.passed_checks(directory)
        self.assertIn('hub 30 forgets its missions when told', passed)
        self.assertIn("hub 30 holds bot 1's mission after losing its missions", passed)
        self.assertIn("hub 30 holds bot 2's mission after losing its missions", passed)

    def test_a_hub_that_never_catches_up_fails_hub2hub(self):
        hub, second, cloudhub = self.ci_fleet(dives=12)
        cloudhub.catch_up_after_polls = None
        code, summary, _ = self.run_joined_trial(
            hub, [second, cloudhub], relay_only=[30],
            extra=[*self.TWELVE_GOALS, '--reset-hub-missions', self.forget_command(cloudhub),
                   '--catch-up-timeout', '1', '--hub2hub-timeout', '1'])
        self.assertEqual(code, 1)
        self.assertEqual(
            [f for f in self.hub2hub_failures(summary) if 'losing' in f],
            ["hub 30 holds bot 1's mission after losing its missions",
             "hub 30 holds bot 2's mission after losing its missions"])

    def test_a_hub_that_keeps_its_missions_when_reset_fails_hub2hub(self):
        hub, second, cloudhub = self.ci_fleet(dives=12)
        cloudhub.forgets_missions_when_reset = False
        code, summary, _ = self.run_joined_trial(
            hub, [second, cloudhub], relay_only=[30],
            extra=[*self.TWELVE_GOALS, '--reset-hub-missions', self.forget_command(cloudhub),
                   '--catch-up-timeout', '1'])
        self.assertEqual(code, 1)
        failures = summary['tiers'][checks.HUB2HUB]['failures']
        self.assertEqual([f['name'] for f in failures], ['hub 30 forgets its missions when told'])
        self.assertIn("waiting for hub 30 to lose every bot's mission", failures[0]['detail'])

    def test_a_hub_that_loses_and_recovers_one_bot_at_a_time_catches_up(self):
        hub, second, cloudhub = self.ci_fleet(dives=12)
        cloudhub.forgets_bots_in_turn = True
        code, summary, directory = self.run_joined_trial(
            hub, [second, cloudhub], relay_only=[30],
            extra=[*self.TWELVE_GOALS, '--reset-hub-missions', self.forget_command(cloudhub)])
        self.assertEqual(code, 0, summary['tiers'])
        self.assertIn('hub 30 forgets its missions when told', self.passed_checks(directory))

    def test_a_failed_poll_after_the_reset_is_not_a_hub_without_missions(self):
        hub, second, cloudhub = self.ci_fleet(dives=12)
        cloudhub.forgets_missions_when_reset = False
        cloudhub.failed_polls_after_reset = 1
        _, summary, _ = self.run_joined_trial(
            hub, [second, cloudhub], relay_only=[30],
            extra=[*self.TWELVE_GOALS, '--reset-hub-missions', self.forget_command(cloudhub),
                   '--catch-up-timeout', '1'])
        self.assertIn('hub 30 forgets its missions when told', self.hub2hub_failures(summary))

    def test_a_reset_command_that_fails_fails_hub2hub(self):
        hub, second, cloudhub = self.ci_fleet(dives=12)
        code, summary, _ = self.run_joined_trial(
            hub, [second, cloudhub], relay_only=[30],
            extra=[*self.TWELVE_GOALS, '--reset-hub-missions', '30=exit 3'])
        self.assertEqual(code, 1)
        failures = summary['tiers'][checks.HUB2HUB]['failures']
        self.assertEqual([f['name'] for f in failures], ['hub 30 forgets its missions when told'])
        self.assertIn('exit 3', failures[0]['detail'])

    def test_missions_cleared_by_the_offload_fail_hub2hub(self):
        hub, second, cloudhub = self.ci_fleet(dives=12)
        cloudhub.clears_missions_on_recovery = True
        _, summary, _ = self.run_joined_trial(
            hub, [second, cloudhub], relay_only=[30],
            extra=[*self.TWELVE_GOALS, '--hub2hub-timeout', '1'])
        self.assertEqual(self.hub2hub_failures(summary),
                         ["hub 30 holds bot 1's mission after the offload",
                          "hub 30 holds bot 2's mission after the offload"])


if __name__ == '__main__':
    unittest.main(verbosity=2)
