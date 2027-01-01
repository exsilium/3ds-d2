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
. "$(dirname "${BASH_SOURCE[0]}")/azahar-renderer.sh"   # the renderer rule, named in one place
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
    # Azahar's renderer from this run on: 0 software, 1 OpenGL, 2 Vulkan. Not given: AZAHAR_RENDERER
    # if set, otherwise the default by machine (scripts/azahar-renderer.sh) — an Intel Mac the
    # software renderer, everything else Vulkan; the runner ensures it on every run. The flag wins
    # over AZAHAR_RENDERER for the run.
    # (An Intel Mac with an AMD GPU can use neither Vulkan nor OpenGL, docs/build-and-run.md: Vulkan
    # there stood 16 minutes at its first buffer and the game never drew, a lab agent's first run.)
    --renderer) renderer="$2"; [[ "$renderer" =~ ^[012]$ ]] || { echo "measure-smoothness.sh: --renderer is 0 (software), 1 (OpenGL) or 2 (Vulkan)" >&2; exit 2; }; shift 2 ;;   # the game's files into the emulated card first, where they are not yet (run-game-azahar.sh)
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done
renderer_name=""
[ -z "$renderer" ] || renderer_name="$(azahar_renderer_name_of "$renderer")"
if [ "${AZAHAR_RENDERER_DRY:-}" = 1 ]; then
  # Says what this run would write, and measures nothing (no CIA needed, nothing started).
  if [ -n "$renderer_name" ]; then
    echo "host: ${AZAHAR_RENDERER_HOST:-$(uname -s):$(uname -m)}"
    echo "renderer: $renderer_name (graphics_api=$renderer) — --renderer says it outright for this run"
    printf 'would write into the qt-config.ini:\n[Renderer]\ngraphics_api\\default=false\ngraphics_api=%s\n' "$renderer"
  else
    azahar_renderer_dry
  fi
  echo "target: the qt-config.ini beside the emulated SD card (the runner ensures it on every run)"
  exit 0
fi
[ -n "$cia" ] || cia=$(ls -t dist/cia/*.cia | head -1)
[ -n "$out" ] || out="build/smooth/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$out"

# The portable copy's SD card (scripts/fetch-azahar.sh), unless AZAHAR_SDMC. The version is named
# in one place only — VERSION in scripts/fetch-azahar.sh — read here as scripts/version.sh reads
# the package's version from scripts/package-cia.sh.
version="$(sed -n 's/^VERSION=\(.*\)$/\1/p' scripts/fetch-azahar.sh)"
[ -n "$version" ] || { echo "measure-smoothness.sh: no VERSION in scripts/fetch-azahar.sh" >&2; exit 1; }
case "$(uname -s)" in
Darwin) user="build/azahar/$version/azahar-macos-universal-$version/user" ;;   # next to Azahar.app
Linux)  user="build/azahar/$version/user" ;;                                 # next to the AppImage
*)      user="build/azahar/$version/azahar-windows-msvc-$version/user" ;;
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
set_cpu "$cpu"
if [ -n "$renderer" ]; then
  if [ -f "$config" ] && grep -q '^graphics_api=' "$config"; then
    "$SED" -b -i -e "s/^graphics_api\\\\default=[a-z]*/graphics_api\\\\default=false/" -e "s/^graphics_api=[0-9]*/graphics_api=$renderer/" "$config"
  else   # no settings yet (the emulator is fetched by the runner below): its first ones, as
         # fetch-azahar.sh seeds them — the renderer, and the update check off
    mkdir -p "$(dirname "$config")"
    printf '[Renderer]\ngraphics_api\\default=false\ngraphics_api=%s\n[Miscellaneous]\ncheck_for_update_on_start=false\ncheck_for_update_on_start\\default=false\n' "$renderer" >> "$config"
  fi
fi
# The update check off for this run too, where the settings file is already there (a copy fetched
# fresh gets it from fetch-azahar.sh's seed, and the runner — run-game-azahar.sh — sets it on the
# copy it starts either way).
if [ -f "$config" ]; then no_update_check "$config"; fi

echo "measuring $cia for ${seconds} s (${settings[*]:-default settings}, cpu ${cpu}%) -> $out"
# The runner ensures the renderer on every run (AZAHAR_RENDERER, or the default by machine); a
# --renderer given here goes on as AZAHAR_RENDERER so the ensure writes the flag's value, not the
# machine's default.
run_runner() {
  if [ -n "$renderer_name" ]; then
    AZAHAR_RENDERER="$renderer_name" scripts/run-game-azahar.sh --cia "$cia" ${install:+--install "$install"} --save "dist/save/$save/save" --autoplay "$script" > "$out/runner.txt" 2>&1
  else
    scripts/run-game-azahar.sh --cia "$cia" ${install:+--install "$install"} --save "dist/save/$save/save" --autoplay "$script" > "$out/runner.txt" 2>&1
  fi
}
run_runner &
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
