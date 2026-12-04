# Raspberry Pi 4 / CM4 bootloader update

- `bootloader/pieeprom.upd`, `bootloader/pieeprom.sig`: bootloader 2026-11-17 with `bootloader/boot.conf` (stock defaults plus `BOOT_ORDER=0xf25641`). The image build places them on the boot partition, and the bootloader installs the update on its next boot. New CM4s that will not boot our cards from the SD slot as delivered work after this rewrite. The `.sig` timestamp is the bootloader's build timestamp, so each unit applies it at most once.
- Regenerate with `bootloader/make-bootloader-update.sh`.
