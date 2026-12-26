#!/bin/sh
# In the redivivus image (scripts/docker.sh redivivus-arm32-run <game-dir>, issue #206): the 32-bit
# ARM d2host of redivivus-arm32 started under qemu's user emulation with the game's files, for
# SECONDS (60), with what it says kept in build/redivivus/arm32<OPT>/run.txt. Whether the game's
# code from source, compiled for ARM at 32 bits, comes up and holds its tick: not a session.
# (qemu's processor is an ARMv7 one: the game's code is built for ARMv6K, but this system's C
# library and loader are ARMv7's, and an ARM11 stops at their first instruction.)
set -u
out="build/redivivus/arm32${OPT:-}"
bin="$out/b/${BIN:-d2host}"
[ -x "$bin" ] || { echo "no $bin: scripts/docker.sh redivivus-arm32 first"; exit 1; }
home="$out/home"
rm -rf "$home"; mkdir -p "$home"
echo "d2host under qemu-arm for ${SECONDS_RUN:-60} s (MPQs in /game)"
D2_MPQ_DIR=/game D2_INSTALL_DIR="$PWD/$home" XDG_DATA_HOME="$PWD/$home" LD_LIBRARY_PATH="$PWD/$out/b" \
    timeout -s INT "${SECONDS_RUN:-60}" qemu-arm -cpu "${QEMU_CPU:-cortex-a7}" -L /usr/arm-linux-gnueabihf "$bin" ${ARGS:-} > "$out/run.txt" 2>&1
code=$?
echo "status $code (124: it ran until it was stopped)"
tail -40 "$out/run.txt"
ls -la "$home" 2>/dev/null | tail -8
