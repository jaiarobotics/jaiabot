# Log offload and retention

*This section written by Claude*

This page answers two questions without reading the scripts: where is a given log, and when will it be deleted? It covers the bot's full log, which hubs copy at the end of a mission (the full offload), and the minimal log, which hubs copy over the fleet WiFi whenever they can reach the bot (see [Logging](page040_logging.md) for what each log holds).

In short:

- A bot keeps a full log until at least one hub has copied it, and deletes it 7 days after it was last written, at the first archive step after that.
- Only the hubs that commanded the offload copy the full log, one at a time. An offload commanded from the CloudHub is handed to the one field hub that most recently reached the bot.
- An offload commanded from the CloudHub also has every field hub the CloudHub can reach upload what the CloudHub lacks of its logs, whether or not the CloudHub upload is turned on.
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
| Hub | `cloudhub_catch_up_hub<hub id>.txt` | What this hub still owes the CloudHub of a catch-up; absent when nothing is owed |
| Hub | `hub/<hub id>/` | The hub's own logs (not part of the offload) |
| CloudHub | `bot_minimal/` | Where hubs upload minimal logs (local disk): new data until it moves to S3, then a placeholder for each log that takes no space |
| CloudHub | `bot_offload/` | Full logs and every other file of the hubs' `bot_offload/`, uploaded the same way (the fleet's S3 data bucket) |
| CloudHub | `bot_offload/bot_minimal/` | Minimal logs, moved there from `bot_minimal/` (the same S3 bucket, under `bot_minimal/`) |
| CloudHub | `.cloudhub_upload/hub<hub id>/` | Each hub's unfinished uploads to `bot_offload/`, out of sight until whole; removed once 7 days old |

## The life of a log

![](../figures/log-offload-life.png)

(The figure is built from `src/doc/figures/log-offload-life.dot` with Graphviz; the command is in that file.)

1. **Written.** `goby_logger` writes the full log and the minimal log side by side in `bot/<bot id>/` while the bot is on a mission.
2. **Staged.** An operator sends the offload command from a hub's JCC, or the CloudHub's (see [Offload from the CloudHub](#offload-from-the-cloudhub)): Data Offload, which sends `RECOVERED` (or `RETRY_DATA_OFFLOAD` from `POST_DEPLOYMENT__FAILED`). The bot enters `PostDeployment::DataOffload`, closes its log and runs `jaiabot-predataoffload.sh`, which moves every closed file from `bot/<bot id>/` into `staging/`, except the minimal log, debug logs (`*.txt*`), `*.error` files, the type excluded by `data_offload_exclude`, and `storm_outbox/`.
3. **Copied.** Each hub that commanded the offload pulls `staging/` into its `bot_offload/` with `jaiahub-dataoffload.sh` (`rsync` over SSH, compressed with `-z --zl=1`), one hub at a time. The bot leaves DataOffload for `PostDeployment::Idle` as soon as the first hub succeeds.
4. **Archived.** Once every hub that commanded the offload has reported success or failure, or when the bot is activated for a new mission, and if at least one of those hubs succeeded, the bot runs `jaiabot-postdataoffload.sh`. It moves `staging/` into `archive/`, then deletes files older than 7 days (see below). Until then `staging/` is left alone.
5. **Deleted.** A file in `archive/` is deleted at a later archive step, once it is 7 days old.

The minimal log follows its own path: while the bot is on the fleet WiFi, every hub that can reach it there copies `minimal/` into its own `bot_minimal/` with `rsync --append-verify`, including the log still being written. A hub with the CloudHub upload turned on passes its `bot_minimal/` and `bot_offload/` on to the CloudHub. Both are described in [Minimal log sync and CloudHub upload](page050_communications.md#minimal-log-sync-and-cloudhub-upload). An offload commanded from the CloudHub has every hub do the same once, whether or not the upload is turned on (the catch-up, below).

Copying and moving never change a file's modification time, on the bot or on a hub, so the 7 days always count from when the bot last wrote the file.

## Which hubs pull

Only the hubs that commanded the offload copy the full log. A hub that merely hears the bot enter DataOffload does nothing.

- Every `RECOVERED` and `RETRY_DATA_OFFLOAD` command carries `from_hub_id`, the hub whose operator sent it (for the CloudHub's operator, the field hub it handed the offload to). A hub that relays another hub's command keeps that ID, so the bot knows who asked even when the command reached it by another hub's radio.
- From the moment it enters post-deployment, the bot keeps the set of hubs that have commanded an offload, and each hub's result: pending, succeeded or failed. It reports them in `BotStatus.data_offload_hub`, pending hubs first.
- A hub queues a pull when the bot lists it as pending and this hub can reach the bot: a TCP connection from this hub to the bot's SSH port (22) at its address on the fleet WiFi succeeded within the last `reach_freshness_seconds`. A hub that can't reach the bot waits, checking about every 2 s; `HubStatus.bot_offload_waiting_to_reach` lists those bots. It pulls as soon as a check succeeds.
- This works whatever the fleet's `jaia_comms_mode` is: an XBee-only fleet offloads just as one with the WiFi link does, since the copy always goes over SSH on the fleet WiFi. Where the WiFi link (`LINK_WIFI`) is configured, a status the hub hears from the bot over it starts a check at once, so the pull starts within about a second; it is never required.
- A hub that commands again while the logs are still staged is offered all of `staging/` again; `rsync` skips the files it already has whole. Once the logs are archived, a new command has nothing to offer, and the bot ignores it.

### Reaching a bot

Each hub checks every bot it knows about every 10 s, and more often (about every 2 s) a bot with work waiting on this hub: a pull the bot lists this hub as pending for, or a minimal log sync that is due. A check opens a TCP connection to the bot's SSH port with a 1 s timeout and closes it at once; the checks run off the hub manager's main thread. In simulation (`use_localhost_for_data_offload`) every bot counts as reachable, with no checks.

`HubStatus.reached_bot` lists every bot this hub has reached since its hub manager started (the 30 most recently reached, if more), each with `last_reached_age`, the seconds since its last successful check (up to a day; longer is sent as 86400). The hub can reach a bot now when that age is at most its `reach_freshness_seconds`. The list travels to the other hubs with the hub's status, so each hub can see which hubs reach which bots.

### One copy at a time

A hub copies only while holding `staging.lock` on the bot. The lock is taken by the `rsync` at the bot's end, so it is freed as soon as that `rsync` exits, or times out after 15 s without data if the hub disappears. A second hub that finds the lock taken waits up to `data_offload_lock_wait_seconds`, then ends the attempt without reporting anything to the bot and tries again at the bot's next status. While it waits, `HubStatus.bot_offload_waiting_for_other_hub` lists the bot. No hub-to-hub link is needed.

The archive step takes the same lock without waiting. If a hub is still copying when the bot is activated for a new mission, the bot leaves `staging/` in place and archives it after the next offload.

## Offload from the CloudHub

The CloudHub can't reach a bot to pull its logs: it hears the bots only through the field hubs. So when its operator sends Data Offload (from the CloudHub's JCC or REST API), its hub manager hands the command to one field hub, and every field hub then brings the CloudHub up to date.

### Which hub pulls

- The CloudHub's hub manager keeps the latest `HubStatus` it has received from each other hub, and with it `reached_bot` (see [Reaching a bot](#reaching-a-bot)). For each bot, a hub last reached it at the time that status arrived, less its `last_reached_age`.
- It picks the hub that reached the bot most recently, however long ago; between hubs that reached it in the same second, the lowest hub ID. It sends `RECOVERED` (or `RETRY_DATA_OFFLOAD`) with `from_hub_id` set to that hub, not to the CloudHub's own ID, and relays it to the field hubs as usual. They keep the ID, so the bot lists that one hub as commanding, and that hub pulls as described in [Which hubs pull](#which-hubs-pull). Exactly one hub pulls.
- **No field hub has ever reached the bot:** the command is refused. The CloudHub's REST API answers with `API_ERROR__INVALID_TARGET` and `no hub can reach bot N` (JCC shows it as "Could not send ..."), and sends nothing for that bot; for a command to several bots, the others are sent and `command_result.details` names the refused ones. The hub manager checks again for itself, as the REST API's view can be a few seconds old: it logs a warning, sends nothing, and records the refusal.
- On the CloudHub, the REST API sends `RECOVERED` and `RETRY_DATA_OFFLOAD` only through the CloudHub's own portal, even when it is also connected to a field hub's portal, as a field hub sent the command directly would enrol itself as well.
- The CloudHub's `HubStatus.cloudhub_hand_off` lists, for each bot, its operator's latest offload command: `hub_id`, the hub it was handed to (absent if refused), and `time`. This stays on the CloudHub; it is not sent hub to hub.
- **Sending it again** picks afresh, from what the CloudHub knows then. A hub that commands again while the logs are still staged is offered them again, as for any offload.

### The catch-up

Every field hub that receives the CloudHub's offload command over hub-to-hub, whether or not it was chosen, owes the CloudHub a catch-up: everything in its `bot_offload/` and `bot_minimal/` that the CloudHub doesn't have whole. It uploads with `jaiahub-dataoffload-cloudhub.sh` to the same places as the CloudHub upload ([CloudHub upload](page050_communications.md#cloudhub-upload)), with the same exclusions (hidden files and `.h5` conversions), bandwidth limit and time limit, so `rsync` works out what is missing and a hub that already uploaded sends little.

- **It runs whether or not `cloudhub_upload.enabled` is set.** The operator asked for the logs on the CloudHub.
- **One at a time:** commands for several bots before the catch-up starts share one catch-up. One that arrives while it runs adds one more pass after it.
- **Order:** on the chosen hub, the logs its pull of that bot delivered go first (pass 1): the files the pull created or changed in `bot_offload/`, from a listing before and after it. Then the rest, `bot_minimal/` then `bot_offload/` (pass 2). The chosen hub starts pass 2 while it waits for its pull, so its uplink isn't idle; the pull stops it, pass 1 goes as soon as the pull succeeds, and pass 2 then starts again. Other hubs run pass 2 alone.
- **Measured first:** each pass first runs `rsync --dry-run --stats` against the CloudHub to find how many bytes it has to send, then uploads. An upload stopped by its time limit or by a full offload is measured again before it carries on.
- **Priority:** a full offload (the pull) always goes first and stops a running catch-up step. Then the minimal syncs from bots, then the catch-up, ahead of the CloudHub upload's own minimal and full log uploads.
- **Failure:** a hub that can't reach the CloudHub (no CloudHub address in its fleet, or SSH to it fails) reports the catch-up `FAILED` with the reason and tries again every `cloudhub_upload.retry_interval_seconds`.
- **Restarts:** the hub keeps what it still owes in `cloudhub_catch_up_state_file` (`<jaia_log_dir>/cloudhub_catch_up_hub<hub id>.txt`): that a pass 2 is owed, the bots whose pull it is waiting for, and the files of pass 1. After a restart it starts the pass it was in again. The file is removed once a pass finishes with nothing left to send.
- **Waiting for a pull:** the chosen hub waits for its pull of the bot until the pull reports (succeeded or failed), until the bot no longer lists this hub as pending 10 minutes after the command, or for a day at most.

Each field hub reports its catch-up in `HubStatus.cloudhub_catch_up`, which reaches the CloudHub with the hub's status: `state` (`QUEUED`, `MEASURING`, `UPLOADING`, `DONE`, or `FAILED` while it waits to retry), `megabytes_left` as last measured (whole files counted, so a growing minimal log counts in full), `megabytes_sent` since the CloudHub asked, and `failure_reason`. It is absent on a hub that has had no catch-up since its hub manager started.

The CloudHub's copy ends up in the fleet's S3 data bucket: full logs in `bot_offload/`, minimal logs in `bot_offload/bot_minimal/` (see [Minimal logs on the CloudHub](#minimal-logs-on-the-cloudhub)), where the CloudHub's JDV reads them. The bot is not involved: it leaves DataOffload and archives its logs as soon as the chosen hub has them, as for any offload.

### Minimal logs on the CloudHub

*This section written by Claude*

Hubs upload minimal logs to the CloudHub's own disk, `bot_minimal/`, appending to each log as it grows. The CloudHub's disk must not fill up, and the S3 mount (s3fs) rewrites a whole file whenever it changes, so the logs don't grow in S3 directly. Instead, `jaiabot_cloudhub_minimal_to_s3` (`jaia-cloudhub-minimal-to-s3.sh`, a service that runs only on the CloudHub) checks `bot_minimal/` every 5 minutes. A log that no hub has written to for 10 minutes is moved to S3:

1. Whatever the log has beyond the end of its S3 copy is added to that copy in `bot_offload/bot_minimal/`. s3fs uploads the whole copy when the file is closed, so JDV never sees half a log. The CloudHub may not delete or rename anything in S3, so the copy is written in place, and kept on the CloudHub's disk until S3 holds all of it.
2. The log in `bot_minimal/` becomes a placeholder: a sparse file of the same size, which takes no space on disk. When the log grows again, `rsync --append` on the hub sees the placeholder's size and sends only what S3 lacks.

A shorter copy never replaces a longer one in S3. Nothing moves while the bucket isn't mounted. The first time it runs, the service makes a placeholder for every minimal log already in S3, so after a CloudHub is rebuilt on the same bucket the hubs don't send them again. On the CloudHub's disk, minimal logs take only the space of what arrived in the last 10 to 15 minutes.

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
| CloudHub `bot_offload/` (S3), including `bot_offload/bot_minimal/` | Never deleted automatically |
| CloudHub `bot_minimal/` | Each log's data is removed once it has moved to S3, about 10 to 15 minutes after the last upload to it; a placeholder that takes no space stays |
| CloudHub `.cloudhub_upload/hub<hub id>/` | Unfinished uploads not touched for 7 days are removed at that hub's next upload |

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
| `log_minimal_dir`, `minimal_log_sync`, `cloudhub_upload` | see [Minimal log sync and CloudHub upload](page050_communications.md#minimal-log-sync-and-cloudhub-upload) | The minimal log sync (on by default, every 60 s, 250 KiB/s) and the CloudHub upload (off by default). The catch-up uses `cloudhub_upload`'s script, bandwidth and time limits, retry interval and CloudHub directories, even with `enabled: false` |
| `cloudhub_catch_up_state_file` | `<jaia_log_dir>/cloudhub_catch_up_hub<hub id>.txt` (set by the generator) | What this hub still owes the CloudHub of a catch-up |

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

**Where is this log?** On the bot, look in `bot/<bot id>/` (not yet offloaded), `staging/` (waiting for a hub) and `archive/` (copied to at least one hub). On a hub, full logs are in `bot_offload/` and minimal logs in `bot_minimal/`. On the CloudHub, both are in S3: full logs in `bot_offload/`, minimal logs in `bot_offload/bot_minimal/` (a minimal log uploaded in the last few minutes may still be only in `bot_minimal/`). The file name carries the bot, the fleet and the time the log started; a minimal log and its full log share the time.

**The bot stays in DataOffload.** No commanding hub has copied the logs yet. Look at the bot's `data_offload_hub` (in the REST API's bot status, or the hub manager's debug log) to see which hubs it is waiting for, then at those hubs' `HubStatus`: `bot_offload_waiting_to_reach` means the hub can't open a connection to the bot's SSH port over the fleet WiFi (look for the bot in its `reached_bot` and at `last_reached_age`; check that the hub is on the fleet WiFi and that `ssh` to the bot's address works from it); `bot_offload_waiting_for_other_hub` means another hub is copying. The hub manager's log shows `Queuing offload for bot N` and the script's output.

**The CloudHub refuses Data Offload with "no hub can reach bot N".** No field hub has reached the bot since its hub manager started, as far as the CloudHub has heard: look at the field hubs' `reached_bot` in the CloudHub's REST API status. Check that the hubs are on hub-to-hub with the CloudHub and on the fleet WiFi with the bot, then send it again, or send it from a field hub's JCC.

**Which hub did the CloudHub hand the offload to?** Its `HubStatus.cloudhub_hand_off` names the hub for each bot, and its hub manager's log says `Handing RECOVERED for bot N to hub M`.

**The logs haven't reached the CloudHub.** Look at each field hub's `cloudhub_catch_up` in the CloudHub's REST API status: `megabytes_left` and `megabytes_sent` show progress at the upload's bandwidth limit (100 KiB/s by default, about 350 MB an hour); `FAILED` gives the reason, most often that the hub can't reach the CloudHub over SSH on the CloudHub VPN. A hub that isn't listed never received the command. The hub manager's `log_transfer` log group shows each step.

**A hub didn't get the full log.** Only hubs that commanded the offload pull it. JCC offers Data Offload before the bot is recovered and again in `POST_DEPLOYMENT__FAILED`, so for both hubs to get a copy, send it from each hub before the bot enters post-deployment. Otherwise copy the files from another hub's `bot_offload/`. The minimal log reaches every hub that can reach the bot over the fleet WiFi within the 7 days.

**Is a hub copying from the bot right now?** On the bot, `flock -n /var/log/jaiabot/staging.lock true; echo $?` prints 1 while a hub holds the lock, and 0 otherwise.

**A file in `bot_offload/` looks short.** Finished files only appear under their real names. An interrupted copy is in `bot_offload/.rsync-partial/`, and the next full offload from that bot resumes it.

**The bot's disk is filling up.** The bot deletes old files only during an archive step, which needs a successful offload. Check for logs piling up in `staging/` and offload the bot.

**The bot was activated before the hubs finished.** Logs no hub copied stay in `staging/` and go out with the next offload. A hub still waiting counts as failed.
