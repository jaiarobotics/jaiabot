#!/bin/bash

# Flash the BIO payload board from the firmware next to this script. Runs on the bot, either by
# hand or from the jaiabot-embedded postinst; installed as .../stm32/bio_payload/uart/upload.sh.
#
# Usage: upload.sh [--if-changed] [--port DEV] [--baud N]
#   --if-changed  skip the flash if this firmware is what was last flashed (see FLASHED_RECORD)

set -euo pipefail

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

SERIAL_PORT="/dev/bio-payload"
BAUD="115200"
IF_CHANGED=false
FLASHED_RECORD="/var/lib/jaiabot/stm32/bio_payload.sha256"

while [[ $# -gt 0 ]]; do
    case "$1" in
        --if-changed) IF_CHANGED=true; shift ;;
        --port)       SERIAL_PORT="$2"; shift 2 ;;
        --baud)       BAUD="$2"; shift 2 ;;
        *)            echo "ERROR: unknown argument: $1" >&2; exit 1 ;;
    esac
done

as_root() {
    if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi
}

BIN="${script_dir}/bio_payload.bin"
if [ ! -f "${BIN}" ]; then
    echo "ERROR: ${BIN} not found" >&2
    exit 1
fi

FIRMWARE_HASH=$(sha256sum "${BIN}" | awk '{print $1}')
if [ "${IF_CHANGED}" = true ] && [ -f "${FLASHED_RECORD}" ] && \
       [ "$(cat "${FLASHED_RECORD}")" = "${FIRMWARE_HASH}" ]; then
    echo "BIO payload firmware unchanged since the last flash (${FIRMWARE_HASH:0:12}), skipping"
    exit 0
fi

if [ ! -f /etc/jaiabot/jaia.env ]; then
    echo "ERROR: /etc/jaiabot/jaia.env not found" >&2
    exit 1
fi
# shellcheck disable=SC1091
source /etc/jaiabot/jaia.env
PLATFORM="bot${jaia_bot_id}_fleet${jaia_fleet_id}"

work_dir=$(mktemp -d)

# Prefer the packaged stm32flash; a build tree deployed without the package carries the source
STM32FLASH=$(command -v stm32flash || true)
if [ -z "${STM32FLASH}" ]; then
    echo "Building stm32flash from ${script_dir}/stm32flash-0.7.tar.gz ..."
    tar -xzf "${script_dir}/stm32flash-0.7.tar.gz" -C "${work_dir}"
    make -C "${work_dir}/stm32flash-0.7" >/dev/null
    STM32FLASH="${work_dir}/stm32flash-0.7/stm32flash"
fi

# With no BOOT0 strap the bootloader is entered by a command that jaiabot_sensors relays
if ! systemctl is-active --quiet jaiabot_sensors; then
    echo "Starting jaiabot_sensors to relay the bootloader command ..."
    as_root systemctl start jaiabot_sensors
    sleep 5
fi

SENSORS_STOPPED=0
cleanup() {
    local status=$?
    if [ "${SENSORS_STOPPED}" -eq 1 ]; then
        echo "Restarting jaiabot_sensors ..."
        as_root systemctl restart jaiabot_sensors || \
            echo "ERROR: failed to restart jaiabot_sensors - start it with 'sudo systemctl restart jaiabot_sensors'" >&2
    fi
    rm -rf "${work_dir}"
    [ "${status}" -ne 0 ] && echo "ERROR: BIO payload flash failed (exit ${status})" >&2
    return 0
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

echo "Commanding the payload board into bootloader mode ..."
GOBY_TOOL_LOAD_SHARED_LIBRARY=${GOBY_TOOL_LOAD_SHARED_LIBRARY:-$(ls /usr/lib/*/libjaiabot_messages.so.1 | head -n 1)}
export GOBY_TOOL_LOAD_SHARED_LIBRARY
goby zeromq publish jaiabot_sensors::mcu_command \
    jaiabot.sensor.protobuf.SensorRequest 'time: 0 mcu_command: ENTER_BOOTLOADER_MODE' \
    --interprocess "platform: \"${PLATFORM}\""
sleep 1

# so it can't talk over the serial line mid-flash
echo "Stopping jaiabot_sensors ..."
as_root systemctl stop jaiabot_sensors
SENSORS_STOPPED=1

reset_board() {
    # the payload board's USB serial adapter is on bus 1; re-authorizing the bus re-enumerates it
    echo '0' | as_root tee /sys/bus/usb/devices/usb1/authorized >/dev/null
    sleep 3
    echo '1' | as_root tee /sys/bus/usb/devices/usb1/authorized >/dev/null
    sleep 3
}

echo "Resetting the payload board ..."
reset_board

echo "Flashing ${SERIAL_PORT} @ ${BAUD} ..."
as_root "${STM32FLASH}" -w "${BIN}" -v -b "${BAUD}" -g 0x08000000 "${SERIAL_PORT}"

as_root mkdir -p "$(dirname "${FLASHED_RECORD}")"
echo "${FIRMWARE_HASH}" | as_root tee "${FLASHED_RECORD}" >/dev/null
echo "Recorded flashed firmware ${FIRMWARE_HASH:0:12} in ${FLASHED_RECORD}"

echo "Resetting the payload board ..."
reset_board

echo "BIO payload board flashed successfully"
