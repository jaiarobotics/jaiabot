#!/bin/bash

# Copies the hub's minimal or full (offloaded) logs to the fleet's CloudHub.
# Usage: jaiahub-dataoffload-cloudhub.sh [--measure] [--files-from <list>] <minimal|offload> <hub dir> <cloudhub ip> <cloudhub dir> <hub id> <bandwidth limit, KiB/s> <time limit, s>
#   --measure            send nothing; print how much an upload would send, as "jaia-cloudhub: bytes to send: <n>"
#   --files-from <list>  only these files of <hub dir>, one path relative to it per line

set -e

usage() {
    echo "Usage: $0 [--measure] [--files-from <list>] <minimal|offload> <hub dir> <cloudhub ip> <cloudhub dir> <hub id> <bandwidth limit, KiB/s> <time limit, s>"
    exit 1
}

measure=false
files_from=""
while [[ "${1:-}" == --* ]]; do
    case "$1" in
        --measure) measure=true; shift ;;
        --files-from) files_from="${2:-}"; [[ -n "${files_from}" ]] || usage; shift 2 ;;
        *) usage ;;
    esac
done

mode="$1"
hub_dir="$2"
cloudhub_ip="$3"
cloudhub_dir="$4"
hub_id="$5"
bandwidth_limit="$6"
time_limit="$7"

if [[ ( "${mode}" != "minimal" && "${mode}" != "offload" ) || -z "${hub_dir}" || -z "${cloudhub_ip}" || -z "${cloudhub_dir}" || -z "${hub_id}" || -z "${bandwidth_limit}" || -z "${time_limit}" ]]; then
    usage
fi

set -u

# jaiabot_hub_manager reports this exit code as the CloudHub being out of reach
cloudhub_unreachable_exit_code=69
bytes_marker="jaia-cloudhub: bytes to send:"

if [ ! -d "${hub_dir}" ]; then
    echo "Nothing to upload: ${hub_dir} does not exist"
    [[ "${measure}" == true ]] && echo "${bytes_marker} 0"
    exit 0
fi

ssh_command="ssh -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=5 -o ServerAliveCountMax=3"

host="${cloudhub_ip}"
if [[ "${host}" == *:* ]]; then
    host="[${host}]"
fi

# HDF5 files are conversions the CloudHub makes for itself. --chmod with --no-perms sets only new
# files' modes; --perms would chmod the root-owned S3 mount too, which fails (exit 23).
rsync_options=(-rt --no-perms --chmod=D755,F644 -z --zl=1 --bwlimit="${bandwidth_limit}" --timeout=30 --stats
               --exclude='.*' --exclude='*.h5')

if [[ "${mode}" == "minimal" ]]; then
    # Minimal logs grow, and every hub's copy of one is a prefix of the bot's, so a longer copy
    # from any hub is never replaced by a shorter one. Not --append-verify: once the CloudHub
    # has moved a log to S3, its copy here is a sparse placeholder that would fail the check.
    rsync_options+=(--append)
else
    # bot_offload on a CloudHub is an S3 mount, so unfinished files wait on the CloudHub's own
    # disk, out of sight until whole. Each hub has its own, as two hubs may send the same file.
    work_dir="$(dirname "${cloudhub_dir}")/.cloudhub_upload/hub${hub_id}"
    rsync_options+=(--size-only --partial-dir="${work_dir}/partial" --temp-dir="${work_dir}/tmp")
fi

if [[ -n "${files_from}" ]]; then
    # a listed file removed from the hub since is no reason to fail the rest
    rsync_options+=(--files-from="${files_from}" --ignore-missing-args)
fi

stats=""
if [[ "${measure}" == true ]]; then
    stats=$(mktemp)
    rsync_options+=(--dry-run)
    echo "Measuring what ${hub_dir}/ has to send to ${host}:${cloudhub_dir}/"
else
    echo "Uploading ${hub_dir}/ to ${host}:${cloudhub_dir}/"
fi

transfer=""
cleanup() { [[ -n "${stats}" ]] && rm -f "${stats}"; return 0; }
trap '[[ -n "${transfer}" ]] && kill -TERM "${transfer}" 2> /dev/null; cleanup; exit 143' TERM INT
trap cleanup EXIT

prepare="mkdir -p '${cloudhub_dir}'"
if [[ "${mode}" == "offload" ]]; then
    # a partial file another hub has since sent whole is never resumed
    prepare+=" && mkdir -p '${work_dir}/partial' '${work_dir}/tmp' && find '${work_dir}' -type f -mtime +7 -delete"
fi
timeout --kill-after=5 30 ${ssh_command} "jaia@${cloudhub_ip}" "${prepare}" &
transfer=$!
rc=0
wait "${transfer}" || rc=$?
if (( rc != 0 )); then
    echo "Cannot reach the CloudHub at ${host} over SSH (exit code ${rc})"
    exit ${cloudhub_unreachable_exit_code}
fi

if [[ "${measure}" == true ]]; then
    nice -n 10 timeout --kill-after=10 "${time_limit}" rsync "${rsync_options[@]}" -e "${ssh_command}" \
        "${hub_dir}/" "jaia@${host}:${cloudhub_dir}/" > "${stats}" &
    transfer=$!
    wait "${transfer}"
    cat "${stats}"
    bytes=$(awk -F: '/^Total transferred file size/ { gsub(/[^0-9]/, "", $2); print $2 }' "${stats}")
    if [[ -z "${bytes}" ]]; then
        echo "rsync reported no transferred file size"
        exit 1
    fi
    echo "${bytes_marker} ${bytes}"
else
    nice -n 10 timeout --kill-after=10 "${time_limit}" rsync "${rsync_options[@]}" -e "${ssh_command}" \
        "${hub_dir}/" "jaia@${host}:${cloudhub_dir}/" &
    transfer=$!
    wait "${transfer}"
fi
