#!/bin/sh
# In the redivivus image (scripts/docker.sh redivivus-arm32-run <game-dir>, issue #206): the 32-bit
# ARM d2host of redivivus-arm32 started under qemu's user emulation with the game's files, for
# SECONDS (60), with what it says kept in build/redivivus/arm32<OPT>/run.txt. Whether the game's
# code from source, compiled for ARM at 32 bits, comes up and holds its tick: not a session.
# (qemu's processor is an ARMv7 one: the game's code is built for ARMv6K, but this system's C
# library and loader are ARMv7's, and an ARM11 stops at their first instruction.)
set -u
if [ "${WHAT:-server}" = game ]; then
    # The whole game: SDL's dummy video and audio (a frame is drawn to memory, and
    # Win32Posix's scripted run saves the ones its script asks for), the software renderer.
    out="build/redivivus/arm32-game${CC:+-$CC}${OPT:-}"
    bin="$out/b/${BIN:-diablo2}"
    [ -x "$bin" ] || { echo "no $bin: WHAT=game scripts/docker.sh redivivus-arm32 first"; exit 1; }
    home="$PWD/$out/home" shots="$PWD/$out/shots"
    rm -rf "$home" "$shots"; mkdir -p "$home" "$shots"
    # Measurement runs (issue #206, task 51): marker files in build/redivivus/ ask for what
    # scripts/docker.sh cannot forward into the container. framelog.on exports D2_FRAMELOG=1,
    # which patches/0011-framelog.patch answers with a frame and CPU line every 10 s;
    # save-from/ is copied into the run's home as it is (a copy; the machine's own saves are
    # never read from here), so its layout decides where the run's save folder lands.
    [ -f build/redivivus/framelog.on ] && export D2_FRAMELOG=1
    [ -d build/redivivus/save-from ] && cp -R build/redivivus/save-from/. "$home/"
    script="$PWD/tools/redivivus/scripts/${SCRIPT:-title}.txt"
    [ -f "$script" ] || { echo "no script $script"; exit 1; }
    # (Its shots are named beside the script's own folder: a copy of it in the shots' folder.)
    cp "$script" "$shots/script.txt"
    echo "diablo2 under qemu-arm for ${SECONDS_RUN:-240} s, script ${SCRIPT:-title}"
    ( cd "$shots" && CPU_OUT="$shots/cpu.txt" D2_MPQ_DIR=/game D2_INSTALL_DIR="$home" XDG_DATA_HOME="$home" HOME="$home" \
        SDL_VIDEODRIVER=dummy SDL_AUDIODRIVER=dummy D2_POSIX_SCRIPT="$shots/script.txt" \
        python3 -I -c 'import os, resource, subprocess, sys
r = subprocess.call(sys.argv[1:])
u = resource.getrusage(resource.RUSAGE_CHILDREN)
open(os.environ["CPU_OUT"], "w").write("%.1f user, %.1f system" % (u.ru_utime, u.ru_stime))
sys.exit(r)' timeout -s INT "${SECONDS_RUN:-240}" qemu-arm -cpu "${QEMU_CPU:-cortex-a7}" -L /usr/arm-linux-gnueabihf \
        -E LD_LIBRARY_PATH=/opt/armhf/usr/lib/arm-linux-gnueabihf "$PWD/../b/${BIN:-diablo2}" -w -nogl ${ARGS:-} ) > "$out/run.txt" 2>&1
    echo "status $? (124: it ran until it was stopped)"
    # What the run cost the host: the processor's seconds qemu used for it (a script runs at the
    # game's own clock, so two builds run the same script for the same time, and the seconds
    # are their work set side by side).
    echo "processor time, seconds: $(cat "$shots/cpu.txt" 2>/dev/null)"
    tail -25 "$out/run.txt"
    ls -la "$shots"
    exit 0
fi
out="build/redivivus/arm32${CC:+-$CC}${OPT:-}"
bin="$out/b/${BIN:-d2host}"
[ -x "$bin" ] || { echo "no $bin: scripts/docker.sh redivivus-arm32 first"; exit 1; }
home="$out/home"
rm -rf "$home"; mkdir -p "$home"
echo "d2host under qemu-arm for ${SECONDS_RUN:=60} s (MPQs in /game)"
D2_MPQ_DIR=/game D2_INSTALL_DIR="$PWD/$home" XDG_DATA_HOME="$PWD/$home" LD_LIBRARY_PATH="$PWD/$out/b" \
    timeout -s INT "${SECONDS_RUN:-60}" qemu-arm -cpu "${QEMU_CPU:-cortex-a7}" -L /usr/arm-linux-gnueabihf "$bin" ${ARGS:-} > "$out/run.txt" 2>&1
code=$?
echo "status $code (124: it ran until it was stopped)"
tail -40 "$out/run.txt"
ls -la "$home" 2>/dev/null | tail -8
