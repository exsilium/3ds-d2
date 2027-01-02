#!/usr/bin/env bash
# Builds the game app as a CIA (scripts/docker.sh package-cia dist/game: the
# console's build), installs it in Azahar and starts it, on macOS, Linux or
# Windows (Git Bash). The game files must be on Azahar's emulated SD card:
#   <sdmc>/3ds/3ds-d2/game/Game.exe (1.14d) and the .mpq files
# Logs: <sdmc>/3ds/3ds-d2/logs/game.log; saves: <sdmc>/3ds/3ds-d2/save/.
# Sound needs <sdmc>/3ds/dspfirm.cdc, copied from dist/dspfirm.cdc when it is there.
#
#   scripts/run-game-azahar.sh [--install <game-dir>] [--save <dir>] [--autoplay <file> | --no-autoplay] [--keep-reports] [--no-build]
#                              [--cia <file>] [--system-azahar] [--timeout <seconds>]
#
#   --no-build         the newest dist/cia/3ds-d2-aot-*.cia as it is
#   --cia <file>       that CIA, not built
#   --install <dir>    copy Game.exe and the MPQs from <dir> first (files already there are kept)
#   --save <dir>       make <dir> the save folder (a copy of sdmc:/3ds/3ds-d2/save/, such as
#                      dist/save/BeforeCh1End/save); the save folder there is kept as save.bak-<time>
#   --autoplay <file>  scripted input from the start (game/autoplay.h), as <sdmc>/3ds/3ds-d2/autoplay.txt
#   --no-autoplay      remove an autoplay.txt left there by an earlier run
#   --keep-reports     leave the emulated card's reports/ and logs/ as they are. By default they
#                      move to build/azahar-old/<time>/ first: a session Azahar was closed on
#                      never ended in order, and the next start would stop on its report screen
#                      (which scripted input can't answer)
#   --timeout <s>      close Azahar this many seconds after the game is started, however it is doing
#
# While Azahar runs, the card's game.log is watched from where this run left it: a line that says
# the game has ended ("FATAL: ...", "crash: ...", "fatal exit(", "stopped on an internal error",
# "session: closed") closes the Azahar this run started and ends the script, so a build that dies
# early does not leave Azahar open until someone kills it by hand (issue #219's launches). The
# script's status is 0 for a clean "session: closed", 1 for a fatal line or --timeout, and
# Azahar's own when it closes on its own.
#
# Azahar is the project's own portable copy (scripts/fetch-azahar.sh, fetched on
# first use into build/azahar/<version>/, its SD card in user/sdmc next to the
# binary, on macOS next to Azahar.app), unless --system-azahar picks an
# installed one instead. AZAHAR=<azahar binary> and AZAHAR_SDMC=<emulated SD
# folder> override both. AZAHAR_RENDERER=vulkan|opengl|software picks the renderer
# this run writes into Azahar's settings (scripts/azahar-renderer.sh); not set,
# the default by machine — an Intel Mac the software renderer, everything else
# Vulkan. On macOS the game is started through `open` on the
# app bundle: run directly, the binary first shows a dialog saying so.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
. "$(dirname "${BASH_SOURCE[0]}")/azahar-renderer.sh"
die() { echo "run-game-azahar.sh: $*" >&2; exit 1; }

install="" save="" autoplay="" no_autoplay=0 build=1 system=0 cia="" keep_reports=0 timeout=""
while [ $# -gt 0 ]; do
    case "$1" in
    --install) install="$2"; shift 2 ;;
    --save) save="$2"; shift 2 ;;
    --autoplay) autoplay="$2"; shift 2 ;;
    --no-autoplay) no_autoplay=1; shift ;;
    --keep-reports) keep_reports=1; shift ;;
    --no-build) build=0; shift ;;
    --cia) cia="$2"; build=0; shift 2 ;;
    --timeout) timeout="$2"; shift 2 ;;
    --3dsx) die "--3dsx: the .3dsx was the Box86 build of the app, which is gone (issue #205); the CIA is what runs" ;;
    --system-azahar) system=1; shift ;;
    *) die "unknown argument $1" ;;
    esac
done
[[ -z "$timeout" || "$timeout" =~ ^[0-9]+$ ]] || die "--timeout wants a number of seconds"

if [ "${AZAHAR_RENDERER_DRY:-}" = 1 ]; then
    # Says what this run would write into the qt-config.ini beside the emulated SD card, and starts
    # nothing (no fetch, no build, no Azahar).
    azahar_renderer_dry
    echo "target: the qt-config.ini beside the emulated SD card this run starts on"
    exit 0
fi

windows=0
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) windows=1 ;; esac
unix_path() { if [ "$windows" = 1 ]; then cygpath -u "$1"; else printf '%s\n' "$1"; fi; }

find_azahar() {
    if [ -n "${AZAHAR:-}" ]; then   # made absolute: the portable copy is told by its path
        local a; a="$(unix_path "$AZAHAR")"
        case "$a" in /*) ;; *) a="$PWD/$a" ;; esac
        echo "$a"; return
    fi
    [ "$system" = 1 ] || { "$ROOT/scripts/fetch-azahar.sh"; return; }
    local c
    for c in /Applications/Azahar.app/Contents/MacOS/azahar "$HOME/Applications/Azahar.app/Contents/MacOS/azahar"; do
        [ -x "$c" ] && { echo "$c"; return; }
    done
    if [ "$windows" = 1 ]; then
        for c in "${LOCALAPPDATA:-}/Programs/Azahar/azahar.exe" "${PROGRAMFILES:-}/Azahar/azahar.exe" \
                 "${LOCALAPPDATA:-}/Azahar/azahar.exe" "$HOME/scoop/apps/azahar/current/azahar.exe"; do
            c="$(unix_path "$c")"
            [ -f "$c" ] && { echo "$c"; return; }
        done
    fi
    command -v azahar 2>/dev/null || command -v azahar.exe 2>/dev/null || command -v azahar-qt 2>/dev/null || true
}

# A portable install's user/ folder: next to the binary, on macOS next to
# Azahar.app (where Azahar looks for it).
portable_user() {
    case "$1" in
    */Azahar.app/Contents/MacOS/*) echo "${1%/Azahar.app/Contents/MacOS/*}/user" ;;
    *) echo "$(dirname "$1")/user" ;;
    esac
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

# Starts Azahar on <file>, and returns when it closes. On macOS through `open`
# on the app bundle (-W waits for it, -n a new instance).
run_azahar() {
    case "$AZ" in
    */Azahar.app/Contents/MacOS/*) exec open -W -n "${AZ%/Contents/MacOS/*}" --args "$1" ;;
    *) exec "$AZ" "$1" ;;
    esac
}

# The emulated SD card: a portable install's user/ folder first, then the
# platform's data folder.
find_sdmc() {
    [ -n "${AZAHAR_SDMC:-}" ] && { unix_path "$AZAHAR_SDMC"; return; }
    local c
    for c in "$(portable_user "$1")/sdmc" "$HOME/Library/Application Support/Azahar/sdmc" \
             "${XDG_DATA_HOME:-$HOME/.local/share}/azahar-emu/sdmc" "${XDG_DATA_HOME:-$HOME/.local/share}/azahar/sdmc"; do
        [ -d "$c" ] && { echo "$c"; return; }
    done
    if [ "$windows" = 1 ] && [ -n "${APPDATA:-}" ]; then
        c="$(unix_path "$APPDATA")/Azahar/sdmc"
        [ -d "$c" ] && { echo "$c"; return; }
    fi
}

AZ="$(find_azahar)"
[ -n "$AZ" ] || die "Azahar not found: install it, or set AZAHAR to its binary"
case "$AZ" in "$ROOT"/build/azahar/*) mkdir -p "$(portable_user "$AZ")/sdmc" ;; esac   # the portable copy's SD card
SDMC="$(find_sdmc "$AZ")"
[ -n "$SDMC" ] || die "no emulated SD card found: start Azahar once, or set AZAHAR_SDMC"
# The update check off for this run, in the qt-config.ini beside the card this run starts on.
no_update_check "$(dirname "$SDMC")/config/qt-config.ini"
# The renderer for this run too, in the same file: AZAHAR_RENDERER says it outright, otherwise the
# default by machine (scripts/azahar-renderer.sh) — which also mends a copy whose settings carry a
# renderer that stalls on this machine (an Intel Mac seeded with Vulkan).
azahar_renderer_write "$(dirname "$SDMC")/config/qt-config.ini"
SD="$SDMC/3ds/3ds-d2"

if [ -n "$install" ]; then
    [ -f "$install/Game.exe" ] || die "no Game.exe in $install"
    mkdir -p "$SD/game"
    # (Each file that is not there yet. `cp -n` says it failed where it left a file alone, on a Mac,
    # and the script ended there without a word: a lab session's second run on a machine, #195.)
    for f in "$install"/Game.exe "$install"/*.mpq; do
        [ -f "$f" ] || continue
        [ -f "$SD/game/$(basename "$f")" ] || cp "$f" "$SD/game/"
    done
fi
[ -f "$SD/game/Game.exe" ] || die "no game files in $SD/game (use --install <dir>)"
# The DSP firmware for sound (dumped from a console): dist/dspfirm.cdc, when it is there.
if [ ! -f "$SDMC/3ds/dspfirm.cdc" ] && [ -f "$ROOT/dist/dspfirm.cdc" ]; then
    cp "$ROOT/dist/dspfirm.cdc" "$SDMC/3ds/dspfirm.cdc"
    echo "dspfirm: dist/dspfirm.cdc -> $SDMC/3ds/dspfirm.cdc"
fi
[ -f "$SDMC/3ds/dspfirm.cdc" ] || echo "note: no $SDMC/3ds/dspfirm.cdc: the game runs without sound"
if [ -n "$save" ]; then
    [ -f "$save/registry.txt" ] || [ -d "$save/Diablo II" ] || die "$save does not look like a save folder (no registry.txt, no Diablo II/)"
    if [ -d "$SD/save" ]; then
        mv "$SD/save" "$SD/save.bak-$(date +%Y%m%d-%H%M%S)"
    fi
    mkdir -p "$SD/save"
    cp -R "$save"/. "$SD/save/"
    echo "save: $save -> $SD/save"
fi
if [ -n "$autoplay" ]; then
    [ -f "$autoplay" ] || die "no $autoplay"
    cp "$autoplay" "$SD/autoplay.txt"
    echo "autoplay: $autoplay (any input stops it)"
elif [ "$no_autoplay" = 1 ]; then
    rm -f "$SD/autoplay.txt"
elif [ -f "$SD/autoplay.txt" ]; then
    echo "note: $SD/autoplay.txt from an earlier run will play (--no-autoplay removes it)"
fi
if [ "$keep_reports" = 0 ]; then
    old="$ROOT/build/azahar-old/$(date +%Y%m%d-%H%M%S)"
    for d in reports logs; do
        if [ -d "$SD/$d" ] && [ -n "$(ls -A "$SD/$d" 2>/dev/null)" ]; then
            mkdir -p "$old"
            mv "$SD/$d" "$old/$d"
            echo "$d: the earlier runs' -> $old/$d"
        fi
    done
fi

echo "log: $SD/logs/game.log"

# The CIA: built with the game's art (its icon, banner and tune) from the
# game folder, installed (azahar -i, which stays open after: stopped once the
# title's content is in place), then its content started. The install is
# told by Azahar's own line, or by the title's content folder changing (each
# install writes a TMD under the next number; the .app keeps its name when
# the CIA is the same). Without either, it stops: the .app left there is the
# earlier install's, and starting it would run the old build.
if [ "$build" = 1 ]; then
    art="${install:-$ROOT/dist/game}"
    [ -f "$art/Game.exe" ] || die "no game folder for the CIA's art: --install <dir>, or dist/game"
    "$ROOT/scripts/docker.sh" package-cia "$art"
fi
[ -n "$cia" ] || cia="$(ls -t "$ROOT"/dist/cia/3ds-d2-aot-*.cia 2>/dev/null | head -1)"
[ -f "$cia" ] || die "no CIA (scripts/docker.sh package-cia dist/game)"
case "$cia" in /*) ;; *) cia="$PWD/$cia" ;; esac   # Azahar takes a relative path from its own folder ("File not found")
# Our CIAs have an RSA-2048 ticket. Header and certificate chain sizes
# are little endian, each section padded to 64 bytes. The ticket's title
# ID is big endian at 0x1dc. Select only our two application folders.
read -r header cert <<< "$(od -An -tu4 -N12 "$cia" | awk '{print $1, $3}')"
ticket=$(( ((header + 63) & ~63) + ((cert + 63) & ~63) ))
id=$(od -An -tx1 -j "$((ticket + 0x1dc))" -N8 "$cia" | tr -d '[:space:]') || die "cannot read CIA ticket"
case "$id" in
    000400000d2d3d00|000400000d2d3e00) title=${id:8} ;;
    *) die "unknown CIA title $id" ;;
esac
content="$SDMC/Nintendo 3DS/00000000000000000000000000000000/00000000000000000000000000000000/title/00040000/$title/content"
before="$(ls "$content" 2>/dev/null || true)"
ilog="$(mktemp)"
echo "installing $(basename "$cia") ($id)"
c="$cia"; [ "$windows" = 1 ] && c="$(cygpath -w "$cia")"
"$AZ" -i "$c" >"$ilog" 2>&1 &
pid=$!
result=""
for _ in $(seq 1 240); do   # up to 2 minutes
    if grep -q "Installed CIA successfully" "$ilog"; then result=ok; break; fi
    if grep -qE "Failed to install|Could not install CIA|installation aborted|aborting install|Blocked unauthorized" "$ilog"; then
        result=failed; break
    fi
    [ "$(ls "$content" 2>/dev/null || true)" != "$before" ] && { result=changed; break; }
    kill -0 "$pid" 2>/dev/null || { result=exited; break; }
    sleep 0.5
done
sleep 1   # the content written out
kill "$pid" 2>/dev/null || true
[ "$windows" = 1 ] && taskkill //F //PID "$(cat /proc/$pid/winpid 2>/dev/null || echo 0)" >/dev/null 2>&1 || true
wait "$pid" 2>/dev/null || true
# Azahar's line can come before the folder shows the new files, and a
# changed folder before the line: either way the folder must have changed.
[ "$result" = ok ] || [ "$result" = changed ] && [ "$(ls "$content" 2>/dev/null || true)" = "$before" ] && result=unchanged
if [ "$result" != ok ] && [ "$result" != changed ]; then
    case "$result" in
    failed)    why="Azahar said the install failed" ;;
    exited)    why="azahar -i exited without installing it" ;;
    unchanged) why="Azahar said it installed, but the title's content folder did not change" ;;
    *)         why="nothing installed in 2 minutes" ;;
    esac
    echo "--- azahar -i:" >&2; tail -20 "$ilog" >&2
    others="$(pgrep -lx 'azahar|azahar-qt|azahar.exe' 2>/dev/null || true)"
    [ -n "$others" ] && printf '%s\n%s\n' "--- Azahar already running (close it and try again):" "$others" >&2
    rm -f "$ilog"
    die "$(basename "$cia") was not installed ($why)"
fi
rm -f "$ilog"
app="$(ls -t "$content"/*.app 2>/dev/null | head -1)"
[ -n "$app" ] || die "the CIA did not install (no $content/*.app)"
echo "installed: $app"
[ "$windows" = 1 ] && app="$(cygpath -w "$app")"

# Azahar is started in the background and watched, not exec'd: a build that dies early (FATAL, a
# crash) leaves Azahar open otherwise, and the run hangs until someone kills it by hand (the
# launches issue #219 is about). The card's game.log is watched from where this run left it; a
# line that says the game has ended closes the Azahar this run started, and --timeout caps the run.
gone() {
    # gone <pid>: not there any more, or a zombie (ended, not yet reaped)
    kill -0 "$1" 2>/dev/null || return 0
    case "$(ps -o stat= -p "$1" 2>/dev/null)" in *Z*) return 0 ;; esac
    return 1
}
close_mine() {
    # The Azahar this run started, and no other (#224): by the pids noted around the start, asked
    # first (TERM), killed if still there after a few seconds, checked gone — never by name alone.
    # On Linux and Windows the child is Azahar itself ($runner). On macOS `open` started it under
    # launchd, outside this script's tree, so it is noted by the snapshot taken around the start:
    # the processes on this run's title file (in this checkout's own card) that were not there
    # before — one run of a title at a time, as before.
    case "$AZ" in
    */Azahar.app/Contents/MacOS/*)
        local pids="" p left=""
        for p in $(pgrep -f "$app_pat" 2>/dev/null); do
            case "$azahar_before" in *" $p "*) ;; *) pids="$pids $p" ;; esac
        done
        pids="$runner$pids"   # (`open`, this run's child, matches too; noted all the same)
        if [ -z "${pids# }" ]; then return 0; fi
        kill -TERM $pids 2>/dev/null || true
        for _ in 1 2 3 4 5; do
            left=""
            for p in $pids; do gone "$p" || left="$left $p"; done
            if [ -z "$left" ]; then return 0; fi
            sleep 1
        done
        kill -KILL $left 2>/dev/null || true
        sleep 1
        for p in $left; do gone "$p" || echo "run-game-azahar.sh: pid $p did not end" >&2; done
        return 0
        ;;
    *)
        kill "$runner" 2>/dev/null || true
        for _ in 1 2 3 4 5; do sleep 1; kill -0 "$runner" 2>/dev/null || break; done
        kill -9 "$runner" 2>/dev/null || true
        ;;
    esac
}

log="$SD/logs/game.log"
logsize=0; [ -f "$log" ] && logsize=$(wc -c < "$log" | tr -d ' ')
began=$(date +%s)
# The snapshot close_mine ends by (#224): the processes on this run's title file that exist now,
# before this run starts its Azahar — what appears after is this run's. (The pattern is the title
# file's path, escaped for pgrep's regex; it is in this checkout's own card, so another
# checkout's Azahar never matches.)
app_pat="$(printf '%s' "$app" | sed 's/[][\\.^$*+?(){}|]/\\&/g')"
azahar_before=" $(pgrep -f "$app_pat" 2>/dev/null | tr '\n' ' ' || true) "
run_azahar "$app" &
runner=$!
trap close_mine EXIT   # the script killed takes its Azahar with it, as when it exec'd it
why="" code=0
while kill -0 "$runner" 2>/dev/null; do
    sleep 1
    if [ -f "$log" ]; then
        line="$(tail -c +$((logsize + 1)) "$log" 2>/dev/null | grep -E '^(FATAL: |crash: )|fatal exit\(|stopped on an internal error|^session: closed' | tail -1 || true)"
        if [ -n "$line" ]; then
            why="$line"
            case "$line" in session:\ closed*) code=0 ;; *) code=1 ;; esac
            break
        fi
    fi
    if [ -n "$timeout" ] && [ $(( $(date +%s) - began )) -ge "$timeout" ]; then
        why="--timeout $timeout s reached"; code=1; break
    fi
done
if [ -n "$why" ]; then
    close_mine
    wait "$runner" 2>/dev/null || true
    echo "run-game-azahar.sh: Azahar closed: $why" >&2
    # A session run to its close on the project's own copy: an earlier Azahar version this one's
    # card was copied from has done its part (scripts/fetch-azahar.sh --ran-clean).
    if [ "$code" = 0 ] && [ "$system" != 1 ]; then "$ROOT/scripts/fetch-azahar.sh" --ran-clean || true; fi
    exit $code
fi
# Azahar closed on its own: its status is the run's, as when the script exec'd it.
wait "$runner" 2>/dev/null || exit $?
