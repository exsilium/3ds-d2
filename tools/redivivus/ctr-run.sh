#!/usr/bin/env bash
# The red build's ELF (scripts/docker.sh redivivus-ctr: build/redivivus/ctr/b/diablo2.elf)
# started in Azahar for a while (issue #206), on the host. What it printed and the frames its
# scripted run kept come back to build/redivivus/ctr/run/.
#   tools/redivivus/ctr-run.sh [seconds] [script]
# The game's files are the ones on Azahar's emulated SD card (sdmc:/3ds/3ds-d2/game, where the
# AOT build reads them: scripts/run-game-azahar.sh --install puts them there). The script is one
# of tools/redivivus/scripts (Win32Posix's scripted run: frames kept as .bmp, clicks, quit).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
secs="${1:-90}" script="${2:-title-ctr}"
elf="$ROOT/build/redivivus/ctr/b/diablo2.elf"
[ -f "$elf" ] || { echo "ctr-run.sh: no $elf (scripts/docker.sh redivivus-ctr)" >&2; exit 1; }
AZ="$("$ROOT/scripts/fetch-azahar.sh")"
SD="$(dirname "$(dirname "$AZ")")"; SD="${SD%/Azahar.app/Contents}"
SD="$(ls -d "$(dirname "${AZ%/Azahar.app/*}")"/*/user/sdmc 2>/dev/null | head -1)"
[ -d "$SD/3ds/3ds-d2/game" ] || { echo "ctr-run.sh: no game files on the emulated SD card ($SD/3ds/3ds-d2/game): scripts/run-game-azahar.sh --install <game-dir>" >&2; exit 1; }
red="$SD/3ds/3ds-d2/red" out="$ROOT/build/redivivus/ctr/run"
rm -rf "$out"; mkdir -p "$out" "$red"
rm -f "$red"/*.bmp "$red"/log.txt "$red"/err.txt
# (The run's characters are its own: a script that makes one finds no other of its name.)
rm -rf "$red/Save"
cp "$ROOT/tools/redivivus/scripts/$script.txt" "$red/script.txt"
# (A copy under a name of this run's own: the instance started for it is found by that name, and
# no other Azahar on this machine is touched.)
run="$ROOT/build/redivivus/ctr/run-$$.elf"; cp "$elf" "$run"
# The instance this run starts is this run's to end, however the run ends: found by the copy's
# name in its command line (no other Azahar on this machine is touched), told to end, and killed
# if it has not: an Azahar whose program hangs or faults does not end when asked.
mine() { pgrep -f "[Aa]zahar.* $run\$" 2>/dev/null || pgrep -f "[Aa]zahar.*$run" 2>/dev/null || true; }
end_mine() {
    local pids; pids="$(mine)"
    [ -n "$pids" ] || { rm -f "$run"; return 0; }
    kill $pids 2>/dev/null || true
    for _ in 1 2 3 4 5; do sleep 1; [ -z "$(mine)" ] && break; done
    pids="$(mine)"; [ -z "$pids" ] || kill -9 $pids 2>/dev/null || true
    sleep 1
    [ -z "$(mine)" ] || echo "ctr-run.sh: an Azahar of this run is still there: $(mine | tr '\n' ' ')" >&2
    rm -f "$run"
}
trap end_mine EXIT
trap 'exit 130' INT TERM HUP
case "$AZ" in
*/Azahar.app/Contents/MacOS/*) open -n "${AZ%/Contents/MacOS/*}" --args "$run" ;;
*) "$AZ" "$run" & ;;
esac
echo "the red build in Azahar for $secs s (script $script)"
for _ in $(seq 1 "$secs"); do
    sleep 1
    [ -f "$red/log.txt" ] && grep -q '^red: ended' "$red/log.txt" 2>/dev/null && break
done
end_mine
cp "$red"/log.txt "$red"/err.txt "$out"/ 2>/dev/null || true
cp "$red"/*.bmp "$out"/ 2>/dev/null || true
echo "--- log.txt"; tail -40 "$out/log.txt" 2>/dev/null || echo "(none: the program did not reach its start)"
echo "--- err.txt"; tail -20 "$out/err.txt" 2>/dev/null || true
ls -la "$out" | tail -n +2
echo "Azahar instances of this run left: $(mine | wc -l | tr -d ' ')"
