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
    # Measurement markers (issue #206, task 69), beside framelog.on above; all off unless the
    # marker file exists, and what scripts/docker.sh cannot forward into the container travels
    # in the marker's own text. procmon.on: a background sampler records every qemu-arm
    # thread's own CPU (utime + stime), current syscall and wchan from /proc every
    # <contents> seconds (2 if empty) into shots/procmon.txt, so a window's per-thread
    # cost can be differenced and seen as running guest code, yielding or sleeping; the
    # sampler's own cost is a few reads a tick. gdbstub.on: qemu's gdbstub (-g 1234) and
    # tools/redivivus/qemu-gdbstub.py in the foreground, with the marker's contents as its
    # extra arguments (--break, --poke, --peek, --poke-at, --unbreak-at, --no-sample): it
    # samples the guest threads' programme counters at each breakpoint hit into
    # shots/pcs.txt, resolved against the binary's symbols, and pokes named globals at
    # runtime — a measurement's nudge; no source is changed.
    procmon_pid=""
    if [ -f build/redivivus/procmon.on ]; then
        (
            pm_out="$shots/procmon.txt"
            pm_every=$(cat build/redivivus/procmon.on 2>/dev/null)
            [ -n "$pm_every" ] || pm_every=2
            : > "$pm_out"
            while :; do
                pm_pid=""
                for p in /proc/[0-9]*; do
                    # qemu-user may rename itself to the guest's name, so match its executable.
                    case $(readlink "$p/exe" 2>/dev/null) in
                        */qemu-arm) pm_pid="${p#/proc/}"; break ;;
                    esac
                done
                if [ -n "$pm_pid" ]; then
                    {
                        echo "t=$(date +%s) pid=$pm_pid"
                        for t in "/proc/$pm_pid/task/"*; do
                            [ -r "$t/stat" ] || continue
                            line=$(cat "$t/stat")
                            rest=${line##*) }   # comm is parenthesised and may hold spaces
                            # $rest starts at field 3 (state); utime and stime are fields 14 and 15.
                            i=0 utime=0 stime=0
                            for f in $rest; do
                                i=$((i + 1))
                                [ "$i" -eq 12 ] && utime=$f
                                [ "$i" -eq 13 ] && stime=$f
                            done
                            # What the thread is doing right now: its current syscall (or
                            # "running") and its wchan, so a window shows whether a thread
                            # burns guest code, yields, or sleeps — not just how much CPU
                            # it used. Reading these costs the sampler a few reads a tick.
                            sc=$(cat "$t/syscall" 2>/dev/null | cut -c1-80)
                            wc=$(cat "$t/wchan" 2>/dev/null)
                            echo "${t##*/} $(cat "$t/comm" 2>/dev/null) $utime $stime | $sc | $wc"
                        done
                    } >> "$pm_out"
                fi
                sleep "$pm_every"
            done
        ) &
        procmon_pid=$!
    fi
    gdbstub=""
    gdb_args=""
    if [ -f build/redivivus/gdbstub.on ]; then
        gdbstub="-g 1234"
        gdb_args=$(cat build/redivivus/gdbstub.on)
    fi
    run_qemu() {
        ( cd "$shots" && CPU_OUT="$shots/cpu.txt" D2_MPQ_DIR=/game D2_INSTALL_DIR="$home" XDG_DATA_HOME="$home" HOME="$home" \
            SDL_VIDEODRIVER=dummy SDL_AUDIODRIVER=dummy D2_POSIX_SCRIPT="$shots/script.txt" \
            python3 -I -c 'import os, resource, subprocess, sys
r = subprocess.call(sys.argv[1:])
u = resource.getrusage(resource.RUSAGE_CHILDREN)
open(os.environ["CPU_OUT"], "w").write("%.1f user, %.1f system" % (u.ru_utime, u.ru_stime))
sys.exit(r)' timeout -s INT "${SECONDS_RUN:-240}" qemu-arm -cpu "${QEMU_CPU:-cortex-a7}" -L /usr/arm-linux-gnueabihf \
            -E LD_LIBRARY_PATH=/opt/armhf/usr/lib/arm-linux-gnueabihf $gdbstub "$PWD/../b/${BIN:-diablo2}" -w -nogl ${ARGS:-} ) > "$out/run.txt" 2>&1
    }
    if [ -n "$gdbstub" ]; then
        run_qemu &
        qemu_job=$!
        set -f
        # shellcheck disable=SC2086
        python3 tools/redivivus/qemu-gdbstub.py --port 1234 --bin "$PWD/$out/b/${BIN:-diablo2}" \
            --out "$shots/pcs.txt" --seconds "${SECONDS_RUN:-240}" $gdb_args
        set +f
        wait "$qemu_job"
        echo "status $? (124: it ran until it was stopped)"
    else
        run_qemu
        echo "status $? (124: it ran until it was stopped)"
    fi
    [ -n "$procmon_pid" ] && kill "$procmon_pid" 2>/dev/null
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
