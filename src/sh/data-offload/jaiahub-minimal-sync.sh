#!/bin/bash

# Copies what is new in a bot's minimal log directory to the hub, while the bot logs.
# Usage: jaiahub-minimal-sync.sh <bot minimal dir> <hub minimal dir> <bot ip> <bandwidth limit, KiB/s> <time limit, s>

set -e

bot_minimal_dir="$1"
hub_minimal_dir="$2"
bot_ip="$3"
bandwidth_limit="$4"
time_limit="$5"

if [[ -z "${bot_minimal_dir}" || -z "${hub_minimal_dir}" || -z "${bot_ip}" || -z "${bandwidth_limit}" || -z "${time_limit}" ]]; then
    echo "Usage: $0 <bot minimal dir> <hub minimal dir> <bot ip> <bandwidth limit, KiB/s> <time limit, s>"
    exit 1
fi

set -u

mkdir -p "${hub_minimal_dir}"

# Only the bytes added since the last sync cross the link, including for the log that is still open.
# Reading leaves the bot's modification times alone, which its 7-day purge counts from.
rsync_options=(-rt --perms --chmod=D755,F644 --append-verify -z --zl=1 --bwlimit="${bandwidth_limit}" --timeout=15
               --exclude='.*' --stats)

# don't specify jaia user for simulation localhost syncs, otherwise do so
if [[ "${bot_ip}" == "127.0.0.1" || "${bot_ip}" == "::1" ]]; then
    source="${bot_minimal_dir}/"
else
    # rsync reads the colons of an IPv6 literal as its own host/path separator unless bracketed
    host="${bot_ip}"
    if [[ "${host}" == *:* ]]; then
        host="[${host}]"
    fi
    source="jaia@${host}:${bot_minimal_dir}/"
    rsync_options+=(-e "ssh -o BatchMode=yes -o ConnectTimeout=5 -o ServerAliveInterval=5 -o ServerAliveCountMax=3")
fi

echo "Syncing ${source} to ${hub_minimal_dir}/"

# timeout runs in its own process group, so pass on a request to stop
transfer=""
trap '[[ -n "${transfer}" ]] && kill -TERM "${transfer}" 2> /dev/null; exit 143' TERM INT
nice -n 10 timeout --kill-after=10 "${time_limit}" rsync "${rsync_options[@]}" "${source}" "${hub_minimal_dir}/" &
transfer=$!
wait "${transfer}"
