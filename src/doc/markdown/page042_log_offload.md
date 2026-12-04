# Log offload and retention

*This section written by Claude*

This page answers two questions without reading the scripts: where is a given log, and when will it be deleted? It covers the bot's full log, which hubs copy at the end of a mission (the full offload), and the minimal log, which hubs copy over the fleet WiFi whenever they can reach the bot (see [Logging](page040_logging.md) for what each log holds).

In short:

- A bot keeps a full log until at least one hub has copied it, and deletes it 7 days after it was last written, at the first archive step after that.
- Only the hubs that commanded the offload copy the full log, one at a time.
- A bot deletes a minimal log 7 days after it was last written, whether or not a hub has copied it.
- Hubs and the CloudHub never delete logs by themselves.

## Where logs live

All paths are under the log directory, `jaia_log_dir`: `/var/log/jaiabot` on a real bot or hub, and `$HOME/jaia-logs` in the simulator (set by `config/preseed.goby`; export `jaia_log_dir` to change it). In a simulator on one machine, every simulated bot and hub shares that one directory, so `staging/` and `archive/` hold the logs of every simulated bot.

| Where | Directory | What is in it |
|---|---|---|
| Bot | `bot/<bot id>/` | The full log being written, `bot<id>_fleet<fleet>_<time>.goby`; task packet files (`*.taskpacket`); the applications' debug logs (`*.txt`) |
| Bot | `bot/<bot id>/minimal/` | The minimal log, `bot<id>_fleet<fleet>_<time>_minimal.goby`, flushed every 5 s |
| Bot | `bot/<bot id>/storm_outbox/` | STORM bots only: task packets not yet acknowledged over Iridium |
| Bot | `staging/` | Closed logs waiting for the hubs that commanded the offload |
| Bot | `staging.lock` | The lock a hub holds while it copies from `staging/` |
| Bot | `archive/` | Logs at least one hub has copied |
| Hub | `bot_offload/` | Full logs and task packet files from every bot's full offload; `.h5` files JDV converts from them |
| Hub | `bot_offload/.rsync-partial/` | Files whose copy was interrupted, until a later copy finishes them |
| Hub | `bot_minimal/` | Minimal logs from every bot this hub has reached over the fleet WiFi |
| Hub | `hub/<hub id>/` | The hub's own logs (not part of the offload) |
| CloudHub | `bot_minimal/` | Minimal logs uploaded by hubs that have the CloudHub upload turned on (local disk) |
| CloudHub | `bot_offload/` | Full logs uploaded by those hubs (the fleet's S3 data bucket) |

## The life of a log

![](../figures/log-offload-life.png)

(The figure is built from `src/doc/figures/log-offload-life.dot` with Graphviz; the command is in that file.)

1. **Written.** `goby_logger` writes the full log and the minimal log side by side in `bot/<bot id>/` while the bot is on a mission.
2. **Staged.** An operator sends the offload command from a hub's JCC: Data Offload, which sends `RECOVERED` (or `RETRY_DATA_OFFLOAD` from `POST_DEPLOYMENT__FAILED`). The bot enters `PostDeployment::DataOffload`, closes its log and runs `jaiabot-predataoffload.sh`, which moves every closed file from `bot/<bot id>/` into `staging/`, except the minimal log, debug logs (`*.txt*`), `*.error` files, the type excluded by `data_offload_exclude`, and `storm_outbox/`.
3. **Copied.** Each hub that commanded the offload pulls `staging/` into its `bot_offload/` with `jaiahub-dataoffload.sh` (`rsync` over SSH, compressed with `-z --zl=1`), one hub at a time. The bot leaves DataOffload for `PostDeployment::Idle` as soon as the first hub succeeds.
4. **Archived.** Once every hub that commanded the offload has reported success or failure, or when the bot is activated for a new mission, and if at least one of those hubs succeeded, the bot runs `jaiabot-postdataoffload.sh`. It moves `staging/` into `archive/`, then deletes files older than 7 days (see below). Until then `staging/` is left alone.
5. **Deleted.** A file in `archive/` is deleted at a later archive step, once it is 7 days old.

The minimal log follows its own path: while the bot is on the fleet WiFi, every hub that can reach it there copies `minimal/` into its own `bot_minimal/` with `rsync --append-verify`, including the log still being written. A hub with the CloudHub upload turned on passes its `bot_minimal/` and `bot_offload/` on to the CloudHub. Both are described in [Minimal log sync and CloudHub upload](page050_communications.md#minimal-log-sync-and-cloudhub-upload).

Copying and moving never change a file's modification time, on the bot or on a hub, so the 7 days always count from when the bot last wrote the file.

## Which hubs pull

Only the hubs that commanded the offload copy the full log. A hub that merely hears the bot enter DataOffload does nothing.

- Every `RECOVERED` and `RETRY_DATA_OFFLOAD` command carries `from_hub_id`, the hub whose operator sent it. A hub that relays another hub's command keeps that ID, so the bot knows who asked even when the command reached it by another hub's radio.
- From the moment it enters post-deployment, the bot keeps the set of hubs that have commanded an offload, and each hub's result: pending, succeeded or failed. It reports them in `BotStatus.data_offload_hub`, pending hubs first.
- A hub queues a pull when the bot lists it as pending and this hub can reach the bot: a TCP connection from this hub to the bot's SSH port (22) at its address on the fleet WiFi succeeded within the last `reach_freshness_seconds`. A hub that can't reach the bot waits, checking about every 2 s; `HubStatus.bot_offload_waiting_to_reach` lists those bots. It pulls as soon as a check succeeds.
- This works whatever the fleet's `jaia_comms_mode` is: an XBee-only fleet offloads just as one with the WiFi link does, since the copy always goes over SSH on the fleet WiFi. Where the WiFi link (`LINK_WIFI`) is configured, a status the hub hears from the bot over it starts a check at once, so the pull starts within about a second; it is never required.
- A hub that commands again while the logs are still staged is offered all of `staging/` again; `rsync` skips the files it already has whole. Once the logs are archived, a new command has nothing to offer, and the bot ignores it.

### Reaching a bot

Each hub checks every bot it knows about every 10 s, and more often (about every 2 s) a bot with work waiting on this hub: a pull the bot lists this hub as pending for, or a minimal log sync that is due. A check opens a TCP connection to the bot's SSH port with a 1 s timeout and closes it at once; the checks run off the hub manager's main thread. In simulation (`use_localhost_for_data_offload`) every bot counts as reachable, with no checks.

`HubStatus.reached_bot` lists every bot this hub has reached since its hub manager started, each with `last_reached_age`, the seconds since its last successful check (up to a day; longer is sent as 86400). The hub can reach a bot now when that age is at most its `reach_freshness_seconds`. The list travels to the other hubs with the hub's status, so each hub can see which hubs reach which bots.

### One copy at a time

A hub copies only while holding `staging.lock` on the bot. The lock is taken by the `rsync` at the bot's end, so it is freed as soon as that `rsync` exits, or times out after 15 s without data if the hub disappears. A second hub that finds the lock taken waits up to `data_offload_lock_wait_seconds`, then ends the attempt without reporting anything to the bot and tries again at the bot's next status. While it waits, `HubStatus.bot_offload_waiting_for_other_hub` lists the bot. No hub-to-hub link is needed.

The archive step takes the same lock without waiting. If a hub is still copying when the bot is activated for a new mission, the bot leaves `staging/` in place and archives it after the next offload.

## When files are deleted

**The rule:** the bot deletes files only during an archive step, which runs only after at least one commanding hub has copied `staging/`. It then deletes every file in `archive/` and in `bot/<bot id>/` (including `minimal/`, but not `storm_outbox/`) that was last written more than 7 days ago. The test is `find -mtime +7`, which in practice means 8 days or more. Nothing in `staging/` is ever deleted. No log is deleted before it has reached a hub, except the files kept out of the offload on purpose.

| Case | What happens |
|---|---|
| Full log, at least one commanding hub copied it | Moved to `archive/` once every commanding hub has reported (or at activation); deleted at the first archive step after it is 7 days old |
| Full log, every commanding hub failed | Stays in `staging/`, offered again on retry or with the next mission's offload |
| Full log, bot activated or shut down before any hub copied it | Stays in `staging/`, offered with the next offload |
| Full log, a hub still copying when the bot was activated | Stays in `staging/`, archived after the next offload |
| Minimal log | Deleted at the first archive step after it is 7 days old, copied to a hub or not; never staged |
| Debug logs (`*.txt*`), `*.error`, the `data_offload_exclude` type | Never offloaded; deleted at the first archive step after they are 7 days old |
| `storm_outbox/` | Never deleted by the offload |
| Hub `bot_offload/`, `bot_minimal/` | Never deleted automatically |
| Hub `bot_offload/.rsync-partial/` | Removed when a later copy finishes the file; a partial not touched for 24 h is removed at the hub's next full offload |
| CloudHub `bot_offload/`, `bot_minimal/` | Never deleted automatically |

A bot that never completes an offload never runs an archive step, so it keeps everything, including old minimal logs, until one succeeds.

## Failure and retry

- **A hub's copy fails** (the bot can't be reached over SSH, or `rsync` fails): the hub sends `DATA_OFFLOAD_FAILED` and the bot marks that hub failed. While another commanding hub is pending or has succeeded, nothing else happens.
- **Every commanding hub failed:** the bot goes to `POST_DEPLOYMENT__FAILED` with `WARNING__MISSION__DATA_OFFLOAD_FAILED`, and leaves `staging/` in place. Data Offload in JCC then sends `RETRY_DATA_OFFLOAD`: the bot reruns the pre-offload step (adding any newer logs to `staging/`), marks that hub pending, and the hub pulls everything again.
- **A copy is interrupted:** the unfinished file waits in the hub's `bot_offload/.rsync-partial/`, never under its real name, so JDV never shows half a log. The next copy resumes it.
- **A hub's result is lost:** a hub that still sees itself listed as pending 60 s after reporting pulls again (quick, as `rsync` skips what it has) and reports again.
- **A commanding hub never reaches the bot:** it stays pending. If it is the only commanding hub, the bot stays in DataOffload. When the bot is activated for a new mission, every hub still pending counts as failed.
- **The pre-offload step fails:** the bot goes to `POST_DEPLOYMENT__FAILED` with `WARNING__MISSION__DATA_PRE_OFFLOAD_FAILED`.
- **The archive step fails:** the bot raises `WARNING__MISSION__DATA_POST_OFFLOAD_FAILED`; whatever stayed in `staging/` goes out with the next offload.

## Settings

`jaiabot_hub_manager` (its configuration is generated when it starts, by `config/gen/hub.py` from `config/templates/hub/jaiabot_hub_manager.pb.cfg.in`):

| Field | Default | Meaning |
|---|---|---|
| `data_offload_script` | `jaiahub-dataoffload.sh` | The script that copies from the bot |
| `log_staging_dir` | `<jaia_log_dir>/staging` | The bot's staging directory |
| `log_offload_dir` | `<jaia_log_dir>/bot_offload` | Where full offloads go on the hub |
| `use_localhost_for_data_offload` | `false` (set by the generator when the WiFi link is on localhost, i.e. in the simulator) | Copy from a local directory instead of over SSH |
| `data_offload_lock_wait_seconds` | 30 | How long one attempt waits for another hub's copy from the same bot |
| `reach_freshness_seconds` | 10 | How long after a successful check of a bot's SSH port this hub counts the bot as reachable, for a full offload or a minimal log sync |
| `log_minimal_dir`, `minimal_log_sync`, `cloudhub_upload` | see [Minimal log sync and CloudHub upload](page050_communications.md#minimal-log-sync-and-cloudhub-upload) | The minimal log sync (on by default, every 60 s, 250 KiB/s) and the CloudHub upload (off by default) |

`jaiabot_mission_manager` on the bot:

| Field | Default | Meaning |
|---|---|---|
| `data_preoffload_script` | `jaiabot-predataoffload.sh` | Moves closed logs into `staging/` |
| `data_postoffload_script` | `jaiabot-postdataoffload.sh` | Moves `staging/` into `archive/` and deletes old files |
| `log_dir` | `<jaia_log_dir>/bot/<bot id>` | Where the bot writes its logs |
| `log_staging_dir` | `<jaia_log_dir>/staging` | |
| `log_archive_dir` | `<jaia_log_dir>/archive` | |
| `data_offload_exclude` | `NONE` | `GOBY` or `TASKPACKET` keeps that file type out of the offload; set with the debconf question `jaiabot-embedded/data_offload_ignore_type` |

Fixed in the scripts: the 7-day retention (`jaiabot-postdataoffload.sh`); in `jaiahub-dataoffload.sh`, a 30 s wait for the bot to answer SSH, a 10 s SSH connect timeout, a 15 s `rsync` I/O timeout, and the 24 h limit for unused partial files. Which streams the minimal log keeps is set as described in [Logging](page040_logging.md).

## Troubleshooting

**Where is this log?** On the bot, look in `bot/<bot id>/` (not yet offloaded), `staging/` (waiting for a hub) and `archive/` (copied to at least one hub). On a hub, full logs are in `bot_offload/` and minimal logs in `bot_minimal/`. The file name carries the bot, the fleet and the time the log started; a minimal log and its full log share the time.

**The bot stays in DataOffload.** No commanding hub has copied the logs yet. Look at the bot's `data_offload_hub` (in the REST API's bot status, or the hub manager's debug log) to see which hubs it is waiting for, then at those hubs' `HubStatus`: `bot_offload_waiting_to_reach` means the hub can't open a connection to the bot's SSH port over the fleet WiFi (look for the bot in its `reached_bot` and at `last_reached_age`; check that the hub is on the fleet WiFi and that `ssh` to the bot's address works from it); `bot_offload_waiting_for_other_hub` means another hub is copying. The hub manager's log shows `Queuing offload for bot N` and the script's output.

**A hub didn't get the full log.** Only hubs that commanded the offload pull it. JCC offers Data Offload before the bot is recovered and again in `POST_DEPLOYMENT__FAILED`, so for both hubs to get a copy, send it from each hub before the bot enters post-deployment. Otherwise copy the files from another hub's `bot_offload/`. The minimal log reaches every hub that can reach the bot over the fleet WiFi within the 7 days.

**Is a hub copying from the bot right now?** On the bot, `flock -n /var/log/jaiabot/staging.lock true; echo $?` prints 1 while a hub holds the lock, and 0 otherwise.

**A file in `bot_offload/` looks short.** Finished files only appear under their real names. An interrupted copy is in `bot_offload/.rsync-partial/`, and the next full offload from that bot resumes it.

**The bot's disk is filling up.** The bot deletes old files only during an archive step, which needs a successful offload. Check for logs piling up in `staging/` and offload the bot.

**The bot was activated before the hubs finished.** Logs no hub copied stay in `staging/` and go out with the next offload. A hub still waiting counts as failed.
