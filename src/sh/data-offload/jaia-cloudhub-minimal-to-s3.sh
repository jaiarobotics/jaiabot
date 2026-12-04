#!/bin/bash

# Moves the minimal logs hubs upload to a CloudHub from its own disk to S3.
# Usage: jaia-cloudhub-minimal-to-s3.sh [--loop <seconds>] <staging dir> <s3 dir> <s3 mount> <idle seconds>
#
# Hubs append to <staging dir> with rsync --append. Once a file there has been left alone for
# <idle seconds>, its bytes past the S3 copy's end are added to the S3 copy, and the staging file
# becomes a sparse placeholder of the same size: it takes no disk space, and rsync --append then
# sends a hub only what S3 lacks. Nothing moves while <s3 mount> is not mounted, so the copies
# never land on the CloudHub's disk under the mount point instead.

set -u -o pipefail

usage() {
    echo "Usage: $0 [--loop <seconds>] <staging dir> <s3 dir> <s3 mount> <idle seconds>"
    exit 1
}

loop=""
if [[ "${1:-}" == "--loop" ]]; then
    loop="${2:-}"
    [[ "${loop}" =~ ^[0-9]+$ ]] || usage
    shift 2
fi

staging_dir="${1:-}"
s3_dir="${2:-}"
s3_mount="${3:-}"
idle_seconds="${4:-}"
if [[ -z "${staging_dir}" || -z "${s3_dir}" || -z "${s3_mount}" || ! "${idle_seconds}" =~ ^[0-9]+$ ]]; then
    usage
fi

# made on first use; afterwards a placeholder exists for every S3 copy
reconciled_marker="${staging_dir}/.s3_reconciled"
work_dir="${staging_dir}/.s3_work"

placeholder() {
    local file="$1" size="$2"
    truncate -s 0 "${file}" && truncate -s "${size}" "${file}"
}

reconcile() {
    [[ -e "${reconciled_marker}" ]] && return 0
    local copy name
    for copy in "${s3_dir}"/*_minimal.goby; do
        [[ -f "${copy}" ]] || continue
        name="$(basename "${copy}")"
        [[ -e "${staging_dir}/${name}" ]] || placeholder "${staging_dir}/${name}" "$(stat -c %s "${copy}")"
    done
    touch "${reconciled_marker}"
}

move_to_s3() {
    local file="$1" name before size s3_size now merged
    name="$(basename "${file}")"
    before="$(stat -c '%s %Z' "${file}")" || return 0
    size="${before% *}"
    now="$(date +%s)"
    (( now - ${before#* } >= idle_seconds )) || return 0

    s3_size=0
    [[ -f "${s3_dir}/${name}" ]] && s3_size="$(stat -c %s "${s3_dir}/${name}")"

    if (( size > s3_size )); then
        # the staging file holds real data from s3_size on; before that it may be a placeholder
        merged="${work_dir}/${name}"
        {
            if (( s3_size > 0 )); then head -c "${s3_size}" "${s3_dir}/${name}"; fi
            tail -c +"$(( s3_size + 1 ))" "${file}"
        } > "${merged}" || { rm -f "${merged}"; return 1; }
        if [[ "$(stat -c %s "${merged}")" != "${size}" ]]; then
            echo "Not moving ${name}: built ${size} bytes but got $(stat -c %s "${merged}")"
            rm -f "${merged}"
            return 1
        fi
        touch -r "${file}" "${merged}"
        if ! cp --preserve=timestamps "${merged}" "${s3_dir}/.${name}.tmp" ||
            ! mv -f "${s3_dir}/.${name}.tmp" "${s3_dir}/${name}"; then
            echo "Could not write ${name} to ${s3_dir}"
            rm -f "${merged}" "${s3_dir}/.${name}.tmp"
            return 1
        fi
        rm -f "${merged}"
        echo "Moved ${name} to S3: ${s3_size} -> ${size} bytes"
        s3_size="${size}"
    fi

    # a hub appended while this ran: leave it for the next pass
    [[ "$(stat -c '%s %Z' "${file}")" == "${before}" ]] || return 0
    placeholder "${file}" "${s3_size}"
}

pass() {
    if ! mountpoint -q "${s3_mount}"; then
        echo "${s3_mount} is not mounted; leaving minimal logs on this disk"
        return 0
    fi
    mkdir -p "${s3_dir}" "${work_dir}" || return 1
    reconcile
    local file
    for file in "${staging_dir}"/*_minimal.goby; do
        [[ -f "${file}" ]] || continue
        # placeholders take no space and S3 already holds what they stand for
        [[ "$(stat -c %b "${file}")" == "0" ]] && continue
        move_to_s3 "${file}"
    done
}

mkdir -p "${staging_dir}" || exit 1
exec 9> "${staging_dir}/.s3_move.lock"
if [[ -z "${loop}" ]]; then
    flock 9
    pass
    exit $?
fi

while true; do
    flock 9
    pass
    flock -u 9
    sleep "${loop}"
done
