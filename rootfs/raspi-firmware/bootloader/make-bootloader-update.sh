#!/bin/bash
# Regenerates pieeprom.upd and pieeprom.sig from a stock rpi-eeprom firmware-2711 image and boot.conf.
# Requires rpi-eeprom-config (from the rpi-eeprom package).
#
# Usage: make-bootloader-update.sh <stock pieeprom-YYYY-MM-DD.bin> <bootloader build timestamp>
#
# The build timestamp is the "timestamp" line of `vcgencmd bootloader_version` on a unit running
# that image. Using it as the .sig "ts" means each unit applies a given image at most once.

set -e -u

if [ $# -ne 2 ]; then
    echo "Usage: $0 <stock pieeprom-YYYY-MM-DD.bin> <bootloader build timestamp>" >&2
    exit 1
fi

HERE="$(cd "$(dirname "$0")"; pwd)"
STOCK_IMAGE="$1"
TIMESTAMP="$2"

rpi-eeprom-config --config "$HERE/boot.conf" --out "$HERE/pieeprom.upd" "$STOCK_IMAGE"
printf '%s\nts: %s\n' "$(sha256sum "$HERE/pieeprom.upd" | cut -d' ' -f1)" "$TIMESTAMP" > "$HERE/pieeprom.sig"

rpi-eeprom-config "$HERE/pieeprom.upd"
cat "$HERE/pieeprom.sig"
