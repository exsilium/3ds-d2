#!/usr/bin/env bash
# The red build's ELF (scripts/docker.sh redivivus-ctr: build/redivivus/ctr/b/diablo2.elf)
# started in Azahar for a while (issue #206), on the host. What it printed and the frames its
# scripted run kept come back to build/redivivus/ctr/run/.
#   tools/redivivus/ctr-run.sh [seconds] [script] [cia]
# RED_SCREENS=<seconds>: the console's two screens as they are that long after the start
# (screens-top.bmp, screens-bottom.bmp and in 3D screens-right.bmp; the frames a script keeps are the game's own picture,
# before it is put on a screen).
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

# --fixture GAME_DIR SCRIPT ... runs an ELF suite on one fresh portable card.
# Keep the pictures and save manifests, discard the card with its Tester.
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
    root="$AZAHAR_SDMC/3ds/3ds-d2"
    mkdir -p "$root"
    ln -s "$game" "$root/game"
    save="$root/save/Diablo II/Save"
    i=0
    for name in world "$@"; do
        [[ "$name" =~ ^[a-zA-Z0-9_-]+$ ]] || exit 1
        export CTR_RUN_OUT="$suite/$i-$name"
        RED_FIXTURE=1 "$ROOT/tools/redivivus/ctr-run.sh" "${FIXTURE_SECONDS:-180}" "$name"
        [ -s "$save/Tester.d2s" ] || { echo "Missing fixture character" >&2; exit 1; }
        (cd "$save" && find . -type f -exec shasum -a 256 {} + | LC_ALL=C sort) > "$CTR_RUN_OUT/save.sha256"
        i=$((i + 1))
    done
    exit 0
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
red="$SD/3ds/3ds-d2/red" out="${CTR_RUN_OUT:-$ROOT/build/redivivus/ctr/run}"
rm -rf "$out"; mkdir -p "$out" "$red"
logs="$SD/3ds/3ds-d2/logs"   # (the port's one log, the AOT build's too: an earlier run's is put aside, not removed)
if [ -z "${RED_KEEP_SESSION:-}" ] && { [ -f "$logs/game.log" ] || [ -f "$logs/stderr.txt" ]; }; then
    old="$ROOT/build/azahar-old/$(date +%Y%m%d-%H%M%S)-red"; mkdir -p "$old"
    mv "$logs/game.log" "$logs/stderr.txt" "$old"/ 2>/dev/null || true
fi
rm -f "$red"/*.bmp "$red"/screens*
[ -z "${RED_SCREENS:-}" ] || echo "$RED_SCREENS" > "$red/screens.txt"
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
trap end_mine EXIT
trap 'exit 130' INT TERM HUP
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
echo "Azahar pid: $(mine)"
echo "the red build in Azahar for $secs s (script $script)"
for _ in $(seq 1 "$secs"); do
    sleep 1
    [ -f "$logs/game.log" ] && grep -q '^session: closed' "$logs/game.log" 2>/dev/null && break
done
end_mine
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
