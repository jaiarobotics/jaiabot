# Communications

The Jaia bots and hubs communicate using several types of wireless radio:

- 802.11 Wifi (Internet Protocol): "WIFI"
- XBee radio (XBP9X-DMUS-001 or XBP9B-DMSTB002): "XBEE"
- Iridium satellite Short Burst Data (SBD): "IRIDIUM"
- Wireguard CloudHub VPN (Internet Protocol): "HUB2HUB" [for communication between the hubs only]

These comms links can be visualized as:

![](../figures/multihub-layout.png)

Not all fleets will have all communications links. The minimum for a functioning system is currently:
- Physical hub with XBee or
- CloudHub with Iridium


Depending on the fleet hardware configuration and deployment needs, one or more of these links can be enabled to be used simultaneously for operational communications (BotStatus, Command, etc.). For data offload, only the WIFI link is used.

*This section written by Claude*

Data offload and the minimal log sync copy files with `rsync` over SSH to the bot's address on the fleet WiFi network, whatever the fleet's `jaia_comms_mode` is: an XBee-only fleet offloads and syncs as well as one with the WiFi link. The WiFi link (`LINK_WIFI`) only speeds up the start of a copy (see [Log offload and retention](page042_log_offload.md#reaching-a-bot)).

Bot to Hub communications (and vice-versa) is based on the [intervehicle layer](https://goby.software/3.0/md_doc210_transporter.html#autotoc_md57) of the Goby3 middleware. This is a publish/subscribe model, with explicit messages sent to initiate actual communications over the radio link  (subscription forwarding).

Each physical radio is interfaced with using a driver implemented from `goby::acomms::ModemDriverBase`:

- The XBee driver is in the `jaiabot` repository in the `src/lib/comms/xbee` directory
- The UDPDriver is forked (to provide multi-hub support) from Goby3 is used to use for Wifi communications and is in the `jaiabot` repository in the `src/lib/comms/wifi` directory. 
- The Iridium drivers (DRIVER_IRIDIUM and DRIVER_IRIDIUM_SHORE) from Goby3 are used for Iridium.

Data offload is not sent via Goby3 but rather  uses `rsync` over SSH.

## XBee

The XBee radios (Digi XBee-PRO 900HP S3B Radio) have two operating modes. They can act as wireless serial ports in their default "transparent" mode, or they can act as packet-based radios in their "API" mode. The Jaia XBee driver uses the radios in the "API" mode which uses a combination of AT commands (Hayes radio) and Digi API (binary) commands over serial.

See this document for documentation on the XBee radio and its software interface:

- <https://www.digi.com/resources/documentation/Digidocs/90002173>

### Software components

The XBee driver is comprised of two main components:

- `jaiabot::comms::XBeeDriver` which implements `goby::acomms::ModemDriverBase`
- `jaiabot::comms::XBeeDevice` which talks directly to the serial device and XBee radio. Each `XBeeDriver` contains an `XBeeDevice`.

### XBeeDriver Configuration

The XBee driver takes the following configuration (within `gobyd`'s configuration) as an extension to the `goby.acomms.protobuf.DriverConfig` Protobuf message (see `jaiabot/src/lib/messages/xbee_extensions.proto`):

```
   driver_cfg {
      driver_name: "xbee_driver" # fixed
      serial_port: "/dev/xbee" # set to Xbee serial port
      serial_baud: 9600
      modem_id: N # the current modem id
      ...
      [xbee.protobuf.config] {  #  (optional)
        network_id: 7  # Network ID for this fleet (must match 
                       # other peers in fleet): sets Xbee 
                       # ATID=network_id (optional) (default=7)
        test_comms: false  # If true, enables testing 
                           # functionality and diagnostics 
                           # (optional) (default=false)
        xbee_info_location: "/etc/jaiabot/xbee_info.pb.cfg"  
                                              # Location to write 
                                              # a file with serial 
                                              # number and node id 
                                              # to be used by 
                                              # jaiabot_metadata 
                                              # (optional) 
                                              # (default="/etc/jaiab
                                              # ot/xbee_info.pb.cfg"
                                              # )
        hub_id:   # If this node is a hub, set its hub_id here. 
                  # (optional)
        use_xbee_encryption: false # This is used to determine if we should enable AES-128 encryption.
                                   # If true, then all systems will need to use encryption.
                                   # Advanced Encryption Standard (AES-128)
                                   # (optional) (default=false)
        xbee_encryption_password: "" # This is used for the encryption password. 
                                     # Password is a 128 bit value (16 bytes)
                                     # (optional) (default = "") 
      }
    }
```


The `encryption` settings must match for the fleet.

An example configuration for hub 1 in a two bot/two hub fleet is:

```
    driver { 
        driver_name: "xbee_driver"
        serial_port: "/dev/xbee"
        serial_baud: 9600
        modem_id: 1
        [xbee.protobuf.config] {
            network_id: 0
            hub_id: 1
            use_xbee_encryption: false 
            xbee_encryption_password: "" 
        }
    }
```

and for bot 0 in the same fleet:

```
    driver { 
        driver_name: "xbee_driver"
        serial_port: "/dev/xbee"
        serial_baud: 9600
        modem_id: 2
        [xbee.protobuf.config] {
            network_id: 0
            use_xbee_encryption: false 
            xbee_encryption_password: "" 
        }
    }
```

### XBeeDriver Wire protocol

The XBeeDriver converts the required parts of `goby::acomms::protobuf::ModemTransmission` (with a single data frame, max_frame_size = 1) into the `xbee::protobuf::XBeePacket` Protobuf/DCCL message and encodes it using [DCCL](https://libdccl.org) (but removes the 2 ID bytes as these are unnecessary as the XBeePacket is the only message sent on the XBee link). This resulting encoded DCCL message (minus the first 2 bytes) is sent as the payload of the XBee API Transmit Request (0x10) message. 

ACKS are implemented by sending an XBeePacket with `type = ACK` set and the appropriate `acked_frame` for the frame being acked.

`XBeePacket` is defined in `jaiabot/src/lib/comms/xbee/xbee.proto`. The XBee radios have a packet payload size of 256 bytes. With the required header items from `ModemTransmission`, the XBeeDriver can currently support DCCL message payloads up to 250 bytes (max_frame_size = 250).

## Multiple hub support

Jaia fleets can support multiple hubs within a fleet (either physical Hubs or a CloudHub). For physical hubs, this is managed using the *same* physical XBee serial ID for all hubs, and the same Goby modem_id.

The single modem id `1` is used for all hubs. Thus, within a given subfleet, modem id `1` is always the hub, and modem ids `2` to `N+2` are used for all the bots 0 to N.

The following sequence diagram illustrates this process by using the example of hub0 and hub1 being used together in the same fleet. hub1 is turned on (or the bots come into range of hub1) at some later time.

The bots will re-subscribe regularly (currently every 60 seconds on XBee), which ensures that a Hub that is present later (or reboots) will always get the subscriptions after no more time has passed than the re-subscription interval.

![Multi Hub Sequence Diagram](../figures/multihub-sequence.png)


### Hub2Hub Comms

The HUB2HUB link provides UDP messaging between hubs using the CloudHub VPN. This uses the same Goby intervehicle comms as the Bot/Hub communication, and uses the same driver as the WIFI link.

Each hub subscribes to all the other hubs defined in the `/etc/jaiabot/inventory.yml`, and resubscribes regularly in the event of a hub reboot or later power-on of a hub.

*This section written by Claude*

Five message types use this link. Goby keeps a queue for each message type, and `jaiabot_hub_manager`'s config sets each queue for what it carries:

| Message | Carries | Queue | Settings |
| --- | --- | --- | --- |
| `jaiabot::protobuf::Hub2HubCommand` | commands, mission fragments and command results | `hub2hub_command_buffer` | acked, in order, expires after 60 s like the bots' own commands; the largest share of the link |
| `jaiabot::protobuf::Hub2HubStatus` | bot status relays and hub statuses | `hub2hub_status_buffer` | sent once without acks, newest first, expires after 30 s |
| `jaiabot::protobuf::Hub2HubActiveMissionSummary`, `jaiabot::protobuf::Hub2HubActiveMission` | each bot's active mission, for hubs catching up (see [Active missions](#active-missions) below) | `hub2hub_active_mission_buffer` | acked, in order, expires after 60 s |
| `jaiabot::protobuf::Hub2HubTaskPacket` | task packets | `hub2hub_task_packet_buffer` | acked, newest first, up to 1000 kept for 6 h; the smallest share of the link |

`Hub2HubCommand`, `Hub2HubStatus` and `Hub2HubTaskPacket` each carry `time`, when the originating hub relayed them, so the receiving hub's log shows how long each took to arrive.

A queue's share of the link, when several have data, is its `value_base / ttl`. A hub sends these settings to the hub it subscribes to in Goby's DCCL `Subscription`, so `value_base` must be a whole number from 1 to 1000.

CloudHub gets radio task packets, and local hubs Iridium ones, only through hub2hub, so task packets have a queue that keeps them through an internet outage of several hours. Statuses go without acks, since a newer one soon replaces any that's lost, so an unreachable hub costs one send per status. Their queue sends a backlog newest first, so a hub drops a relayed bot or hub status older than the newest it has from that bot or hub. A status older by more than twice the queue's TTL can't be from a backlog: the sender's clock went back, so the hub accepts it and compares later statuses with it.

The `Hub2HubStatus` message carries one of:

- **`bot_status`**: A `BotStatus` received by the originating hub from a given bot in range, with `bot_link` set to the link it came over.
- **`hub_status`**: A `HubStatus` published by the originating hub on each loop iteration, so all hubs in the fleet can track the status of every other hub.

The `Hub2HubTaskPacket` message carries a `TaskPacket` received by the originating hub from a given bot in range, with `bot_link` set to the link it came over.

The `Hub2HubCommand` message carries one of the following payloads:

- **`command_for_bot`**: A `Command` sent by JCC connected to the originating hub. This allows hubs that are in range of the target bot to relay the command. Only locally-originated commands are forwarded (i.e., commands received from other hubs via `Hub2HubCommand` are not re-forwarded to avoid message loops).

  *This section written by Claude*

  The relayed command carries the time the originating hub sent it with, after any adjustment to keep command times unique. A mission with more than 10 waypoints is relayed as the same `MISSION_PLAN_FRAGMENT`s the originating hub sends the bot, because one `Command` holds at most 10 goals. DCCL omits `MissionPlan.mission_name`, so the name travels in `Hub2HubCommand.mission_name`.
- **`command_comms_result`**: A `CommandCommsResult` generated by the originating hub when it receives an acknowledgement or expiry for a command it sent to a bot. This allows JCC on other hubs to see the delivery status of commands they originated.

  *This section written by Claude*

  The relayed result names its command by bot ID, time and type only. It leaves out the command's plan or other data, as DCCL would cut a mission to the 10 goals one `Command` holds.

#### Data flow

*This section written by Claude*

All hub2hub processing takes place in `jaiabot_hub_manager`. When it receives a message from another hub via the HUB2HUB intervehicle link, it dispatches on the payload type: `handle_hub2hub_status()` for a `Hub2HubStatus`, `handle_hub2hub_task_packet()` for a `Hub2HubTaskPacket`, and `handle_hub2hub_command()` for a `Hub2HubCommand`:

- **`bot_status`**: Calls `handle_bot_nav()` (with `from_other_hub=true`), which publishes the status on the interprocess `bot_status` group. `jaiabot_web_portal` receives it via its normal `bot_status` subscription and forwards it to JCC.
- **`task_packet`**: Calls `handle_task_packet()` (with `from_other_hub=true`), which publishes the packet on the interprocess `task_packet` group. `jaiabot_web_portal` receives it via its normal `task_packet` subscription and forwards it to JCC.

*This section written by Claude*

- **`command_for_bot`**: Restores the mission name, and reassembles fragments into the full `MISSION_PLAN`. It then calls `handle_command()` (with `from_other_hub=true`), which relays the command to the bot if it is in range without changing its time, and publishes the command on the interprocess `remote_hub_command` group (with `from_hub_id` set). `jaiabot_web_portal` subscribes to `remote_hub_command` and notifies JCC clients via the `remote_command` field in `PortalToClientMessage`. The `from_other_hub=true` flag prevents the relayed command from being re-forwarded over Hub2HubCommand, avoiding message loops.
- **`command_comms_result`**: Publishes the result on the interprocess `hub_command_result` group. `jaiabot_web_portal` receives it via its normal `hub_command_result` subscription and forwards it to JCC.
- **`hub_status`**: Publishes the status on the interprocess `hub_status` group. `jaiabot_web_portal` receives it via its normal `hub_status` subscription and forwards it to JCC.

*This section written by Claude*

The REST API treats a `remote_command` as another hub's operator taking control. It sets `controlling_client_id` to `hubN`, where N is the `from_hub_id`, so each JCC on this hub shows Take Control. It skips the commands a hub sends by itself (`DATA_OFFLOAD_COMPLETE` and `DATA_OFFLOAD_FAILED`), and commands from a hub whose own portal it is connected to, since those came from its own clients. Taking control without sending a command is not relayed between hubs.


#### Active missions

*This section written by Claude*

Every hub keeps the last `MISSION_PLAN` sent to each bot, whether a client on this hub sent it or it arrived from another hub. A newer command time replaces an older one, so a late or repeated copy can't bring back an old mission. `jaiabot_hub_manager` keeps the missions in memory only: a restarted hub starts with none and gets them back from the other hubs that are running. It publishes them to `jaiabot_web_portal` on the interprocess `active_mission_plans` group whenever they change. A `jaiabot_web_portal` that starts after `jaiabot_hub_manager` asks for them with a `QueryActiveMissionPlans` on `active_mission_plans_query`. `jaiabot_web_portal` passes each set on to the REST API in full, which replaces the missions it holds, so a change shows without waiting for the bot's next status. The REST API returns them as `active_mission_plans`, and JCC draws each one as the bot's ghost mission. JCC hides a bot's ghost while the bot reports it has no mission: `PRE_DEPLOYMENT__*` (not yet deployed, or rebooted), `IN_MISSION__UNDERWAY__RECOVERY__STOPPED`, or `POST_DEPLOYMENT__*`. The hub keeps the mission until a new one is sent, so a REST API client that only wants missions bots are running should check `mission_state` too.

Live changes reach other hubs with the `command_for_bot` relay. A hub that starts later, restarts or missed a relay catches up like this:
1. When another hub subscribes, a hub sends a `Hub2HubActiveMissionSummary`: the bot ID and command time of each mission it holds. It sends at most one summary every 30 s, however many hubs subscribe.
2. A hub that receives a summary replies with a `Hub2HubActiveMission` for each mission the summary lacks or holds an older command time for. A mission with more than 10 waypoints goes as fragments, which the receiver reassembles.
3. When hubs agree, catch-up costs one summary a minute, since hubs resubscribe every 60 s.

Both messages carry the command time in their own field. `Command.time` decodes correctly only within 12 hours of the receiver's clock, and a stored mission can be days old.

A hub ignores another hub's mission whose command time is more than an hour ahead of its own clock. Hub clocks are assumed to be roughly in sync: a hub keeps its own command times later than every mission it has stored, so a hub whose clock runs ahead, by up to an hour, pushes the other hubs' command times forward with it.

## Iridium

Iridium satellite communications provides global coverage using the Short Burst Data (SBD) message protocol. While this provides the convenience of fully remote and over-the-horizon operations, it introduces some additional complexity for setup.

Iridium SBD is inherently asymmetric: The bots are equipped with a modem (Iridium 9603) that is referred to by Iridium as an "ISU" (Iridium Subscriber Unit). This device uses a Hayes-type protocol (AT messages) over serial and is managed by the Goby3 DRIVER_IRIDIUM driver.

The hub is virtualized (CloudHub: see [Cloud Computing](page056_cloud.md)) and runs effectively a TCP client/server pair for inbound/outbound communications using Iridium's "DirectIP" protocol from to and from their servers. This is a binary protocol unrelated to the Hayes protocol on the bot side and is managed by the Goby3 DRIVER_IRIDIUM_SHORE driver.

Some more terminology:

- Mobile Terminated (MT): Messages from the hub to the bot
- Mobile Originated (MO): Messages from the bot to the hub
- International Mobile Equipment Identity (IMEI): a unique 15-digit serial number assigned to every mobile phone (included Iridium ISUs). This is used to address messages to bots (MT) and identify the source of messages from a bot (MO). 

### Message routing and multiplexing

For security (by not directly exposing ports on Cloudhub) and as Iridium charges for each IP address provisioned to send MT messages, we have chosen to multiplex our SBD messages through a separate AWS server (iridium.jaia.tech / 182.30.43.121, in AWS GovCloud).

The figure below diagrams the flow for messages between the bots and hubs using this intermediate server, as well as Iridium's servers.

![Iridium Multiplexing layout](../figures/iridium-server.png)

Communication between the Cloudhub and iridium.jaia.tech happens within the Cloudhub (Wireguard) VPN, where iridium.jaia.tech is assigned the address of hub25 (and Cloudhub is hub30 as usual). 


### Simulation

*This section written by Claude*

When `jaia_comms_mode` includes `iridium`, the simulator launches stand-ins for the modem and for Iridium's servers from `config/launch/simulation/iridium/`, using [virtual_iridium](https://github.com/tsaubergine/virtual_iridium):

- Each bot runs `Iridium9602.py`, which answers DRIVER_IRIDIUM's AT commands on `/tmp/iridium<bot id>`. It sends MO messages over DirectIP to the hub's DRIVER_IRIDIUM_SHORE on port 11800 and receives MT messages on port 10800 + bot id. A simulated bot's IMEI is its bot id, zero-padded to 15 digits.
- The hub runs `iridium_mt_forward_server.py` in place of iridium.jaia.tech. It listens on port 10800 and forwards each MT message to the bot with that IMEI (bots 1 to 5).

To simulate Iridium, add `i` to the comms argument of `generate_all_launch.sh`, for example `./generate_all_launch.sh 1 10 i` for Iridium only or `wi` for WiFi and Iridium. The Docker simulator takes the same letters in `JAIA_SIM_COMMS`. Any `jaia_iridium_sim_args` (`JAIA_SIM_IRIDIUM_ARGS` in Docker) are passed to each `Iridium9602.py`; for example, `--sbdix_failure_rate 0.2` fails a fifth of SBD sessions, and `--csq 1` reports a signal below the driver's default `sbd_min_signal_strength` of 2.

## Fleet DNS

*This section written by Claude*

Every hub runs a DNS server (`dnsmasq`, as the `jaiabot_dns` service) that resolves the names of all the bots and hubs in its fleet, so that neither operators nor tooling need to look up an address from the `jaia ip` scheme:

```
jaia@hub1-fleet2:~$ ssh bot3
jaia@hub1-fleet2:~$ rsync bot3:/var/log/jaiabot/ .
jaia@hub1-fleet2:~$ ping hub0
```

Each node answers to four names, for example bot 3 of fleet 2 (`10.23.2.103`):

| Name | Notes |
|------|-------|
| `bot3` | the short name, without the fleet |
| `bot3.jaia` | the same name in the fleet DNS domain |
| `bot3-fleet2` | the machine's actual hostname |
| `bot3-fleet2.jaia` | |

In addition, `hub` resolves to whichever hub answered the query, which is the name the Apache virtual host serving the JCC uses (so http://hub/ reaches the JCC of the hub you are using), and `cloudhub` is an alias for `hub30`.

Names are served for the whole of the addressing scheme - every bot and hub id it allows on the fleet WLAN (`jaia admin bounds`), plus the CloudHub on the CloudHub VPN - rather than for the nodes listed in `/etc/jaiabot/inventory.yml`. Adding a bot to a fleet therefore requires no change on the hub, and a name can never resolve to something other than what `jaia ip` reports. The reverse (`10.23.2.103` to `bot3.jaia`) is served as well.

Anything that is not a fleet name is forwarded to the upstream nameservers the hub itself uses, so the hub's DNS can be the only one a client needs. A name in the `.jaia` domain that is not a fleet name is answered `NXDOMAIN` rather than forwarded.

### Configuration

`jaia-update-dns.sh` generates `/etc/jaiabot/dnsmasq.conf` and `/etc/jaiabot/dns-hosts` from the fleet id, and points the hub's own `/etc/resolv.conf` at `127.0.0.1` (keeping the upstream nameservers as fallbacks, so the hub still resolves public names if `dnsmasq` is stopped). It runs from the `jaiabot-embedded` postinst and again before `dnsmasq` starts, so a change of fleet id takes effect on the next reboot.

The DNS domain is `jaia`; set `jaia_network_dns_domain` in `/etc/jaiabot/network.env` to use a different one. `.local` is deliberately not used, as it is reserved for multicast DNS (RFC 6762).

Only a physical hub of a runtime fleet serves DNS. Bots do not run a DNS server, a fleet in simulation mode does not (several simulated hubs typically share one machine, and so one port 53), and neither does the CloudHub, which is reachable from the public internet where an open resolver is a liability.

### Using the fleet DNS from another machine

The bots and any laptop on the fleet WiFi keep resolving through their own nameservers by default: a hub that is powered off should not be able to take name resolution with it. To use a hub's DNS from another machine, add it as that machine's first nameserver, for example on a bot:

```
jaia@bot3-fleet2:~$ sudo sed -i "1i nameserver $(jaia ip h1)" /etc/resolv.conf
```

The fleet WiFi firewall rules allow this; the rules for any other network do not (see `jaia-update-ufw-rules.sh`), so the DNS server is not reachable when a hub is connected to a network other than its fleet's.

## Minimal log sync and CloudHub upload

*This section written by Claude*

Besides the full offload at the end of a mission, each hub copies every bot's minimal log (see [Logging](page040_logging.md)) over the fleet WiFi by itself, whenever it can reach the bot there, and can pass its logs on to the fleet's CloudHub. Where each copy lives and when it is deleted is described in [Log offload and retention](page042_log_offload.md).

### Minimal log sync

`jaiabot_hub_manager` runs `jaiahub-minimal-sync.sh`, which pulls the bot's `/var/log/jaiabot/bot/<bot id>/minimal/` into the hub's `/var/log/jaiabot/bot_minimal/` with `rsync --append-verify` over SSH. The hub pulls, as for the full offload, because the hub's SSH key is the one the bots trust. Only what the bot has written since the last sync crosses the link, including for the log that is still open, and the bot's files are only read, so their modification times (which the bot's seven-day purge counts from) do not change.

A bot is synced when all of these hold:

- this hub can reach the bot: a connection to the bot's SSH port on the fleet WiFi succeeded within the last `reach_freshness_seconds` (a field of `jaiabot_hub_manager`'s configuration, outside `minimal_log_sync`; see [Reaching a bot](page042_log_offload.md#reaching-a-bot));
- no full offload is running or queued on this hub;
- its last sync started at least `interval_seconds` ago.

One sync runs at a time, taking the bots in turn. A full offload always goes first: a sync does not start while one is running or queued, and a running sync is stopped when one is queued (the next sync carries on from where it stopped). Any hub that can reach a bot syncs it, so each such hub ends up with its own copy. This works whatever the fleet's `jaia_comms_mode` is; where the WiFi link (`LINK_WIFI`) is configured, a status heard over it only makes the hub check the bot at once.

The minimal log grows by about 14 MB per mission hour, about 4 KiB/s. The default bandwidth limit of 250 KiB/s is about 2 Mbit/s: a small share of the fleet WiFi, left for statuses and commands, that still catches up an hour's backlog in about a minute. A sync that reaches its time limit stops and carries on at the bot's next turn, so a hub meeting a bot with days of logs does not hold up the other bots.

`HubStatus` reports, in `minimal_log_sync`, when this hub last finished a sync of each bot.

### CloudHub upload

A hub can also upload its logs to the fleet's CloudHub over the CloudHub VPN, using its own SSH key, which the CloudHub trusts as every node of the fleet does. This is off by default. Once turned on, the hub uploads by itself whenever the CloudHub can be reached, retrying every `retry_interval_seconds` while it cannot:

1. Minimal logs, after each minimal sync (no more often than `minimal_interval_seconds`), to the CloudHub's `/var/log/jaiabot/bot_minimal/`. `rsync --append` sends only what is new, and a longer copy from another hub is never replaced by a shorter one. The CloudHub moves them on to its data bucket once they stop growing; see [Minimal logs on the CloudHub](page042_log_offload.md#minimal-logs-on-the-cloudhub).
2. Then, at low priority, everything in `bot_offload/` (the full logs and other files from full offloads, and CTD profiles), after each full offload and every `offload_interval_seconds`, to the CloudHub's `/var/log/jaiabot/bot_offload/` (its data bucket). An interrupted file waits on the CloudHub's disk, hidden from the CloudHub's JDV, and resumes from where it stopped on the next upload. `.h5` conversions are not uploaded, as the CloudHub makes its own.

The same log from two hubs has the same name and size, so the CloudHub keeps one copy. Uploads share the hub's one transfer at a time with the minimal syncs, which go first, and never run during a full offload. Each upload is limited to `time_limit_seconds` and carries on at the next chance, so a long upload does not hold up the minimal syncs for long. The CloudHub's own hub manager never uploads.

`HubStatus` reports, in `cloudhub_upload`, when the last upload of each kind finished.

*This section written by Claude*

An offload commanded from the CloudHub has every field hub that receives it upload, once, whatever of its `bot_minimal/` and `bot_offload/` the CloudHub lacks, with these same settings, even when `enabled` is `false`. This catch-up goes after the minimal syncs and before the uploads above; see [Offload from the CloudHub](page042_log_offload.md#offload-from-the-cloudhub).

### Settings

These are fields of `jaiabot_hub_manager`'s configuration. To change them on a hub, put the fields in `/etc/jaiabot/minimal_log_sync.pb.cfg` or `/etc/jaiabot/cloudhub_upload.pb.cfg` (without the enclosing braces) and restart `jaiabot_hub_manager`. For example, to turn on the CloudHub upload:

```
jaia@hub1-fleet2:~$ echo 'enabled: true' | sudo tee /etc/jaiabot/cloudhub_upload.pb.cfg
jaia@hub1-fleet2:~$ sudo systemctl restart jaiabot_hub_manager
```

A file that does not parse stops `jaiabot_hub_manager` from starting, so check the service after changing one.

`minimal_log_sync`:

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Sync bots' minimal logs |
| `interval_seconds` | 60 | Time from one sync of a bot to the next |
| `bandwidth_limit_kib_per_second` | 250 | `rsync --bwlimit` |
| `time_limit_seconds` | 120 | Longest a single sync runs |

`cloudhub_upload`:

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `false` | Upload to the CloudHub |
| `bandwidth_limit_kib_per_second` | 100 | `rsync --bwlimit` (about 0.8 Mbit/s, for a cellular uplink) |
| `time_limit_seconds` | 300 | Longest a single upload runs |
| `retry_interval_seconds` | 120 | Wait after a failed upload |
| `minimal_interval_seconds` | 300 | Shortest time between minimal log uploads |
| `offload_interval_seconds` | 3600 | How often `bot_offload/` is checked for files to upload, besides after each full offload |
| `cloudhub_minimal_dir` | `/var/log/jaiabot/bot_minimal` | Where minimal logs go on the CloudHub, which moves them on to S3 |
| `cloudhub_offload_dir` | `/var/log/jaiabot/bot_offload` | Where full logs go on the CloudHub |

In simulation, the sync copies from the simulated bot's log directory on the same machine, as the full offload does (`use_localhost_for_data_offload`).
