#!/usr/bin/env bash
# The red build's ELF (scripts/docker.sh redivivus-ctr: build/redivivus/ctr/b/diablo2.elf)
# started in Azahar for a while (issue #206), on the host. What it printed and the frames its
# scripted run kept come back to build/redivivus/ctr/run/.
#   tools/redivivus/ctr-run.sh [seconds] [script] [cia]
# RED_SCREENS=<seconds>: the console's two screens as they are that long after the start
# (screens-top.bmp, screens-bottom.bmp and in 3D screens-right.bmp; the frames a script keeps are the game's own picture,
# before it is put on a screen).
# RED_FAULT=<seconds>: a fault made on purpose that long after the start (a thread of the port's
# own writes to an unmapped address; compat.c reads red/fault.txt), to show the crash handler.
# RED_READPAST=1: the read-past-the-end case made on purpose at the start (writes red/readpast.txt
# on the card; src/red/red_rt.cpp's red_readpast_start reads 63 bytes from the last byte of a
# mapped region whose next page is not mapped and logs what came back, and a read from the gap
# after, which is refused).
# With a CIA (scripts/docker.sh redivivus-ctr-cia: dist/cia/3ds-d2-red-*.cia) it is that,
# installed in Azahar and started as a console starts it, and not the ELF.
# The game's files are the ones on Azahar's emulated SD card (sdmc:/3ds/3ds-d2/game, where the
# AOT build reads them: scripts/run-game-azahar.sh --install puts them there). The script is one
# of tools/redivivus/scripts (Win32Posix's scripted run: frames kept as .bmp, clicks, quit).
# AZAHAR=<binary> and AZAHAR_SDMC=<sdmc folder> override the portable copy and its card (a lane
# that builds in a clone runs the main checkout's Azahar, where the game files are).
# AZAHAR_RENDERER=vulkan|opengl|software picks the renderer this run writes into Azahar's settings
# (scripts/azahar-renderer.sh); not set, the default by machine — an Intel Mac the software
# renderer, everything else Vulkan.
# CTR_RUN_OUT=<dir> puts what comes back there instead of build/redivivus/ctr/run/.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$ROOT/scripts/azahar-renderer.sh"
. "$ROOT/scripts/azahar-dspfirm.sh"
if [ "${AZAHAR_RENDERER_DRY:-}" = 1 ]; then
    # Says what this run would write into the qt-config.ini beside the emulated SD card, and starts
    # nothing (no fetch, no Azahar).
    azahar_renderer_dry
    echo "target: the qt-config.ini beside the emulated SD card this run starts on"
    exit 0
fi
# Azahar's update check off, for every run: one that asks about an update at its start stops on
# the dialog, and a scripted run stalls there. The setting is [Miscellaneous]
# check_for_update_on_start in the qt-config.ini beside the emulated SD card. Written line by line
# in bash alone — the file's own line ends (CRLF on Windows) are kept, and no tool beyond bash is
# needed; a setting not there yet goes in as a section at the end (Qt reads a repeated group as one).
no_update_check() {
    local cfg="$1" line cr="" seen=0 tmp="$1.new.$$"
    mkdir -p "$(dirname "$cfg")"
    : > "$tmp"
    if [ -f "$cfg" ]; then
        while IFS= read -r line || [ -n "$line" ]; do
            case "$line" in *$'\r') cr=$'\r'; line="${line%"$cr"}" ;; *) cr="" ;; esac
            case "$line" in
                check_for_update_on_start=*)          line="check_for_update_on_start=false"; seen=1 ;;
                check_for_update_on_start\\default=*) line="check_for_update_on_start\\default=false"; seen=1 ;;
            esac
            printf '%s%s\n' "$line" "$cr" >> "$tmp"
        done < "$cfg"
    fi
    if [ "$seen" = 0 ]; then
        printf '[Miscellaneous]%s\ncheck_for_update_on_start=false%s\ncheck_for_update_on_start\\default=false%s\n' "$cr" "$cr" "$cr" >> "$tmp"
    fi
    mv "$tmp" "$cfg"
}

# The machine's 1-minute load average, the first figure, portably: /proc/loadavg on Linux,
# sysctl on macOS — which prints the struct with braces ({ 1.23 1.45 1.67 }), stripped before
# the first figure is taken. Empty where neither says it. (proposal 166: recorded with a run, so
# a verdict can be read against how busy the machine was.)
load_avg() {
    if [ -r /proc/loadavg ]; then
        cut -d' ' -f1 /proc/loadavg
    elif command -v sysctl >/dev/null 2>&1; then
        sysctl -n vm.loadavg 2>/dev/null | tr -d '{}' | awk '{print $1}'
    fi
}

# --fixture GAME_DIR SCRIPT ... runs an ELF suite on one fresh portable card (world first, then
# the scripts in order), judges each run and gives the suite an exit status (the judging is
# tools/redivivus/ctr-judge.sh): 0 where every script PASSes, 1 where one plainly FAILs, 2 where
# the runs are only inconclusive (cut by the cap, or a layout-marked walk miss). Keep the
# pictures and save manifests, discard the card with its Tester. The cap per run is
# FIXTURE_SECONDS where it is set, otherwise the script's own last step twice over plus a
# minute (judge_cap in ctr-judge.sh: the script's clock is the emulated one, which runs slower
# than the wall's under load, and the session close after the quit takes its own time). The
# update check off and the renderer this machine runs with are written into the fresh card's
# qt-config.ini by the same helpers every run uses below (scripts/azahar-renderer.sh).
if [ "${1:-}" = --fixture ]; then
    [ "$#" -ge 3 ] || { echo "usage: $0 --fixture GAME_DIR SCRIPT ..." >&2; exit 1; }
    game="$(cd "$2" && pwd)"
    shift 2
    az="${AZAHAR:-$("$ROOT/scripts/fetch-azahar.sh")}"
    base="$ROOT/build/redivivus/ctr"
    mkdir -p "$base"
    suite="$(mktemp -d "$base/suite.XXXXXX")"
    echo "Fixture results: $suite"
    card="$suite/portable"
    mkdir -p "$card/user/config"
    trap 'rm -rf "$card"' EXIT
    case "$az" in
    */Azahar.app/Contents/MacOS/*)
        cp -R "${az%/Contents/MacOS/*}" "$card/Azahar.app"
        export AZAHAR="$card/Azahar.app/Contents/MacOS/azahar" ;;
    *.AppImage)
        cp "$az" "$card/azahar.AppImage"
        export AZAHAR="$card/azahar.AppImage" ;;
    *) echo "Fixture needs Azahar.app or an AppImage" >&2; exit 1 ;;
    esac
    # The update check off and the renderer this machine runs with, written into the fresh card's
    # qt-config.ini by the same helpers every run uses below (scripts/azahar-renderer.sh); the inner
    # runs write them again before each start.
    no_update_check "$card/user/config/qt-config.ini"
    azahar_renderer_write "$card/user/config/qt-config.ini"
    export AZAHAR_SDMC="$card/user/sdmc"
    # The DSP firmware on the fresh card, as run-game-azahar.sh puts it on the AOT card
    # (scripts/azahar-dspfirm.sh): without it the emulated console has no sound and a
    # sound-marked script reads zero counters.
    azahar_dspfirm "$AZAHAR_SDMC"
    root="$AZAHAR_SDMC/3ds/3ds-d2"
    mkdir -p "$root"
    ln -s "$game" "$root/game"
    save="$root/save/Diablo II/Save"
    . "$ROOT/tools/redivivus/ctr-judge.sh"
    i=0 npass=0 nfail=0 ncut=0 nlayout=0 suite_status=0
    # A name already seen is skipped, with one line saying so (proposal 152): world is run first
    # always, and a list that names it again would run it twice. Tracked in a string, not an
    # associative array — bash 3.2 (a Mac's) has none.
    seen=" "
    for name in world "$@"; do
        case "$seen" in
        *" $name "*)
            echo "fixture: $name named again, skipped"
            continue
            ;;
        esac
        seen="$seen$name "
        [[ "$name" =~ ^[a-zA-Z0-9_-]+$ ]] || exit 1
        script_file="$ROOT/tools/redivivus/scripts/$name.txt"
        [ -f "$script_file" ] || { echo "fixture: no script $script_file" >&2; exit 1; }
        # The cap: FIXTURE_SECONDS where it is set; otherwise the script's own last step says
        # how long it needs — that time twice over plus a minute (judge_cap in ctr-judge.sh,
        # with the why: the emulated clock runs slower than the wall's under load, and the
        # session close after the quit takes its own time).
        if [ -n "${FIXTURE_SECONDS:-}" ]; then
            cap="$FIXTURE_SECONDS"; cap_why="FIXTURE_SECONDS"
        else
            last="$(judge_last_step "$script_file")"
            if [ -n "$last" ]; then
                cap="$(judge_cap "${last%% *}")"
                cap_why="the script's last step at ${last%% *} ms, twice over plus a minute"
            else
                cap=180; cap_why="no step in the script: the old default"
            fi
        fi
        echo "fixture $i-$name: cap $cap s ($cap_why)"
        export CTR_RUN_OUT="$suite/$i-$name"
        run_code=0
        RED_FIXTURE=1 "$ROOT/tools/redivivus/ctr-run.sh" "$cap" "$name" || run_code=$?
        [ -s "$save/Tester.d2s" ] || { echo "Missing fixture character" >&2; exit 1; }
        (cd "$save" && find . -type f -exec shasum -a 256 {} + | LC_ALL=C sort) > "$CTR_RUN_OUT/save.sha256"
        verdict=""; vcode=0
        if verdict="$(judge_run "$name" "$script_file" "$CTR_RUN_OUT")"; then vcode=0; else vcode=$?; fi
        echo "$verdict"
        if [ "$run_code" != 0 ]; then echo "fixture $i-$name: the run itself exited $run_code"; fi
        case "$vcode" in
        0) npass=$((npass + 1)) ;;
        1) nfail=$((nfail + 1)); suite_status=1 ;;
        2) case "$verdict" in
           *LAYOUT*) nlayout=$((nlayout + 1)) ;;
           *) ncut=$((ncut + 1)) ;;
           esac
           if [ "$suite_status" = 0 ]; then suite_status=2; fi ;;
        esac
        i=$((i + 1))
    done
    echo "fixture suite: $i scripts - $npass PASS, $nfail FAIL, $ncut CUT, $nlayout LAYOUT - exit $suite_status"
    exit $suite_status
fi
secs="${1:-90}" script="${2:-title-ctr}"
elf="$ROOT/build/redivivus/ctr/b/diablo2.elf" cia="${3:-}"
if [ -n "$cia" ]; then
    [ -f "$cia" ] || { echo "ctr-run.sh: no $cia" >&2; exit 1; }
    case "$cia" in /*) ;; *) cia="$PWD/$cia" ;; esac
else
    [ -f "$elf" ] || { echo "ctr-run.sh: no $elf (scripts/docker.sh redivivus-ctr)" >&2; exit 1; }
fi
if [ -n "${AZAHAR:-}" ]; then
    AZ="$AZAHAR"
    case "$AZ" in /*) ;; *) AZ="$PWD/$AZ" ;; esac
else
    AZ="$("$ROOT/scripts/fetch-azahar.sh")"
fi
if [ -n "${AZAHAR_SDMC:-}" ]; then
    SD="$AZAHAR_SDMC"
else
    # The card of the portable copy: user/sdmc next to the binary, on macOS next to Azahar.app
    # (where Azahar looks for it) — derived as scripts/run-game-azahar.sh derives it (proposal 77:
    # the old glob, one path component short off macOS, found no card there).
    case "$AZ" in
    */Azahar.app/Contents/MacOS/*) SD="${AZ%/Azahar.app/Contents/MacOS/*}/user/sdmc" ;;
    *) SD="$(dirname "$AZ")/user/sdmc" ;;
    esac
fi
[ -d "$SD/3ds/3ds-d2/game" ] || { echo "ctr-run.sh: no game files on the emulated SD card ($SD/3ds/3ds-d2/game): scripts/run-game-azahar.sh --install <game-dir>" >&2; exit 1; }
# The update check off for this run, in the qt-config.ini beside the card this run starts on.
no_update_check "$(dirname "$SD")/config/qt-config.ini"
# The renderer for this run too, in the same file: AZAHAR_RENDERER says it outright, otherwise the
# default by machine (scripts/azahar-renderer.sh).
azahar_renderer_write "$(dirname "$SD")/config/qt-config.ini"
# The DSP firmware on the card, as run-game-azahar.sh puts it on the AOT card
# (scripts/azahar-dspfirm.sh): without it the emulated console has no sound.
azahar_dspfirm "$SD"
red="$SD/3ds/3ds-d2/red" out="${CTR_RUN_OUT:-$ROOT/build/redivivus/ctr/run}"
rm -rf "$out"; mkdir -p "$out" "$red"
logs="$SD/3ds/3ds-d2/logs"   # (the port's one log, the AOT build's too: an earlier run's is put aside, not removed)
if [ -z "${RED_KEEP_SESSION:-}" ] && { [ -f "$logs/game.log" ] || [ -f "$logs/stderr.txt" ]; }; then
    old="$ROOT/build/azahar-old/$(date +%Y%m%d-%H%M%S)-red"; mkdir -p "$old"
    mv "$logs/game.log" "$logs/stderr.txt" "$old"/ 2>/dev/null || true
fi
rm -f "$red"/*.bmp "$red"/screens* "$red"/fault.txt "$red"/readpast.txt
[ -z "${RED_SCREENS:-}" ] || echo "$RED_SCREENS" > "$red/screens.txt"
[ -z "${RED_FAULT:-}" ] || echo "$RED_FAULT" > "$red/fault.txt"
[ -z "${RED_READPAST:-}" ] || echo 1 > "$red/readpast.txt"
# (A script with input of the port's own kind beside it, <script>.input.txt: red_input.cpp reads it.)
# (And one with the port's own autoplay beside it, <script>.autoplay.txt: the port's autoplay.txt,
# where an AOT run's is put aside and put back.)
ap="$SD/3ds/3ds-d2/autoplay.txt"
[ ! -f "$ap" ] || [ -f "$ap.aside" ] || mv "$ap" "$ap.aside"
rm -f "$ap"
[ ! -f "$ROOT/tools/redivivus/scripts/$script.autoplay.txt" ] || cp "$ROOT/tools/redivivus/scripts/$script.autoplay.txt" "$ap"
# (And the port's settings.txt, which both builds read and write: a run starts from the script's
# own, <script>.settings.txt, or from none, and what was on the card is put back after.)
st="$SD/3ds/3ds-d2/settings.txt"
[ ! -f "$st" ] || [ -f "$st.aside" ] || mv "$st" "$st.aside"
rm -f "$st"
[ ! -f "$ROOT/tools/redivivus/scripts/$script.settings.txt" ] || cp "$ROOT/tools/redivivus/scripts/$script.settings.txt" "$st"
# (And the last run's log with the reports kept on the card: a run that was ended here before the
# game closed is a session that did not end in order, which the next start keeps as a report and
# asks a person about. RED_KEEP_SESSION=1 leaves both, to show that very thing.)
rp="$SD/3ds/3ds-d2/reports"
if [ -z "${RED_KEEP_SESSION:-}" ]; then
    [ ! -d "$rp" ] || [ -d "$rp.aside" ] || mv "$rp" "$rp.aside"
fi
rm -f "$red/input.txt"
[ ! -f "$ROOT/tools/redivivus/scripts/$script.input.txt" ] || cp "$ROOT/tools/redivivus/scripts/$script.input.txt" "$red/input.txt"
# (The characters are the AOT build's folder's too, so nothing there is removed but the one the
# scripts make: a script that makes "Tester" finds no other of that name.)
rm -rf "$red/Save"
[ -n "${RED_FIXTURE:-}" ] || rm -f "$SD/3ds/3ds-d2/save/Diablo II/Save"/Tester.*
cp "$ROOT/tools/redivivus/scripts/$script.txt" "$red/script.txt"
# (A copy under a name of this run's own: the instance started for it is found by that name, and
# no other Azahar on this machine is touched.)
run="$ROOT/build/redivivus/ctr/run-$$.elf"; [ -n "$cia" ] || cp "$elf" "$run"
# The instance this run starts is this run's to end, however the run ends: found by the copy's
# name in its command line (no other Azahar on this machine is touched), told to end, and killed
# if it has not: an Azahar whose program hangs or faults does not end when asked.
mine() {
    if [ -n "${keep_run:-}" ]; then pgrep -f "[Aa]zahar.*0d2d3e00/content" 2>/dev/null || true
    else pgrep -f "[Aa]zahar.* $run\$" 2>/dev/null || pgrep -f "[Aa]zahar.*$run" 2>/dev/null || true; fi
}
end_mine() {
    local pids; pids="$(mine)"
    [ -n "$pids" ] || { [ -n "${keep_run:-}" ] || rm -f "$run"; return 0; }
    kill $pids 2>/dev/null || true
    for _ in 1 2 3 4 5; do sleep 1; [ -z "$(mine)" ] && break; done
    pids="$(mine)"; [ -z "$pids" ] || kill -9 $pids 2>/dev/null || true
    sleep 1
    [ -z "$(mine)" ] || echo "ctr-run.sh: an Azahar of this run is still there: $(mine | tr '\n' ' ')" >&2
    [ -n "${keep_run:-}" ] || rm -f "$run"
}
# A fixture's optional <script>.controller.sh runs from the repository root
# with the leg's output directory as $1. Use exec so its PID is the controller's.
controller="$ROOT/tools/redivivus/scripts/$script.controller.sh"
controller_pid="" result=""
if [ -n "${RED_FIXTURE:-}" ] && [ -f "$controller" ]; then result=pending; fi
end_controller() {
    [ -n "$controller_pid" ] || return 0
    kill "$controller_pid" 2>/dev/null || true
    for _ in 1 2 3; do
        kill -0 "$controller_pid" 2>/dev/null || break
        sleep 1
    done
    kill -9 "$controller_pid" 2>/dev/null || true
    wait "$controller_pid" 2>/dev/null || true
    controller_pid=""
}
trap 'end_controller; end_mine' EXIT
trap 'exit 130' INT TERM HUP
# How many Azahar processes are running that are not this run's own (mine): counted, not named —
# another session's command line is not this run's to record (proposal 166). The pattern is the
# one the lab's agent uses to see the emulators on a machine (src/agent/main.ts, emulators()).
others_now() {
    local all own
    all="$( { pgrep -f -i 'azahar(\.app/Contents/MacOS/|\.AppImage|[^[:space:]]*\.exe)' 2>/dev/null || true; } | wc -l | tr -d ' ')"
    own="$(mine | wc -l | tr -d ' ')"
    echo $(( all > own ? all - own : 0 ))
}
# The machine's load and the other emulators on it, at the run's start — before this run has an
# emulator of its own up, so mine() is empty here — and again at its end, written into
# run-status.txt below (proposal 166).
load_start="$(load_avg)"
others_start="$(others_now)"
if [ -n "$cia" ]; then
    # The CIA installed (azahar -i stays open after: ended once the title's content is there), and
    # its content is what is started. The red build's title is 0xD2D3E (tools/redivivus/ctr-cia.sh).
    content="$(dirname "$SD")/sdmc/Nintendo 3DS/00000000000000000000000000000000/00000000000000000000000000000000/title/00040000/0d2d3e00/content"
    rm -rf "$content"
    "$AZ" -i "$cia" > "$out/install.txt" 2>&1 &
    ipid=$!
    for _ in $(seq 1 120); do
        ls "$content"/*.app >/dev/null 2>&1 && grep -q "Installed CIA successfully" "$out/install.txt" && break
        kill -0 "$ipid" 2>/dev/null || break
        sleep 0.5
    done
    sleep 1
    kill "$ipid" 2>/dev/null || true; sleep 2; kill -9 "$ipid" 2>/dev/null || true; wait "$ipid" 2>/dev/null || true
    run="$(ls -t "$content"/*.app 2>/dev/null | head -1)"
    [ -n "$run" ] || { echo "ctr-run.sh: $cia was not installed:" >&2; tail -5 "$out/install.txt" >&2; run=/nonexistent; exit 1; }
    echo "installed: ${run#$(dirname "$SD")/}"
    keep_run=1
fi
case "$AZ" in
*/Azahar.app/Contents/MacOS/*) open -n "${AZ%/Contents/MacOS/*}" --args "$run" ;;
*) "$AZ" "$run" & ;;
esac
sleep 1
pids="$(mine)"
echo "Azahar pid: $pids"
echo "the red build in Azahar for $secs s (script $script)"
# The loop ends when the session closed, when this run's emulator is gone (after it was seen:
# a run whose program faulted does not sleep out the cap), or when the cap expires. What
# happened is recorded in run-status.txt for the judging (ctr-judge.sh), with the machine's load
# and the other emulators on it at the run's start and end (proposal 166).
closed=0 capped=0 gone=0 seen=0 wall=0
[ -z "$pids" ] || seen=1
for tick in $(seq 1 "$secs"); do
    sleep 1
    wall=$tick
    if [ -f "$logs/game.log" ] && grep -q '^session: closed' "$logs/game.log" 2>/dev/null; then
        closed=1
    fi
    pids="$(mine)"
    if [ -n "$pids" ]; then
        seen=1
        if [ "$result" = pending ] && [ "$closed" = 0 ] && [ -s "$logs/game.log" ]; then
            (cd "$ROOT" && exec bash "$controller" "$out") > "$out/controller.log" 2>&1 &
            controller_pid=$!; result=running
            echo "Controller pid: $controller_pid"
        fi
    elif [ "$seen" = 1 ]; then
        gone=1
    fi
    if [ -n "$controller_pid" ] && ! kill -0 "$controller_pid" 2>/dev/null; then
        result=0
        wait "$controller_pid" || result=$?
        controller_pid=""
    fi
    [ "$gone" = 0 ] || break
    if [ "$closed" = 1 ] && [ -z "$controller_pid" ]; then break; fi
done
if [ "$result" = pending ] || [ "$result" = running ]; then
    if [ "$gone" = 1 ]; then result=gone
    elif [ -n "$controller_pid" ] || [ "$closed" = 0 ]; then result=cap
    else result=unstarted; fi
fi
if [ "$gone" = 0 ] && { [ "$closed" = 0 ] || [ "$result" = cap ]; }; then capped=1; fi
end_controller
end_mine
# A session run to its close on the project's own copy (not a fixture's card, not an AZAHAR named
# from outside): an earlier Azahar version this one's card was copied from has done its part.
if [ "$closed" = 1 ] && [ -z "${AZAHAR:-}" ]; then "$ROOT/scripts/fetch-azahar.sh" --ran-clean || true; fi
load_end="$(load_avg)"
others_end="$(others_now)"
{
    echo "cap=$secs"
    echo "capped=$capped"
    echo "gone=$gone"
    echo "wall=$wall"
    if [ -n "$result" ]; then echo "controller=$result"; fi
    echo "load_start=$load_start"
    echo "others_start=$others_start"
    echo "load_end=$load_end"
    echo "others_end=$others_end"
} > "$out/run-status.txt"
cp "$logs/game.log" "$logs/stderr.txt" "$out"/ 2>/dev/null || true
rm -f "$ap"; [ ! -f "$ap.aside" ] || mv "$ap.aside" "$ap"
cp "$st" "$out/settings-after.txt" 2>/dev/null || true
rm -f "$st"; [ ! -f "$st.aside" ] || mv "$st.aside" "$st"
if [ -z "${RED_KEEP_SESSION:-}" ]; then
    [ ! -d "$rp" ] || { ls "$rp" > "$out/reports-kept.txt" 2>/dev/null; rm -rf "$rp"; }
    [ ! -d "$rp.aside" ] || mv "$rp.aside" "$rp"
fi
cp "$red"/*.bmp "$out"/ 2>/dev/null || true
if [ -n "${RED_SCREENS:-}" ] && { [ ! -s "$red/screens-top.raw" ] || [ ! -s "$red/screens-bottom.raw" ]; }; then
    echo "Missing screen capture at ${RED_SCREENS}s (requires a drawn frame before exit)" >&2
    exit 1
fi
for f in "$red"/screens-*.raw; do
    [ -f "$f" ] || continue
    python3 -I - "$f" "$out/$(basename "${f%.raw}").bmp" <<'PY'
import struct, sys
d = open(sys.argv[1], 'rb').read()
if len(d) < 12:
    sys.exit('Incomplete screen header in ' + sys.argv[1])
w, h, fmt = struct.unpack('<III', d[:12]); d = d[12:]
bpp = {0: 4, 1: 3}.get(fmt, 2)
if not w or not h or len(d) != w * h * bpp:
    sys.exit('Incomplete screen data in ' + sys.argv[1])
# The buffer is the screen on its side: w is the screen's height, h its width, columns first.
W, H = h, w
rows = []
for y in range(H):
    row = bytearray()
    for x in range(W):
        o = (x * w + (w - 1 - y)) * bpp
        px = d[o:o + bpp]
        if fmt == 0: b, g, r = px[1], px[2], px[3]
        elif fmt == 1: b, g, r = px[0], px[1], px[2]
        else:
            v = px[0] | px[1] << 8
            if fmt == 2: r, g, b = (v >> 11) << 3, ((v >> 5) & 63) << 2, (v & 31) << 3
            else: r, g, b = ((v >> 11) & 31) << 3, ((v >> 6) & 31) << 3, ((v >> 1) & 31) << 3
        row += bytes((b, g, r))
    row += b'\0' * (-len(row) % 4)
    rows.append(bytes(row))
body = b''.join(reversed(rows))
open(sys.argv[2], 'wb').write(b'BM' + struct.pack('<IHHI', 54 + len(body), 0, 0, 54) + struct.pack('<IiiHHIIiiII', 40, W, H, 1, 24, 0, len(body), 2835, 2835, 0, 0) + body)
print('%s: %dx%d, format %d' % (sys.argv[2].rsplit('/', 1)[-1], W, H, fmt))
PY
done
echo "--- game.log"; tail -40 "$out/game.log" 2>/dev/null || echo "(none: the program did not reach its start)"
echo "--- stderr.txt"; tail -20 "$out/stderr.txt" 2>/dev/null || true
ls -la "$out" | tail -n +2
echo "Azahar instances of this run left: $(mine | wc -l | tr -d ' ')"
