#!/bin/bash

# Copies the hub's minimal or full (offloaded) logs to the fleet's CloudHub.
# Usage: jaiahub-dataoffload-cloudhub.sh <minimal|offload> <hub dir> <cloudhub ip> <cloudhub dir> <hub id> <bandwidth limit, KiB/s> <time limit, s>

set -e

mode="$1"
hub_dir="$2"
cloudhub_ip="$3"
cloudhub_dir="$4"
hub_id="$5"
bandwidth_limit="$6"
time_limit="$7"

if [[ ( "${mode}" != "minimal" && "${mode}" != "offload" ) || -z "${hub_dir}" || -z "${cloudhub_ip}" || -z "${cloudhub_dir}" || -z "${hub_id}" || -z "${bandwidth_limit}" || -z "${time_limit}" ]]; then
    echo "Usage: $0 <minimal|offload> <hub dir> <cloudhub ip> <cloudhub dir> <hub id> <bandwidth limit, KiB/s> <time limit, s>"
    exit 1
fi

set -u

if [ ! -d "${hub_dir}" ]; then
    echo "Nothing to upload: ${hub_dir} does not exist"
    exit 0
fi

ssh_command="ssh -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=5 -o ServerAliveCountMax=3"

host="${cloudhub_ip}"
if [[ "${host}" == *:* ]]; then
    host="[${host}]"
fi

# HDF5 files are conversions the CloudHub makes for itself
rsync_options=(-rt --perms --chmod=D755,F644 -z --zl=1 --bwlimit="${bandwidth_limit}" --timeout=30 --stats
               --exclude='.*' --exclude='*.h5')

if [[ "${mode}" == "minimal" ]]; then
    # Minimal logs grow, and every hub's copy of one is a prefix of the bot's, so a longer copy
    # from any hub is never replaced by a shorter one
    rsync_options+=(--append-verify)
else
    # bot_offload on a CloudHub is an S3 mount, so unfinished files wait on the CloudHub's own
    # disk, out of sight until whole. Each hub has its own, as two hubs may send the same file.
    work_dir="$(dirname "${cloudhub_dir}")/.cloudhub_upload/hub${hub_id}"
    rsync_options+=(--size-only --partial-dir="${work_dir}/partial" --temp-dir="${work_dir}/tmp")
fi

echo "Uploading ${hub_dir}/ to ${host}:${cloudhub_dir}/"

transfer=""
trap '[[ -n "${transfer}" ]] && kill -TERM "${transfer}" 2> /dev/null; exit 143' TERM INT

prepare="mkdir -p '${cloudhub_dir}'"
if [[ "${mode}" == "offload" ]]; then
    # a partial file another hub has since sent whole is never resumed
    prepare+=" && mkdir -p '${work_dir}/partial' '${work_dir}/tmp' && find '${work_dir}' -type f -mtime +7 -delete"
fi
timeout --kill-after=5 30 ${ssh_command} "jaia@${cloudhub_ip}" "${prepare}" &
transfer=$!
wait "${transfer}"

nice -n 10 timeout --kill-after=10 "${time_limit}" rsync "${rsync_options[@]}" -e "${ssh_command}" \
    "${hub_dir}/" "jaia@${host}:${cloudhub_dir}/" &
transfer=$!
wait "${transfer}"
