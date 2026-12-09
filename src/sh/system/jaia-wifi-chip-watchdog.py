#!/usr/bin/env python3

# Resets the onboard Wi-Fi chip when brcmfmac halts it after an SDIO bus failure, so the node
# rejoins the fleet Wi-Fi without a power cycle. Each reset is recorded in the marker file, which
# jaiabot_health reports as WARNING__SYSTEM__WIFI_CHIP_RESET until the next reboot.

import argparse
import datetime
import errno
import os
import subprocess
import sys
import time

HALT_MESSAGE = b"failed backplane access over SDIO, halting operation"


def log(message):
    print(message, flush=True)


def monotonic_us():
    return time.clock_gettime_ns(time.CLOCK_MONOTONIC) // 1000


def parse_kmsg_record(record):
    """Returns (timestamp_us, message) of a /dev/kmsg record, or None if it is malformed."""
    header, sep, message = record.partition(b";")
    fields = header.split(b",")
    if not sep or len(fields) < 3:
        return None
    try:
        timestamp_us = int(fields[2])
    except ValueError:
        return None
    return timestamp_us, message.split(b"\n", 1)[0]


def read_marker(marker_file):
    """Returns (number of resets, monotonic time in us the last one finished) recorded this boot."""
    try:
        with open(marker_file) as f:
            lines = [line.split() for line in f if line.strip()]
    except FileNotFoundError:
        return 0, 0
    last_done_us = int(lines[-1][0]) if lines else 0
    return len(lines), last_done_us


def append_marker(marker_file, done_us, result):
    os.makedirs(os.path.dirname(marker_file), exist_ok=True)
    utc = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    with open(marker_file, "a") as f:
        f.write(f"{done_us} {utc} {result}\n")


class Watchdog:
    def __init__(self, max_resets, min_interval_s, resets=0, last_done_us=0):
        self.max_resets = max_resets
        self.min_interval_us = min_interval_s * 1e6
        self.resets = resets
        self.last_done_us = last_done_us
        self.gave_up = False

    def should_reset(self, record, now_us):
        parsed = parse_kmsg_record(record)
        if parsed is None or HALT_MESSAGE not in parsed[1]:
            return False

        # the old driver instance keeps logging halts while it is torn down
        timestamp_us, _ = parsed
        if timestamp_us <= self.last_done_us:
            return False

        if self.resets >= self.max_resets:
            if not self.gave_up:
                log(f"Wi-Fi chip halted again after {self.resets} resets; power-cycle to recover")
                self.gave_up = True
            return False

        if self.last_done_us and now_us - self.last_done_us < self.min_interval_us:
            return False

        return True

    def reset_done(self, done_us):
        self.resets += 1
        self.last_done_us = done_us


def find_sdio_host(interface):
    """Returns (driver directory, device name) of the SDIO host controller the interface sits on."""
    device = os.path.realpath(f"/sys/class/net/{interface}/device")
    host_path, sep, _ = device.partition("/mmc_host/")
    if not sep:
        return None
    driver = os.path.realpath(os.path.join(host_path, "driver"))
    return driver, os.path.basename(host_path)


def wait_for(predicate, timeout_s):
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(1)
    return predicate()


def reset_chip(interface, sdio_host):
    driver, device = sdio_host
    log(f"Resetting the Wi-Fi chip: rebinding {device} on {driver}")
    with open(os.path.join(driver, "unbind"), "w") as f:
        f.write(device)
    time.sleep(2)
    with open(os.path.join(driver, "bind"), "w") as f:
        f.write(device)

    if not wait_for(lambda: os.path.exists(f"/sys/class/net/{interface}"), 30):
        log(f"{interface} did not come back after the reset")
        return "no-interface"

    subprocess.run(["systemctl", "restart", f"wpa_supplicant@{interface}.service"], check=False)
    # its wpa_cli exits when wpa_supplicant restarts, and fast restarts can hit the start limit
    subprocess.run(["systemctl", "reset-failed", "jaiabot_update_ufw_rules.service"], check=False)
    subprocess.run(["systemctl", "restart", "jaiabot_update_ufw_rules.service"], check=False)

    def associated():
        status = subprocess.run(["wpa_cli", "-i", interface, "status"], capture_output=True, text=True)
        return "wpa_state=COMPLETED" in status.stdout

    if wait_for(associated, 60):
        log(f"{interface} rejoined the Wi-Fi after the reset")
        return "rejoined"
    log(f"{interface} is back but has not rejoined the Wi-Fi yet")
    return "not-rejoined"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--interface", default="wlan0")
    parser.add_argument("--marker-file", default="/run/jaiabot/wifi_chip_reset")
    parser.add_argument("--max-resets", type=int, default=3, help="resets allowed per boot")
    parser.add_argument("--min-interval", type=float, default=120, help="seconds between resets")
    parser.add_argument("--reset-now", action="store_true", help="reset the chip once and exit")
    args = parser.parse_args()

    sdio_host = find_sdio_host(args.interface)
    if sdio_host is None:
        log(f"{args.interface} is not on an SDIO host, nothing to watch")
        return 0

    if args.reset_now:
        result = reset_chip(args.interface, sdio_host)
        append_marker(args.marker_file, monotonic_us(), result)
        return 0

    watchdog = Watchdog(args.max_resets, args.min_interval, *read_marker(args.marker_file))
    log(f"Watching for Wi-Fi chip halts on {sdio_host[1]} ({watchdog.resets} resets this boot)")

    fd = os.open("/dev/kmsg", os.O_RDONLY)
    while True:
        try:
            record = os.read(fd, 8192)
        except OSError as e:
            if e.errno == errno.EPIPE:  # older records were overwritten before we read them
                continue
            raise

        if not watchdog.should_reset(record, monotonic_us()):
            continue

        log(f"Wi-Fi chip halted: {parse_kmsg_record(record)[1].decode(errors='replace')}")
        result = reset_chip(args.interface, sdio_host)
        done_us = monotonic_us()
        watchdog.reset_done(done_us)
        append_marker(args.marker_file, done_us, result)


if __name__ == "__main__":
    sys.exit(main())
