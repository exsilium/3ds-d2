#!/usr/bin/env bash
# Frame pacing, measured in Azahar without anyone at the controls: a CIA runs
# tests/m4/scripts/smooth-walk.txt (a character into the game, a profiler run
# with the frame trace, 90 s of walking round the Rogue Encampment), Azahar is
# closed after it, and tools/frame_report.py reads the trace.
#
#   scripts/measure-smoothness.sh [--cia <file>] [--out <dir>] [--seconds <n>] [--setting <key=value>]...
#
#   --cia <file>        the CIA (default: the newest in dist/cia/)
#   --out <dir>         where frames.trc, game.log and report.txt go (default build/smooth/<time>)
#   --seconds <n>       how long Azahar runs before it is closed (default 270: boot, menus, the walk)
#   --setting k=v       a line for the emulated card's settings.txt (e.g. bgquantum=0), repeatable
#   --script <file>     another autoplay script (default tests/m4/scripts/smooth-walk.txt)
#   --cpu <percent>     Azahar's emulated CPU clock (default 100). The console's town
#                       frame has almost no slack in its 40 ms; Azahar's has some, so
#                       a change that frees the game's core shows only below 100
#                       (issue #80: 70 left the frame thread as short of time).
#   --save <name>       the save to start from, dist/save/<name>/save (default BeforeCh1End: Act I;
#                       DuringCh2Mid: Act II, Lut Gholein; DuringCh4Mid: Act IV, the Pandemonium
#                       Fortress (with --setting play=stash); BeforeCh2End: Act II finished, for
#                       tests/m4/scripts/act3-load.txt; DuringCh5Mid: Act V, Harrogath with the Frigid
#                       Highlands' waypoint, for tests/m4/scripts/act5-siege.txt). The zips beside them
#                       restore them.
#
# Azahar is slower than the console per guest instruction, so its figures are
# for comparing builds and settings with each other, not the console's own:
# a change that evens the frames here is then checked on the console.
set -euo pipefail
cd "$(dirname "$0")/.."

cia="" out="" seconds=270 script=tests/m4/scripts/smooth-walk.txt save=BeforeCh1End cpu=100 install="" renderer=""
settings=()
while [ $# -gt 0 ]; do
  case "$1" in
    --cia) cia="$2"; shift 2 ;;
    --out) out="$2"; shift 2 ;;
    --seconds) seconds="$2"; shift 2 ;;
    --setting) settings+=("$2"); shift 2 ;;
    --script) script="$2"; shift 2 ;;
    --save) save="$2"; shift 2 ;;
    --cpu) cpu="$2"; shift 2 ;;
    --install) install="$2"; shift 2 ;;
    # Azahar's renderer from this run on: 0 software, 1 OpenGL, 2 Vulkan. Not given: as its settings have it.
    # (An Intel Mac with an AMD GPU can use neither Vulkan nor OpenGL, docs/build-and-run.md: Vulkan
    # there stood 16 minutes at its first buffer and the game never drew, a lab agent's first run.)
    --renderer) renderer="$2"; shift 2 ;;   # the game's files into the emulated card first, where they are not yet (run-game-azahar.sh)
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done
[ -n "$cia" ] || cia=$(ls -t dist/cia/*.cia | head -1)
[ -n "$out" ] || out="build/smooth/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$out"

# The portable copy's SD card (scripts/fetch-azahar.sh), unless AZAHAR_SDMC.
case "$(uname -s)" in
Darwin) user=build/azahar/2127.0.1/azahar-macos-universal-2127.0.1/user ;;   # next to Azahar.app
Linux)  user=build/azahar/2127.0.1/user ;;                                 # next to the AppImage
*)      user=build/azahar/2127.0.1/azahar-windows-msvc-2127.0.1/user ;;
esac
sdmc="${AZAHAR_SDMC:-$user/sdmc}/3ds/3ds-d2"
mkdir -p "$sdmc"
# settings.txt: the measurement's lines only (the checklist's own come from
# the script's "profile").
: > "$sdmc/settings.txt"
# (macOS's bash 3.2 calls an empty array's "${settings[@]}" an unbound variable under set -u.)
if [ ${#settings[@]} -gt 0 ]; then
  for s in "${settings[@]}"; do echo "$s" >> "$sdmc/settings.txt"; done
fi

# Ending what this run started (#224): the runner noted when it was started and its tree, by pid —
# asked first (TERM), killed if still there after a few seconds, checked gone. Never by name:
# another session on this machine may run its own Azahar, and it is not ours to end. (On macOS
# `open` starts Azahar outside this tree; run-game-azahar.sh, ended with the tree, closes the
# Azahar it noted by its own end trap.)
gone() {   # gone <pid>: not there any more, or a zombie (ended, not yet reaped)
  kill -0 "$1" 2>/dev/null || return 0
  case "$(ps -o stat= -p "$1" 2>/dev/null)" in *Z*) return 0 ;; esac
  return 1
}
tree() {   # tree <pid>: the pid and its children, the children first
  local kid
  for kid in $(pgrep -P "$1" 2>/dev/null); do tree "$kid"; done
  echo "$1"
}
stop_mine() {
  if [ -z "${runner:-}" ] || ! kill -0 "$runner" 2>/dev/null; then return 0; fi
  local pids="$(tree "$runner")" p left=""
  if command -v powershell >/dev/null 2>&1; then   # Windows (Git Bash): by the noted pids
    for p in $pids; do powershell -NoProfile -Command "Stop-Process -Id $p -ErrorAction SilentlyContinue" 2>/dev/null || true; done
    sleep 3   # (asked first; what does not end is forced)
    for p in $pids; do powershell -NoProfile -Command "Get-Process -Id $p -ErrorAction SilentlyContinue | Stop-Process -Force" 2>/dev/null || true; done
    return 0
  fi
  kill -TERM $pids 2>/dev/null || true
  for _ in 1 2 3 4 5; do
    left=""
    for p in $pids; do gone "$p" || left="$left $p"; done
    if [ -z "$left" ]; then return 0; fi
    sleep 1
  done
  kill -KILL $left 2>/dev/null || true
  sleep 1
  for p in $left; do gone "$p" || echo "measure-smoothness.sh: pid $p did not end" >&2; done
  return 0
}

# The emulated CPU clock, for this run only (Azahar's own setting, put back after).
config="$(dirname "$(dirname "$(dirname "$sdmc")")")/config/qt-config.ini"
# GNU sed (-b, and -i without a suffix). macOS's own is BSD sed; Homebrew's
# GNU sed (brew install gnu-sed) is gsed there.
SED=sed
if [ "$(uname -s)" = Darwin ]; then
  command -v gsed >/dev/null || { echo "measure-smoothness.sh: needs GNU sed on macOS: brew install gnu-sed" >&2; exit 1; }
  SED=gsed
fi
set_cpu() {
  [ -f "$config" ] || return 0
  local is_default=false
  [ "$1" = 100 ] && is_default=true
  # -b and no ".*": the file's CRLF line ends stay as they are.
  "$SED" -b -i -e "s/^cpu_clock_percentage\\\\default=[a-z]*/cpu_clock_percentage\\\\default=$is_default/" \
         -e "s/^cpu_clock_percentage=[0-9]*/cpu_clock_percentage=$1/" "$config"
}
set_cpu "$cpu"
if [ -n "$renderer" ]; then
  [[ "$renderer" =~ ^[012]$ ]] || { echo "measure-smoothness.sh: --renderer is 0 (software), 1 (OpenGL) or 2 (Vulkan)" >&2; exit 2; }
  if [ -f "$config" ] && grep -q '^graphics_api=' "$config"; then
    "$SED" -b -i -e "s/^graphics_api\\\\default=[a-z]*/graphics_api\\\\default=false/" -e "s/^graphics_api=[0-9]*/graphics_api=$renderer/" "$config"
  else   # no settings yet (the emulator is fetched by the runner below): its first ones
    mkdir -p "$(dirname "$config")"
    printf '[Renderer]\ngraphics_api\\default=false\ngraphics_api=%s\n' "$renderer" >> "$config"
  fi
fi

echo "measuring $cia for ${seconds} s (${settings[*]:-default settings}, cpu ${cpu}%) -> $out"
scripts/run-game-azahar.sh --cia "$cia" ${install:+--install "$install"} --save "dist/save/$save/save" --autoplay "$script" > "$out/runner.txt" 2>&1 &
runner=$!
# (The runner ends at once where it cannot start the game: said then, not after the run's whole time.
# Copying the game's files into a new card is minutes, and it is alive meanwhile.)
left="$seconds"
while [ "$left" -gt 0 ]; do
  sleep 5; left=$((left - 5))
  if ! kill -0 "$runner" 2>/dev/null && ! grep -q "^started\|^starting\|^installed:" "$out/runner.txt" 2>/dev/null; then
    echo "the game was not started: $(tail -1 "$out/runner.txt" 2>/dev/null)" >&2
    set_cpu 100
    exit 1
  fi
done
stop_mine
wait "$runner" 2>/dev/null || true
rm -f "$sdmc/settings.txt"
set_cpu 100

cp "$sdmc/logs/frames.trc" "$sdmc/logs/game.log" "$out/" 2>/dev/null || true
if [ ! -s "$out/frames.trc" ]; then
  echo "no frame trace: see $out/runner.txt and $out/game.log" >&2
  exit 1
fi
{
  echo "cia: $cia"
  echo "save: $save"
  echo "settings: ${settings[*]:-default}"
  echo "cpu: ${cpu}%"
  python3 tools/frame_report.py "$out/frames.trc"
} | tee "$out/report.txt"
