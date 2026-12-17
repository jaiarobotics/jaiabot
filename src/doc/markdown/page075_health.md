# Health Reporting

The health of the bots and hubs is monitored by `jaiabot_health` which uses the framework from Goby (which is aggregated by  `goby_coroner`)

## goby_coroner

Every 10 seconds `goby_coroner` publishes `goby::health::request` (an empty message) that is subscribed to by all goby Multi- and SingleThreadApplications. For MultiThreadApplications, the main thread then queries all threads internally in a similar fashion. 

Each application or thread can overload the virtual method `health` to implement their response to this request:

```
virtual void health(goby::middleware::protobuf::ThreadHealth& health) override
```

The parameter `health` (a [ThreadHealth](https://goby.software/3.0/classgoby_1_1middleware_1_1protobuf_1_1ThreadHealth.html) Protobuf message) can be modified to include the desired response. At a minimum, the `state` field should be set to one of these:
-  `HEALTH_OK`: Nominally functioning operation
-  `HEALTH_DEGRADED`: Something is going wrong but it isn't critical
-  `HEALTH_FAILED`: Something critical has gone wrong.

If the `health` method isn't overloaded, each thread responds with `HEALTH_OK`, which serves as a "heartbeat" for all apps and threads. However, where possible, applications should provide more detailed information (e.g. state of connected sensors for drivers, etc.). This aggregate health data from all threads is published interprocess as `goby::health::response`.

`goby_coroner` batches all the `health::response` messages from all apps that it is configured to watch `(--expected_name)` and puts them into a report (`goby::health::report`, type [VehicleHealth](https://goby.software/3.0/classgoby_1_1middleware_1_1protobuf_1_1VehicleHealth.html)). The report includes a top level `state` that is the worst of any of the reported app states (that is, if one app is DEGRADED, the system is considered DEGRADED; if one app is FAILED, the system is considered FAILED). Only if all apps are OK, is the system considered OK.

### Optional sensor drivers

A bot can operate without some of its sensors, so their drivers (`optional_apps()` in `src/lib/health/health.h`: salinity, TSYS01, PAM and the PPK logger) can only degrade it. `goby_coroner` still reports one that has died, stopped responding or reported itself failed as `HEALTH__FAILED`, but `jaiabot_fusion` (the BotStatus shown in Central Command) and `jaiabot_mission_manager` (the self test) read the report through `vehicle_health_state()`, which counts that driver as `HEALTH__DEGRADED` and adds its `WARNING__NOT_RESPONDING__*`. When one of their systemd units fails, `jaiabot_health` reports the same warning in place of the failure reporter's `ERROR__FAILED__*` (`optional_app_failures()`). The pressure and IMU drivers are not optional: a sensor that stops answering fails the bot with `ERROR__NOT_RESPONDING__JAIABOT_BLUEROBOTICS_PRESSURE_SENSOR_DRIVER` or `ERROR__NOT_RESPONDING__JAIABOT_IMU`.

## jaiabot_health

`jaiabot_health` subscribes to the `goby::health::report` produced by `goby_coroner` and uses it as the basis for jaiabot-specific reporting.

Since `goby::health::report` is a large and variable message with strings, we want to produce a specialized set of enumerated errors (which correspond to the `HEALTH_FAILED` state) and warnings (which correspond to `HEALTH_DEGRADED`) as well. These are defined in `health.proto` as a Protobuf extension to goby::middleware::protobuf::ThreadHealth (the message used in the virtual `health()` method). 

Different apps set the enumerations that are appropriate for that app's function. These are grouped in rough "families":

- `ERROR__FAILED__*`: The systemd service for this app failed. These are reported by `jaiabot_failure_reporter`, which is invoked from the `ExecStartPre`/`ExecStopPost` lines of the generated systemd unit files (see the `error_on_fail` entries in `config/gen/systemd.py` and the templates in `config/templates/systemd`).
- `ERROR__NOT_RESPONDING__*`: The Goby app did not respond to the last goby_coroner request. (This often overlaps with `ERROR__FAILED__*` but not necessarily; e.g. if an app is still running but hangs.) These are reported by `jaiabot_health` (`src/bin/health/app.cpp`).
- `ERROR|WARNING__MISSING_DATA__*`: A particular required or expected data stream is missing. These are reported by the app that expects the data (e.g. the sensor drivers in `src/bin/sensors/drivers`, `jaiabot_mission_manager`, and the `jaiabot_health` threads).
- `ERROR|WARNING__COMMS__*`  (*not yet implemented*): Communications related errors or warnings.
- `ERROR__MOOS__*`: MOOS app related errors, reported by the `jaiabot_health` HelmIVP thread (`src/bin/health/helm_ivp_thread.cpp`).
- `ERROR|WARNING__SYSTEM__*`: System related errors or warnings (memory, disk, cpu, etc.), reported by the `jaiabot_health` Linux hardware and time threads.
- `ERROR|WARNING__VEHICLE__*`: Vehicle level errors or warnings (low battery, thruster, etc.)

### Restart functionality 

`jaiabot_health` can be set to automatically restart all the jaiabot services if a period of time elapses with no HEALTH_OK report:

```
# enables auto restart on no HEALTH_OK
auto_restart: true  
#  how long we must go without a HEALTH_OK report until restarting
auto_restart_timeout: 20 
#  how long to wait for the first health report
auto_restart_init_grace_period: 60  
```

### Powerstate functionality

Since `jaiabot_health` is run as root to allow it to restart the services, it is also the place that handles the system level powerstate changes (reboot or shutdown).

For simulation purposes, this is disabled to avoid powering off the development computer using:

```
ignore_powerstate_changes: true
```

### Wi-Fi chip reset

The onboard Wi-Fi chip of a Raspberry Pi 4 or CM4 can stop after an SDIO bus error. The kernel then logs `brcmfmac: brcmf_sdio_dpc: failed backplane access over SDIO, halting operation`. wpa_supplicant still reports the node as connected, but no traffic passes until the chip is reset.

The Linux hardware thread of `jaiabot_health` (on bots and hubs, not in simulation) reads the kernel log from `/dev/kmsg` every 15 s. When it finds that message, it rebinds the Wi-Fi SDIO host controller (`fe300000.mmcnr` on `sdhci-iproc`), which reloads the chip's firmware, and restarts `wpa_supplicant@wlan0` and `jaiabot_update_ufw_rules`. On a CM4 the node is back on the fleet Wi-Fi about 12 s after the reset starts. It resets at most 3 times per boot, at least 2 minutes apart (`max_wifi_chip_resets` and `wifi_chip_reset_interval` in `linux_hw`; 0 resets only reports the halt). The `jaiabot_health` log records each reset and its result.

After a halt, the thread reports `WARNING__SYSTEM__WIFI_CHIP_RESET` until the node restarts, even when Wi-Fi came back. It reads the kernel log from the start of the boot, so a restarted `jaiabot_health` keeps the warning and the count of resets. If Wi-Fi didn't come back, or the chip stopped again after 3 resets, power-cycle the node.

To try it without a real halt, write the halt message to `/dev/kmsg` as root:

```
echo "brcmfmac: brcmf_sdio_dpc: failed backplane access over SDIO, halting operation" | sudo tee /dev/kmsg
```

## jaiabot_fusion 

The enumerations written by jaiabot_health and other jaiabot apps are very suitable for inclusion in the BotStatus DCCL message, and up to 5 each of errors and warnings are included by `jaiabot_fusion` for display in Central Command. If more errors or warnings exist, the excess ones are omitted and `ERROR__TOO_MANY_ERRORS_TO_REPORT_ALL` and/or `WARNING__TOO_MANY_WARNINGS_TO_REPORT_ALL` are added to the list.

*This documentation partially produced by LLM AI*
