#!/bin/bash

set -e

staging_dir="$1"
if [[ -z "${staging_dir}" ]]; then
    echo "Must specify valid bot staging directory as first command line parameter"
    exit 1;
fi

echo "Bot staging dir: ${staging_dir}"

offload_dir="$2"
if [[ -z "${offload_dir}" ]]; then
    echo "Must specify hub offload directory as second command line parameter"
    exit 1;
fi

echo "Hub offload dir: ${offload_dir}"

bot_ip="$3"
if [ -z "${bot_ip}" ]; then
    echo "Must specify bot_ip as third command line parameter"
    exit 1;
fi

echo "Bot ip: ${bot_ip}"

# How long to wait for another hub's copy from the same bot before giving up this attempt
lock_wait_seconds="${4:-30}"

set -u

# Check if the directory exists
if [ ! -d "${offload_dir}" ]; then
  echo "Offload directory does not exist. Creating directory..."
  # Create the directory
  mkdir -p "${offload_dir}"
  echo "Offload directory created successfully."
else
  echo "Offload directory already exists."
fi

# An unfinished file waits here, not under its real name, until a later copy finishes it. The dot
# keeps it out of the log listings and the CloudHub upload.
partial_dir_name=".rsync-partial"
partial_dir="${offload_dir%/}/${partial_dir_name}"
# a partial that no copy has resumed for a day is for a file the bot no longer stages
if [ -d "${partial_dir}" ]; then
    find "${partial_dir}" -type f -mmin +1440 -print -delete
fi

# One hub copies from a bot at a time: each copy holds this lock on the bot
lock_file="${staging_dir%/}.lock"
# jaiabot_hub_manager tries again later on this exit code, rather than reporting a failure
lock_busy_exit_code=75

rsync_opts=(-a --partial-dir="${partial_dir_name}" --info=progress2 --no-inc-recursive --timeout=15)

if [[ "${bot_ip}" == "127.0.0.1" || "${bot_ip}" == "::1" ]]; then
    on_bot() { "$@"; }
    copy() {
        nice -n 10 flock -n -E ${lock_busy_exit_code} "${lock_file}" \
            rsync "${rsync_opts[@]}" "${staging_dir}/" "${offload_dir}"
    }
else
    ssh_opts=(-o BatchMode=yes -o ServerAliveInterval=5 -o ServerAliveCountMax=3 -o ConnectTimeout=10)
    on_bot() { ssh "${ssh_opts[@]}" "jaia@${bot_ip}" "$(printf '%q ' "$@")"; }

    # A bot that was not on the Wi-Fi retries joining when it enters data offload
    reachable_deadline=$((SECONDS + 30))
    until on_bot true; do
        if (( SECONDS >= reachable_deadline )); then
            echo "Bot ${bot_ip} is not reachable over the fleet Wi-Fi"
            exit 1
        fi
        sleep 2
    done

    # rsync reads the colons of an IPv6 literal as its own host/path separator unless bracketed
    host="${bot_ip}"
    if [[ "${host}" == *:* ]]; then
        host="[${host}]"
    fi
    # the rsync on the bot holds the lock, so it is freed as soon as that rsync exits or times out
    copy() {
        nice -n 10 rsync "${rsync_opts[@]}" -z --zl=1 -e "ssh ${ssh_opts[*]}" \
            --rsync-path="flock -n -E ${lock_busy_exit_code} $(printf '%q' "${lock_file}") rsync" \
            "jaia@${host}:${staging_dir}/" "${offload_dir}"
    }
fi

lock_state() {
    local rc=0
    on_bot flock -n -E ${lock_busy_exit_code} "${lock_file}" true || rc=$?
    case ${rc} in
        0) echo free ;;
        ${lock_busy_exit_code}) echo busy ;;
        *) echo "error ${rc}" ;;
    esac
}

lock_deadline=$((SECONDS + lock_wait_seconds))
waiting=false
while true; do
    state=$(lock_state)
    if [[ "${state}" == free ]]; then
        echo "jaia-offload: copying"
        waiting=false
        rc=0
        copy || rc=$?
        if (( rc == 0 )); then
            exit 0
        fi
        # another hub may have taken the lock between the check and the copy
        state=$(lock_state)
        if [[ "${state}" != busy ]]; then
            echo "Copy from the bot failed (rsync exit code ${rc})"
            exit $(( rc == lock_busy_exit_code ? 1 : rc ))
        fi
    elif [[ "${state}" != busy ]]; then
        echo "Could not check the offload lock on the bot (${state})"
        exit 1
    fi

    if (( SECONDS >= lock_deadline )); then
        echo "Another hub is still copying from this bot after ${lock_wait_seconds} s"
        exit ${lock_busy_exit_code}
    fi
    if [[ "${waiting}" == false ]]; then
        echo "jaia-offload: waiting for another hub to finish copying from this bot"
        waiting=true
    fi
    sleep 5
done
