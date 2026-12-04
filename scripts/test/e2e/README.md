# Sea trial

`jaia-sea-trial.py` runs a fleet through a dive mission over a hub's REST API and checks
what came back. It talks only to `/jaia/v1`, so the same driver works against the Docker
simulator, a VirtualFleet on AWS, or a real fleet.

```bash
# against the Docker simulator (scripts/sim-docker)
./jaia-sea-trial.py --hub-url http://localhost:9092 \
    --bots 2 --goals 10 --warp 2 --output-dir /tmp/trial

# against a VirtualFleet, from the CloudHub
./jaia-sea-trial.py --hub-url http://hub1-virtualfleet9 --bots 2 --warp 5
```

It exits non-zero if any check fails, and writes `junit.xml` and `summary.json` to
`--output-dir`.

## What it does

Waits for the bots to report, gives the hub a location (the simulator will not place the
fleet without one), activates each bot, sends it a lawnmower of dive goals, waits for it
to work through them and stop at recovery, then commands `STOP` and `RECOVERED` — which
is what moves a bot into data offload — and waits for offload to settle before reading
the task packets back.

`--goals` is 10 by default and at most 80. One command holds ten goals
(`MissionPlan.goal` carries `(dccl.field).max_repeat = 10`), so the hub sends a longer
mission in fragments, up to 8 (`MissionPlan.expected_fragments`), and relays them to the
other hubs the same way. CI runs 12 goals so that path is exercised.

`--task` sets the task at every goal, by its `MissionTask.TaskType` name: `DIVE` (the
default) or `NONE`. With `NONE` the bots only transit their goals, and the `content`
tier, which judges the dives, is left out.

`--warp` divides the mission and offload timeouts, so the same invocation works at any
warp without hand-tuning seconds.

## Activation

A bot reaches `PRE_DEPLOYMENT__IDLE` once it reports healthy, and fails its own startup
into `PRE_DEPLOYMENT__FAILED` if that has not happened within `startup_timeout` (120 s
by default) - neither needs anything from a client. Activating runs the self test, which
passes exactly when health is not `HEALTH__FAILED`, so the driver waits for a healthy
report before asking.

`Failed` is not a dead end: it reacts to `ACTIVATE` by running the self test again, which
is how a fault that clears on its own (a GPS fix arriving, an app finishing startup) is
meant to be picked up, so the driver keeps re-sending rather than waiting out a
transition that cannot come. A bot that reaches it still fails the trial - coming up
unhealthy is the kind of thing these runs exist to catch - and the reported errors are
logged so the next question is which app, not whether.

## Tiers

Checks are grouped so that a failure names the layer at fault rather than just the run.

| Tier | Asks |
|------|------|
| `liveness` | Did every bot and the hub report, healthy, at the expected version? |
| `hub2hub` | With more hubs (below): did every hub hear every other one and the bots, take the commands routed through it, refuse a command for another hub, leave the offloads to the hubs the bots are on, and hand over control when another hub commanded? |
| `execution` | Did each bot run to recovery without aborting or failing, and stop near its last goal? |
| `offload` | Did each bot's logs land in the hub's offload directory, did it reach `POST_DEPLOYMENT__IDLE` with no failed-offload warning, and did the hub's offload queue stay up between bots? With `--cloudhub-offload-dir`, did those logs, and a file placed in each hub's offload directory, reach the CloudHub? |
| `content` | Do the task packets hold the dives — commanded depth, populated measurements, a paired drift of the commanded duration? |

`summary.json` reports `first_failing_tier`, which is the fastest way to tell "AWS was
slow" from "the dive controller regressed".

What a bot did is judged by whether its mission ran to recovery, by the task packets it
sent and by the logs the hub ended up holding, never by which states a poll happened to
catch. The trace is a sample: a bot reacquiring GPS, descending under warp, or handing
its logs to the hub is routinely missed between polls, so asserting on it reddens runs
that dived perfectly well. The trace is still logged, and
still names the fault when a bot does fail - it just does not decide whether the run
passed.

The offload tier needs `--offload-dir` to see those logs, and `--offload-host` when the
hub that ran the offload is not the machine driving the trial - on a VirtualFleet the
logs stay on the VirtualHub while the trial runs from the CloudHub. Repeat
`--offload-host` for each hub that hears the bots directly: a bot's logs land on the hub
that pulled them (the one whose operator commanded the offload, or the one the CloudHub
handed it to), so they count on any of them. Without `--offload-dir` the tier falls back
to the terminal state alone; with it, not being able to read any of the directories
fails the tier rather than quietly weakening it.

`--cloudhub-offload-dir` is the CloudHub's own `bot_offload`, for a trial run on the
CloudHub. Before the missions, the driver places a file in `--offload-dir` on each
`--offload-host`; after the offload it waits up to `--cloudhub-upload-timeout` (default
1800 s, not divided by `--warp`, as the upload is limited by bandwidth) for every `.goby`
log the hubs offloaded, and every placed file, to appear there. An offload commanded
from the CloudHub asks every hub to catch the CloudHub up, so nothing else brings the
placed files there.

The content tier reads the task packets from every hub, for the same reason. It counts
each packet once. A copy sent over the radio carries only its time of day (`dccl.time`),
dated by the hub that received it, while an offloaded copy keeps the bot's own date
(years ahead under warp). So copies are matched on time of day, and a run's packets are
told from older ones by what the hubs already held before the missions went out, not by
time.

## More hubs

`--peer-hub ID=URL` adds another hub's REST API that hears `--hub-url` over hub-to-hub,
as a fleet's hubs and its CloudHub hear each other. Repeat it for more.
`--relay-only-hub ID` marks one that hears the bots only through the others, such as the
CloudHub. CI runs two VirtualHubs and the CloudHub:

```
--hub-url http://hub1-virtualfleet9 --peer-hub 2=http://hub2-virtualfleet9 \
--peer-hub 30=http://localhost:8080 --relay-only-hub 30
```

The driver waits up to `--hub2hub-timeout` for every hub to hear every other one and
every bot. Then the commands are shared out, so commands relayed between hubs are what
move the fleet:

- **Each bot** is commanded through one of the hubs that hear it directly, in turn: bot
  1 through hub 1, bot 2 through hub 2. Each of those hubs is told its location through
  its own REST API, as a hub command only reaches the hub it is sent to.
- **The fleet-wide commands** (`STOP`, `RECOVERED`) go through the relay-only hub, or
  through `--hub-url` when there is none.

If the hubs never hear each other, the `hub2hub` tier says so and every command stays on
`--hub-url`, so the rest of the run is still judged.

The tier also checks:

- **Hub commands for another hub are refused.** Each hub is asked to scan for bot 0 on
  every other. A portal runs a hub command on its own hub whatever hub it names, so the
  REST API must refuse it with `API_ERROR__INVALID_TARGET`. A scan for bot 0 does
  nothing, so a hub that wrongly runs it comes to no harm.
- **A relay-only hub runs no offloads.** It hears the bots only through the others, so
  it must not try to offload them. Its own status is polled during the offload to see
  that. Hubs that hear the bots directly may offload them, so each gets the `offload`
  tier's queue check instead.
- **Control moves between hubs.** The last operator command is the fleet-wide one.
  Within `--control-timeout`, every other hub must report `controlling_client_id` as
  `hub<N>` for the hub that sent it. Each must then refuse its own client's engineering
  command with `API_ERROR__NOT_IN_CONTROL`, until that client takes control back.
- **Every hub holds every bot's mission.** Once the bots are underway, and again after
  the offload, each hub's `active_mission_plans` must hold the mission sent to each bot:
  the same waypoints, all of them, and its name. That is what each JCC draws as the bot's
  ghost. While the bots are underway, each hub must also name their missions in their
  statuses.
- **A hub that loses its missions catches up.** `--reset-hub-missions ID=COMMAND` runs a
  shell command once the bots are underway that makes hub ID lose its stored missions,
  for example by restarting its hub manager. Within `--catch-up-timeout` (300 s by
  default, wall clock rather than warped) the hub must first be seen without each bot's
  mission, though not necessarily all in one poll, since its REST API keeps serving them
  until the restarted hub manager publishes, and then hold every bot's mission again,
  which it can only get from the other hubs. A poll the hub doesn't answer counts as
  neither.

Each hub is sent a `clientId` header, `sea-trial-hub<N>`, as JCC sends its own.

While bots offload, every hub is polled every `--offload-poll-interval` seconds (default
1) instead of `--poll-interval`, as a hub moves from one bot to the next within seconds.
A queue missing between two polls fails the `offload` tier only when a poll lands in the
gap, so polling can miss one but never invents one.

Alongside `junit.xml` the driver writes `task_packets.kmz` and `task_packets.csv`, so a
bad run can be opened on a chart rather than read as a stack trace.

The tiers are disjoint on purpose: a post-deployment failure is an `offload` fault and
must not also redden `execution`, or one fault reddens two tiers and neither names it.

## Shared code

`jaia_e2e` is also what `scripts/test/virtualbox-e2e` drives its hubs through, so the
REST client, the dive-mission plan, the geodesy and the polling in `wait.py` have one
implementation rather than two that drift. Changing them means running that suite's
contract test here too.

`wait_for` hands back whatever a predicate raises instead of retrying it, so a check that
cannot pass fails at once rather than waiting out its timeout; each runner supplies its
own failure type and logging cadence.

## Tests

```bash
python3 -m unittest discover -p 'test_*.py'
```

`test_jaia_e2e.py` covers the pure logic. `test_sea_trial.py` runs the whole driver
against `fake_hub.py`, an in-process REST server whose bots advance one mission state per
status poll, so a complete trial — including a short run, a shallow dive, a failed
offload and an unreachable hub — takes a few seconds and needs no fleet.
