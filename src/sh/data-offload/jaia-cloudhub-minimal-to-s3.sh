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
    local file="$1" name before size s3_size now pending pending_size base known target built
    name="$(basename "${file}")"
    before="$(stat -c '%s %Z' "${file}")" || return 0
    size="${before% *}"
    now="$(date +%s)"
    (( now - ${before#* } >= idle_seconds )) || return 0

    s3_size=0
    [[ -f "${s3_dir}/${name}" ]] && s3_size="$(stat -c %s "${s3_dir}/${name}")"

    # The CloudHub may not delete or rename in S3, so a copy goes straight to its final name,
    # and is kept here until S3 holds all of it: a cut-short upload leaves S3 a shorter copy.
    pending="${work_dir}/${name}"
    pending_size=0
    [[ -f "${pending}" ]] && pending_size="$(stat -c %s "${pending}")"
    base="${s3_dir}/${name}" known="${s3_size}"
    if (( pending_size > s3_size )); then
        base="${pending}" known="${pending_size}"
    fi

    if (( size > known || known > s3_size )); then
        # the staging file holds real data from the last copy S3 held whole on; before that it
        # may be a placeholder
        target=$(( size > known ? size : known ))
        built="${work_dir}/.${name}.build"
        {
            if (( known > 0 )); then head -c "${known}" "${base}"; fi
            if (( size > known )); then tail -c +"$(( known + 1 ))" "${file}"; fi
        } > "${built}" || { rm -f "${built}"; return 1; }
        if [[ "$(stat -c %s "${built}")" != "${target}" ]]; then
            echo "Not moving ${name}: built ${target} bytes but got $(stat -c %s "${built}")"
            rm -f "${built}"
            return 1
        fi
        touch -r "${file}" "${built}"
        mv -f "${built}" "${pending}" || return 1
        if ! cp --preserve=timestamps "${pending}" "${s3_dir}/${name}" ||
            [[ "$(stat -c %s "${s3_dir}/${name}")" != "${target}" ]]; then
            echo "Could not write ${name} to ${s3_dir}; trying again next pass"
            return 1
        fi
        rm -f "${pending}"
        echo "Moved ${name} to S3: ${s3_size} -> ${target} bytes"
        s3_size="${target}"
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
