#!/usr/bin/env python3
"""Analyze the pre-dive motor temperature check in one bot's logs.

Usage:
    motor-temperature-predive.py [--csv OUT_DIR] LOG.h5 [LOG.h5 ...]

Pass one bot's logs, converted to HDF5 (as offloaded to the hub, or with
goby_log_tool --format HDF5). For every dive it prints the motor temperature the
pre-dive check read, how long the bot station kept waiting for the motor to cool,
how the wait ended, the depth reached and the DivePacket flags. Also lists the
stretches where the thermistor read a fault value, and the cooling rates seen while
waiting, for choosing hot_temperature, resume_temperature and max_station_keep_time.
"""

import argparse
import csv
import os
import sys

import h5py
import numpy as np

MOTOR_TEMPERATURE_CHECK = 132
DIVE_PREP = 123

PROTOBUF_SCHEME = 1
MOTOR_OFF_MICROS = 1500
READING_WINDOW = 5  # seconds, as the bot averages
# the ends of jaiabot_health's thermistor table; jaiabot_health warns after this long
FAULT_LOW, FAULT_HIGH = -39, 177
FAULT_SECONDS = 10


def load(files, group, msg_type, fields):
    """Concatenates fields of one logged group across files, sorted by time (seconds)."""
    columns = {"t": []}
    columns.update({f: [] for f in fields})
    for h5 in files:
        # intervehicle groups carry their group number, e.g. jaiabot::task_packet;30
        names = [k for k in h5.keys() if k == group or k.startswith(group + ";")]
        if not names or msg_type not in h5[names[0]]:
            continue
        g = h5[names[0]][msg_type]
        keep = np.ones(len(g["_utime_"]), dtype=bool)
        if "_scheme_" in g and PROTOBUF_SCHEME in np.unique(g["_scheme_"]):
            keep = np.array(g["_scheme_"]) == PROTOBUF_SCHEME
        columns["t"].append(np.array(g["_utime_"])[keep] / 1e6)
        for f in fields:
            values = np.array(g[f])[keep] if f in g else np.full(keep.sum(), np.nan)
            columns[f].append(values.astype(float))
    if not columns["t"]:
        return None
    order = np.argsort(np.concatenate(columns["t"]))
    return {k: np.concatenate(v)[order] for k, v in columns.items()}


def intervals(states, wanted):
    """[(start, end)] of the stretches where the mission state is in wanted."""
    result, start = [], None
    for t, s in zip(states["t"], states["state"]):
        if s in wanted and start is None:
            start = t
        elif s not in wanted and start is not None:
            result.append((start, t))
            start = None
    if start is not None:
        result.append((start, states["t"][-1]))
    return result


def motor_off_mask(motor_t, arduino, throttle):
    """True where the motor command is off: the Arduino's reported command, else the PID's."""
    # messages without a motor field are logged with a placeholder outside the servo range
    ok = None if arduino is None else (arduino["motor"] >= 1000) & (arduino["motor"] <= 2000)
    if ok is not None and ok.any():
        index = np.clip(np.searchsorted(arduino["t"][ok], motor_t, side="right") - 1, 0, None)
        command = arduino["motor"][ok][index]
        return np.abs(command - MOTOR_OFF_MICROS) < 0.5
    if throttle is not None and len(throttle["t"]):
        index = np.clip(np.searchsorted(throttle["t"], motor_t, side="right") - 1, 0, None)
        return throttle["motor"][index] == 0
    return np.ones(len(motor_t), dtype=bool)


def mean_between(motor, t0, t1, off_only=True):
    mask = (motor["t"] >= t0) & (motor["t"] <= t1) & np.isfinite(motor["temperature"])
    if off_only:
        mask &= motor["off"]
    return float(np.mean(motor["temperature"][mask])) if mask.any() else None


def flag(value):
    if value is None or np.isnan(value):
        return None
    return bool(value)


def fmt(value, unit="", decimals=1):
    return "n/a" if value is None else f"{value:.{decimals}f}{unit}"


def fault_periods(motor):
    """[(start, end, value)] where the reading stayed at an end of the table long enough."""
    clamped = (motor["temperature"] <= FAULT_LOW) | (motor["temperature"] >= FAULT_HIGH)
    periods, start = [], None
    for t, c, v in zip(motor["t"], clamped, motor["temperature"]):
        if c and start is None:
            start, value = t, v
        elif not c and start is not None:
            if t - start >= FAULT_SECONDS:
                periods.append((start, t, value))
            start = None
    if start is not None and motor["t"][-1] - start >= FAULT_SECONDS:
        periods.append((start, motor["t"][-1], value))
    return periods


def analyze(motor, states, task_packets):
    checks = intervals(states, {MOTOR_TEMPERATURE_CHECK})
    results = []
    for prep_start, prep_end in intervals(states, {DIVE_PREP}):
        check = next((c for c in checks if abs(c[1] - prep_start) <= 2), None)
        row = {"dive_start": prep_start, "checked": check is not None}

        if check:
            t0, t1 = check
            row["station_keep_s"] = t1 - t0
            off = motor["off"] & (motor["t"] >= t0) & (motor["t"] <= t1)
            first_off = motor["t"][off][0] if off.any() else None
            row["first_reading"] = (mean_between(motor, first_off, first_off + READING_WINDOW)
                                    if first_off is not None else None)
            row["dive_reading"] = mean_between(motor, t1 - READING_WINDOW, t1)
            temps = motor["temperature"][off]
            row["peak_reading"] = float(np.max(temps)) if len(temps) else None
            row["motor_on_while_waiting_s"] = float(
                np.sum(np.diff(motor["t"][(motor["t"] >= t0) & (motor["t"] <= t1)])
                       [~motor["off"][(motor["t"] >= t0) & (motor["t"] <= t1)][:-1]]))
        else:
            row["dive_reading"] = mean_between(motor, prep_start - READING_WINDOW, prep_start,
                                               off_only=False)

        if task_packets is not None:
            later = np.where(task_packets["t"] > prep_end)[0]
            if len(later):
                i = later[0]
                row["depth_achieved"] = float(task_packets["depth_achieved"][i])
                row["bottom_dive"] = flag(task_packets["bottom_dive"][i])
                row["motor_temperature_high"] = flag(task_packets["motor_temperature_high"][i])
                row["shallow_dive"] = flag(task_packets["shallow_dive"][i])
        results.append(row)
    return results


def outcome(row, waited_s):
    if not row["checked"]:
        return "not checked"
    if row.get("motor_temperature_high"):
        return "TIMED OUT HOT"
    if row["station_keep_s"] <= waited_s:
        return "dove straight away"
    return "waited to cool"


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("logs", nargs="+", help="HDF5 logs from one bot")
    parser.add_argument("--csv", help="also write dives.csv to this directory")
    parser.add_argument("--straight-away", type=float, default=15,
                        help="a check this short or shorter counts as diving straight away "
                             "(default 15 s: stopping plus the pause and a reading)")
    args = parser.parse_args()

    files = [h5py.File(p, "r") for p in args.logs]
    motor = load(files, "jaiabot::motor_status", "jaiabot.protobuf.Motor",
                 ["thermistor/temperature"])
    states = load(files, "jaiabot::mission_report", "jaiabot.protobuf.MissionReport", ["state"])
    if motor is None or states is None:
        sys.exit("No motor_status or mission_report in these logs; are they the bot's logs?")
    motor["temperature"] = motor.pop("thermistor/temperature")

    arduino = load(files, "jaiabot::arduino_to_pi", "jaiabot.protobuf.ArduinoResponse", ["motor"])
    throttle = load(files, "jaiabot::low_control", "jaiabot.protobuf.LowControl",
                    ["control_surfaces/motor"])
    if throttle is not None:
        throttle["motor"] = throttle.pop("control_surfaces/motor")
        throttle = {k: v[np.isfinite(throttle["motor"])] for k, v in throttle.items()}
    motor["off"] = motor_off_mask(motor["t"], arduino, throttle)

    task_packets = load(files, "jaiabot::task_packet", "jaiabot.protobuf.TaskPacket",
                        ["dive/depth_achieved", "dive/bottom_dive", "dive/motor_temperature_high",
                         "dive/shallow_dive"])
    if task_packets is not None:
        for name in list(task_packets):
            if name.startswith("dive/"):
                task_packets[name[5:]] = task_packets.pop(name)
        task_packets = {k: v[np.isfinite(task_packets["depth_achieved"])]
                        for k, v in task_packets.items()}

    start = states["t"][0]
    rows = analyze(motor, states, task_packets)
    for row in rows:
        row["outcome"] = outcome(row, args.straight_away)

    print(f"Logs: {', '.join(os.path.basename(p) for p in args.logs)}")
    source = "Arduino motor command" if arduino is not None else (
        "PID throttle command" if throttle is not None else "none (all readings used)")
    print(f"Motor off taken from: {source}")

    print(f"\nDives ({len(rows)}):")
    print("   #   time  outcome              wait   first   peak    at dive  depth   flags")
    for i, r in enumerate(rows, 1):
        flags = [name for name in ("motor_temperature_high", "shallow_dive", "bottom_dive")
                 if r.get(name)]
        print(f"  {i:2d} {(r['dive_start'] - start) / 60:6.1f}m  {r['outcome']:<19}"
              f"  {fmt(r.get('station_keep_s'), 's', 0):>5}"
              f"  {fmt(r.get('first_reading'), 'C', 0):>6}"
              f"  {fmt(r.get('peak_reading'), 'C', 0):>6}"
              f"  {fmt(r.get('dive_reading'), 'C', 0):>6}"
              f"  {fmt(r.get('depth_achieved'), 'm'):>6}"
              f"   {', '.join(flags)}")
    if not rows:
        print("  No dives in these logs")

    checked = [r for r in rows if r["checked"]]
    if checked:
        waited = [r for r in checked if r["outcome"] != "dove straight away"]
        timed_out = [r for r in checked if r["outcome"] == "TIMED OUT HOT"]
        shallow = [r for r in rows if r.get("shallow_dive")]
        print(f"\nChecked {len(checked)} of {len(rows)} dives: {len(waited)} waited "
              f"({sum(r['station_keep_s'] for r in waited) / 60:.1f} min in all), "
              f"{len(timed_out)} timed out hot, {len(shallow)} shallow")
        print(f"  Shallow after timing out hot: "
              f"{sum(1 for r in timed_out if r.get('shallow_dive'))} of {len(timed_out)}")
        motor_on = [r["motor_on_while_waiting_s"] for r in waited]
        if motor_on:
            print(f"  Motor on while waiting (station keeping): median "
                  f"{np.median(motor_on):.0f} s per wait")

    print("\nCooling while waiting:")
    cooling = [r for r in checked if r["outcome"] != "dove straight away"
               and None not in (r.get("first_reading"), r.get("dive_reading"))]
    for r in cooling:
        minutes = r["station_keep_s"] / 60
        print(f"  {(r['dive_start'] - start) / 60:6.1f}m  {r['first_reading']:.0f} to "
              f"{r['dive_reading']:.0f} C in {minutes:.1f} min: "
              f"{(r['first_reading'] - r['dive_reading']) / minutes:.1f} C/min")
    if not cooling:
        print("  No waits")

    faults = fault_periods(motor)
    print(f"\nThermistor fault readings (at -39.4 or 177 C for {FAULT_SECONDS} s or more):")
    for t0, t1, value in faults:
        print(f"  {(t0 - start) / 60:6.1f}m  {value:.1f} C for {t1 - t0:.0f} s")
    if not faults:
        print("  None")

    if args.csv:
        os.makedirs(args.csv, exist_ok=True)
        fields = ["dive_start", "checked", "outcome", "station_keep_s", "first_reading",
                  "peak_reading", "dive_reading", "motor_on_while_waiting_s", "depth_achieved",
                  "bottom_dive", "motor_temperature_high", "shallow_dive"]
        with open(os.path.join(args.csv, "dives.csv"), "w", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fields)
            writer.writeheader()
            writer.writerows(rows)


if __name__ == "__main__":
    main()
