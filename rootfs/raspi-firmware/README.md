# Raspberry Pi 4 / CM4 boot firmware

- `start4.elf`, `fixup4.dat`: from raspberrypi/firmware tag `1.20260915`. Ubuntu 24.04's `linux-firmware-raspi` ships a February 2024 `start4.elf` that cannot boot our GPT cards with bootloader 2025-02-11 or newer (rpi-eeprom issues #654 and #668). The image build installs these over Ubuntu's copies, and `jaiabot-embedded` diverts Ubuntu's copies so `flash-kernel` keeps installing these.
- `bootloader/pieeprom.upd`, `bootloader/pieeprom.sig`: bootloader 2026-11-17 with `bootloader/boot.conf` (stock defaults plus `BOOT_ORDER=0xf25641`). Placed on the boot partition, the bootloader installs it on the next boot. Regenerate with `bootloader/make-bootloader-update.sh`.
