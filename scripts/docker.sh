#!/usr/bin/env bash
# Single entry point for every build, test and packaging step. Requires only
# Docker on the host. Usage:
#
#   scripts/docker.sh image              build the pinned toolchain + host-test images
#   scripts/docker.sh lock               regenerate containers/toolchain.lock
#   scripts/docker.sh build debug|release
#   scripts/docker.sh test host          ARMv6 emitter + JIT probe logic under qemu-arm
#   scripts/docker.sh test x86 [golden]  x86 fixtures on qemu-i386 vs the golden file
#   scripts/docker.sh test cpu [armv7|armv6]  the same fixtures through the Box86 backend
#   scripts/docker.sh test m3            a PE32 through the Win32 runtime on the ARMv6 backend
#   scripts/docker.sh test tls           the reports' TLS module under qemu-arm: a test event to Sentry (network)
#   scripts/docker.sh test pad           the pad's readings between two message pumps (issue #118)
#   scripts/docker.sh test settings      settings.txt rewritten keeping the lines the port doesn't own
#   scripts/docker.sh test aim           the auto-target on A and B: cone, rules, stickiness, timers, settings
#   scripts/docker.sh test menu          menu navigation: a flick moves the cursor a cell, round the edges, between windows
#   scripts/docker.sh test app-compile   the app's own objects (src/app/ctr_*.cpp) compiled: fast compile feedback
#                                        for app-side changes, no AOT C, no Game.exe, no link (proposal 35, issue #206)
#   scripts/docker.sh test d2d [<game-dir>]   d2d's work tree and its harness's modules; with Game.exe, its cases vs our natives
#   scripts/docker.sh test aot <game-dir> [<save-dir>]   every AOT-compiled function checked against Box86 on the lane's
#                                        town walk and fight, and with an Act I save (dist/save/BeforeCh1End/save) Act II
#   scripts/docker.sh package           release build -> dist/<build-id>/ with manifest
#   scripts/docker.sh package-cia <game-dir>   the hardware build: dist/cia/3ds-d2-aot-<version>-<build-id>.cia, the game's code
#                                             compiled from <game-dir>'s Game.exe (or D2_GAME_DIR's), reading the game files
#                                             from sdmc:/3ds/3ds-d2/game/; its icon, banner and tune are the game's
#   scripts/docker.sh package-cia --slim <game-dir>   ... with your 1.14d files inside (no video/music/speech)
#   scripts/docker.sh package-cia --full <game-dir>   ... with every MPQ inside
#     D2_REPORT_DSN=<Sentry DSN> scripts/docker.sh package-cia ...   crash reports offered to that project (issue #26);
#                                             default packaging/cia/report.dsn (scripts/sentry-setup.sh), empty: none
#   scripts/docker.sh sdcard-folder <game-dir>   dist/sdcard/3ds/3ds-d2/game/ for that (copy once)
#   scripts/docker.sh test net <game-dir> <save-dir>   two games in one container: one hosts a TCP/IP game, the other joins (issue #178)
#   scripts/docker.sh plugy-sites <game-dir>   PlugY's patch sites on Game.exe 1.14d, checked: src/plugy/SITES.md (issue #175)
#   scripts/docker.sh redivivus-arm32         Redivivus' headless server built for 32-bit ARM: build/redivivus/arm32/ (issue #206)
#   scripts/docker.sh redivivus-ctr           Redivivus' units against the 3DS's own toolchain: build/redivivus/ctr/ (issue #206).
#                                             Objects are cached in ~/.cache/3ds-d2/ccache-$IMAGE_TAG (D2_CCACHE_DIR overrides),
#                                             so a second build compiles nothing and a new clone starts warm (task 82)
#   scripts/docker.sh redivivus-arm32-run <game-dir>   that server started under qemu with the game's files (issue #206)
#   scripts/docker.sh redivivus-bridge        what the port changes in Game.exe, by Redivivus' function and file: build/redivivus/ (issue #197)
#   scripts/docker.sh plugy-funcs              the game's functions PlugY names, at their 1.14d addresses: src/plugy/d2_funcs.inc (issue #175)
#   scripts/docker.sh plugy-strings            PlugY's own strings in English: src/plugy/strings.inc (issue #175)
#   scripts/docker.sh repro              two clean release builds must match byte-for-byte
#   scripts/docker.sh shell [hosttest]   interactive shell in a build image
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# The images' tag: "local", or D2_IMAGE_TAG where it is set. The lab's agent sets it to its own
# name (tools/lab/src/agent/main.ts), so that two agents on one machine, each with a checkout of
# its own branch, do not build over each other's images or end each other's containers. The
# layers are Docker's own cache either way: an image under another tag costs no second build.
IMAGE_TAG="${D2_IMAGE_TAG:-local}"
TOOLCHAIN_IMAGE=3ds-d2/toolchain:$IMAGE_TAG
HOSTTEST_IMAGE=3ds-d2/hosttest:$IMAGE_TAG
CTRTOOLS_IMAGE=3ds-d2/ctrtools:$IMAGE_TAG
BANNER_IMAGE=3ds-d2/banner:$IMAGE_TAG
REDIVIVUS_IMAGE=3ds-d2/redivivus:$IMAGE_TAG
REDIVIVUS_CTR_IMAGE=3ds-d2/redivivus-ctr:$IMAGE_TAG

die() { echo "docker.sh: $*" >&2; exit 1; }

# Git Bash (MSYS) on Windows: no argument rewriting (it turns -w /work and the
# -v specs into Windows paths), and host paths as Docker Desktop takes them
# (C:/...). Elsewhere a host path is passed as it is.
case "$(uname -s)" in
MINGW*|MSYS*|CYGWIN*)
    export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
    host_path() { cygpath -m "$1"; } ;;
*)  host_path() { printf '%s\n' "$1"; } ;;
esac

# The containers read the tree as it is on disk: a CRLF checkout (Git for
# Windows' core.autocrlf=true, in the submodule, which .gitattributes does not
# reach) breaks the scripts and patches, and changes the build ID.
for f in scripts/package-cia.sh third_party/winx86/build.sh; do
    if [ -f "$ROOT/$f" ] && grep -q $'\r' "$ROOT/$f"; then
        die "$f has CRLF line endings. Check the tree out with LF:
    git config core.autocrlf false; git -C third_party/winx86 config core.autocrlf false
then re-check out the affected files (git rm -r --cached . && git reset --hard, in each)"
    fi
done

ensure_image() { # <target> <tag>
    if ! docker image inspect "$2" >/dev/null 2>&1; then
        docker build --target "$1" -t "$2" "$(host_path "$ROOT")"
    fi
}

# The image of the Redivivus steps (issue #206), made again where the Dockerfile's stage changed
# (nothing is built where it has not).
redivivus_image() {
    docker build -q --target redivivus -t "$REDIVIVUS_IMAGE" "$(host_path "$ROOT")" >/dev/null
}

# Runs a command in an image with the repository mounted at /work and the host
# user's ownership on everything written.
run_in() { # <image> <cmd...>
    local image="$1"; shift
    local tty=(); [ -t 0 ] && [ -t 1 ] && tty=(-it)
    docker run --rm ${tty[@]+"${tty[@]}"} --network "${RUN_NETWORK:-none}" \
        -u "$(id -u):$(id -g)" -e HOME=/tmp \
        -v "$(host_path "$ROOT"):/work" ${RUN_EXTRA[@]+"${RUN_EXTRA[@]}"} -w /work "$image" "$@"
}

build_id() { run_in "$TOOLCHAIN_IMAGE" sh scripts/build-id.sh; }

# D2_AOT_BUILD=1 (issue #113, docs/aot.md): the AOT spike's recompiler runs on
# the user's Game.exe (mounted read-only) and writes C into build/aot/spike/,
# which the lane, the host cases and package-cia then compile in (AOT=...).
# The output is the user's Game.exe in another form: it stays under build/
# and in their own build. aot_prepare <game-dir> [<cpu>] sets AOT_MAKE.
AOT_MAKE=()
# The set compiled: tools/aot/<D2_AOT_SET>.args (spike, the default, or
# coverage: tools/aot/coverage.py's list, issue #115), comment lines left out.
# lane_progress <label|err-file|guest-ms|script-file>...: every LANE_PROGRESS seconds (60; 0: off), one
# line for the runs still going: each one's guest time against its length (the game's heartbeat, "[rt]
# t=<s>s" every 10 s of guest time), the script's waits reached so far, and the wall time since the start.
# Run in the background; killed when the runs end (lane_progress_stop).
lane_progress() {
    local every="${LANE_PROGRESS:-60}" t0=$SECONDS
    [ "$every" -gt 0 ] 2>/dev/null || return 0
    while sleep "$every"; do
        local line="" r label err ms script t got nw w el=$((SECONDS - t0))
        for r in "$@"; do
            IFS='|' read -r label err ms script <<<"$r"
            t=0; got=0; nw=0
            [ -f "$err" ] && t="$(grep -ao '^\[rt\] t=[0-9]*s' "$err" | tail -1 | tr -dc 0-9 || true)"
            if [ -n "$script" ] && [ -f "$script" ]; then   # the script's waits, those its game reached
                for w in $(sed -En 's/^[0-9]+ (wait|tapuntil) ([a-z0-9]+).*/\2/p' "$script" | sort -u); do
                    nw=$((nw + 1))
                    [ -f "$err" ] && grep -aq "autoplay: $w reached" "$err" && got=$((got + 1))
                done
            fi
            t="${t:-0}"
            line+=" $label ${t}/$((ms / 1000))s ($((t * 100000 / ms))%)"
            [ "${nw:-0}" -gt 0 ] && line+=", waits ${got:-0}/$nw"
            line+=";"
        done
        echo "progress $((el / 60))m$(printf %02d $((el % 60)))s:${line%;}"
    done
}
lane_progress_stop() { [ -n "${1:-}" ] && { kill "$1" 2>/dev/null; wait "$1" 2>/dev/null; } || true; }

aot_args_file() { echo "$ROOT/tools/aot/${D2_AOT_SET:-spike}.args"; }
aot_args() {
    [ -f "$(aot_args_file)" ] || die "no $(aot_args_file) (D2_AOT_SET)"
    grep -v '^[[:space:]]*#' "$(aot_args_file)"
}
# The AOT recompiler (tools/aot/recompile, Rust, issue #144), built in the
# hosttest image from the crates its Cargo.lock pins, into build/aot-rs/.
AOT_RECOMPILER=build/aot-rs/target/release/recompile
# The recompiler built: this tree's, or with <crate-dir> <target-dir> (under build/) another copy of it.
aot_recompiler_build() {
    ensure_image hosttest "$HOSTTEST_IMAGE"
    run_in "$HOSTTEST_IMAGE" sh -c 'command -v cargo >/dev/null || { echo "no cargo in the image: scripts/docker.sh image" >&2; exit 1; }
        CARGO_TARGET_DIR="/work/$2" cargo build -q --release --locked --offline --manifest-path "$1/Cargo.toml"' \
        sh "${1:-tools/aot/recompile}" "${2:-build/aot-rs/target}"
}
# The recompiler on <args>, with its time and peak memory on stderr (AOT_MEASURE=1).
aot_recompile() {
    if [ "${AOT_MEASURE:-}" = 1 ]; then
        run_in "$HOSTTEST_IMAGE" python3 -I tools/aot/measure.py "$@"
    else
        run_in "$HOSTTEST_IMAGE" "$@"
    fi
}
# AOT_VARIANTS, AOT_OPT (tests/m4/Makefile): which builds of the generated C, and how optimised. With
# AOT_OUT of its own, a fast build for a run that only needs the code there: AOT_VARIANTS=d AOT_OPT=-O1.
aot_make_opts() {
    [ -z "${AOT_VARIANTS:-}" ] || AOT_MAKE+=("AOT_VARIANTS=$AOT_VARIANTS")
    [ -z "${AOT_OPT:-}" ] || AOT_MAKE+=("AOT_OPT=$AOT_OPT")
    [ -z "${AOT_CPU:-}" ] || AOT_MAKE+=("CPU=$AOT_CPU")   # aot: built with CpuAot, no Box86 (issue #138)
}
aot_prepare() {
    case "${D2_AOT_BUILD:-}" in
    keep) AOT_MAKE=(AOT=/work/build/aot/spike); aot_make_opts; return 0 ;;   # what the last D2_AOT_BUILD=1 wrote (lanes side by side)
    1) ;;
    *) return 0 ;;
    esac
    local game; game="$(cd "$1" && pwd)"
    local saved=(${RUN_EXTRA[@]+"${RUN_EXTRA[@]}"})
    # AOT_PART_MB (issue #135): the most C in one of the functions' files (8; a big one takes gcc GBs).
    RUN_EXTRA=(-v "$(host_path "$game/Game.exe"):/aot/Game.exe:ro" -e "AOT_PART_MB=${AOT_PART_MB:-8}" -e "AOT_LOOSE=${AOT_LOOSE:-}")
    # For a build without Box86 (AOT_CPU=aot, or <cpu> aot: the aot CIA; issue #138), --loose: the functions
    # refused only for their stack compiled loose, for its dispatcher alone. A build with Box86 gets none:
    # they stay Box86's, and its C is what it was. AOT_LOOSE=<va>,...: those loose too (a test: the lane reaches
    # none of the others, and the dispatcher names each one's first run).
    local loose=()
    [ "${2:-${AOT_CPU:-}}" = aot ] && loose=(--loose)
    # There too, AOT_HOT (issue #153): the functions that ran in the profiles (tools/aot/hot_functions.txt, from
    # tools/aot/hot_list.py). The others are written AOT_FNC, which the console's build compiles for size
    # (AOT_COLD_SIZE, tests/cpu/ctr/Makefile); the lane's compiles them as the rest. AOT_HOT=none: no list.
    if [ "${2:-${AOT_CPU:-}}" = aot ] && [ "${AOT_HOT:-}" != none ]; then
        RUN_EXTRA+=(-e "AOT_HOT=${AOT_HOT:-tools/aot/hot_functions.txt}")
    fi
    aot_recompiler_build
    # shellcheck disable=SC2046
    aot_recompile "$AOT_RECOMPILER" /aot/Game.exe --out build/aot/spike ${loose[@]+"${loose[@]}"} $(aot_args)
    RUN_EXTRA=(${saved[@]+"${saved[@]}"})
    AOT_MAKE=(AOT=/work/build/aot/spike)
    aot_make_opts
}

do_build() { # <flavor>
    local flavor="$1"
    case "$flavor" in debug|release) ;; *) die "flavor must be debug or release";; esac
    ensure_image toolchain "$TOOLCHAIN_IMAGE"
    local id; id="$(build_id)"
    run_in "$TOOLCHAIN_IMAGE" make -j"$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)" \
        FLAVOR="$flavor" BUILD_ID="$id"
    echo "built build/$flavor/3ds-d2.3dsx (build_id=$id)"
}

cmd="${1:-}"; shift || true
case "$cmd" in
image)
    docker build --target toolchain -t "$TOOLCHAIN_IMAGE" "$(host_path "$ROOT")"
    docker build --target hosttest -t "$HOSTTEST_IMAGE" "$(host_path "$ROOT")"
    ;;
lock)
    ensure_image toolchain "$TOOLCHAIN_IMAGE"
    ensure_image hosttest "$HOSTTEST_IMAGE"
    {
        sed -n 's/^FROM \([^ ]*\) AS \(.*\)$/image \2 \1/p' "$ROOT/Dockerfile"
        echo "platform $(docker image inspect "$TOOLCHAIN_IMAGE" --format '{{.Os}}/{{.Architecture}}')"
        run_in "$TOOLCHAIN_IMAGE" sh -c 'echo "gcc $(arm-none-eabi-gcc -dumpversion)"; dkp-pacman -Q | sed "s/^/dkp /"'
        run_in "$HOSTTEST_IMAGE" sh -c 'dpkg-query -W -f "deb \${Package} \${Version}\n" \
            gcc-arm-linux-gnueabi gcc-14-arm-linux-gnueabi libc6-dev-armel-cross qemu-user make gcc-i686-linux-gnu gcc-14-i686-linux-gnu libc6-dev-i386-cross binutils-i686-linux-gnu python3'
        run_in "$HOSTTEST_IMAGE" python3 -I -c 'from importlib.metadata import version
for m in ("unicorn", "capstone", "pefile"): print("pip", m, version(m))'
    } > "$ROOT/containers/toolchain.lock"
    echo "wrote containers/toolchain.lock"
    ;;
build)
    do_build "${1:-debug}"
    ;;
test)
    ensure_image hosttest "$HOSTTEST_IMAGE"
    case "${1:-host}" in
    host) run_in "$HOSTTEST_IMAGE" make -C tests/host run ;;
    x86)  run_in "$HOSTTEST_IMAGE" make -C tests/x86 "${2:-run}" ;;   # "golden" regenerates
    cpu)  run_in "$HOSTTEST_IMAGE" make -C tests/cpu VARIANT="${2:-armv7}" run ;;
    m3)   run_in "$HOSTTEST_IMAGE" make -C tests/m3 run ;;
    report) run_in "$HOSTTEST_IMAGE" make -C tests/report run ;;   # game.log summary and Sentry envelope
    governor) run_in "$HOSTTEST_IMAGE" make -C tests/governor run ;;   # the sprite cache governor's policy
    gameexe) run_in "$HOSTTEST_IMAGE" make -C tests/gameexe run ;;   # 1.14d's Game.exe told from the others
    frames) run_in "$HOSTTEST_IMAGE" make -C tests/frames run ;;   # the allocator of the sprite cache's frames
    pad)  run_in "$HOSTTEST_IMAGE" make -C tests/pad run ;;   # presses shorter than a frame kept (issue #118)
    pool) run_in "$HOSTTEST_IMAGE" make -C tests/pool run ;;   # where the pool's VirtualAlloc face fits a block without the spare
    link) run_in "$HOSTTEST_IMAGE" make -C tests/link run ;;   # streams over datagrams (local wireless play, issue #178) over a bad carrier
    stereo) run_in "$HOSTTEST_IMAGE" make -C tests/stereo run ;;   # the 3D experiment's scaler and depth tags
    settings) run_in "$HOSTTEST_IMAGE" make -C tests/settings run ;;   # settings.txt rewritten keeping the lines the port doesn't own
    aim)  run_in "$HOSTTEST_IMAGE" make -C tests/aim run ;;   # the auto-target's rules against made-up units
    menu) run_in "$HOSTTEST_IMAGE" make -C tests/menu run ;;  # menu navigation against made-up windows
    controls) run_in "$HOSTTEST_IMAGE" make -C tests/controls run ;;   # skills on the buttons, run by the pad's tilt
    app-compile)  # the app's own objects (src/app/ctr_*.cpp) compiled, no AOT C, no Game.exe, no link
                  # (proposal 35, issue #206): fast compile feedback for app-side changes
        ensure_image toolchain "$TOOLCHAIN_IMAGE"
        run_in "$HOSTTEST_IMAGE" make -C tests/cpu VARIANT=armv6 lib >/dev/null     # the patched backend tree
        run_in "$TOOLCHAIN_IMAGE" make -s -j8 -C tests/cpu/ctr app-objs && echo "RESULT app-compile PASS" ;;
    d2d)  # [<game-dir>]: d2d's work tree, prepared and patched (issue #106); with the game directory
          # (mounted read-only), d2d's emulator-made cases against our natives (issue #108)
        if [ -n "${2:-}" ]; then
            [ -f "$2/Game.exe" ] || die "test d2d [<game-dir with Game.exe>]"
            aot_prepare "$2"
            RUN_EXTRA=(-v "$(host_path "$(cd "$2" && pwd)"):/game:ro")
            for v in CASES ONLY GEN_CASES_DEBUG; do [ -n "${!v:-}" ] && RUN_EXTRA+=(-e "$v=${!v}"); done
            run_in "$HOSTTEST_IMAGE" make -C tests/d2d run cases ${AOT_MAKE[@]+"${AOT_MAKE[@]}"}
        else
            run_in "$HOSTTEST_IMAGE" make -C tests/d2d run
        fi ;;
    tls)  # the TLS module (tls.bin) loaded as on the console: one test event to Sentry, an untrusted server refused
        ensure_image toolchain "$TOOLCHAIN_IMAGE"
        run_in "$TOOLCHAIN_IMAGE" make -s -C tests/cpu/ctr ../../../build/cpu/ctr-aot/tls.bin
        RUN_NETWORK=bridge run_in "$HOSTTEST_IMAGE" sh tests/tls/run.sh ;;   # the only lane with the network
    m4)   # <game-dir> [guest-ms] [command line]: the game directory is mounted read-only
        [ -n "${2:-}" ] && [ -f "$2/Game.exe" ] || die "test m4 <game-dir with Game.exe> [guest-ms] [command line]"
        aot_prepare "$2"
        make_args=(-C tests/m4 run MS="${3:-20000}" ${AOT_MAKE[@]+"${AOT_MAKE[@]}"})
        [ -n "${M4_OUT:-}" ] && make_args+=(OUT="/work/$M4_OUT")   # e.g. build/m4-b: a lane of its own
        [ -n "${M4_BIN_OUT:-}" ] && make_args+=(BIN_OUT="/work/$M4_BIN_OUT")   # e.g. build/m4-aot-bin: the binary and its AOT objects shared between lanes, built once
        [ -n "${4:-}" ] && make_args+=(CMD="$4")
        RUN_EXTRA=(-v "$(host_path "$(cd "$2" && pwd)"):/game:ro")
        for v in M4_LAYOUT M4_VIRTUAL_CLOCK M4_SCRIPT M4_AIM M4_AIM_SETTINGS M4_BOTTOM RT_MSGLOG M4_PHYS_MB M4_FAST M4_QEMU_FLAGS WX86_SON WX86_SONDUMP WX86_SONMAXS WX86_HOTPROF D2_NOLINK M4_FRAMEHASH M4_NATIVE D2_NATIVE_MASK M4_DUMPFRAME M4_VIDEO M4_VIDEO_WAV M4_PROF RT_FILETRACE M4_HASHMEM WX86_FAKETSC M4_ASYNCIO M4_SPRITE_MB M4_POOL_RESERVE_MB M4_POOL_SPARE_KB M4_SPRITE_TRACE M4_STORM_PRIO M4_STORM_DIRECT D2_NATIVE_CHECK M4_SPRITE_FRAMES M4_META_CAP_KB D2_JITEVICT D2_JITFAILAFTER D2_JITCHUNK_KB M4_POOL_PIECES M4_POOL_BALLAST_MB M4_POOL_LARGE_KB M4_POOL_LARGE_MIN_KB M4_BG_QUANTUM M4_CALLRET M4_NOPEND M4_BUDGETTAIL M4_FORWARD M4_HOTPROF_LEVEL M4_HOTPROF_TOP D2_DRAW_CENSUS D2_FLOOR_QUEUE D2_DCC D2_NET D2_NET_TRACE D2_ZONE_CEDE_TEST D2_DRAW_MISS D2_PLAY D2_PLAY_GOLD_OWN D2_ITEM_DEBUG D2_AOT D2_AOT_ONLY WX86_BLOCKLOG M4_STEREO; do [ -n "${!v:-}" ] && RUN_EXTRA+=(-e "$v=${!v}"); done
        if [ -n "${M4_SAVE:-}" ]; then   # M4_SAVE=<save folder>: the run starts from a copy of it (a script that needs a character)
            [ -f "$M4_SAVE/registry.txt" ] || die "test m4: M4_SAVE=$M4_SAVE is not a save folder (no registry.txt)"
            rm -rf "$ROOT/${M4_OUT:-build/m4}/write"
            mkdir -p "$ROOT/${M4_OUT:-build/m4}/write"
            cp -R "$M4_SAVE/." "$ROOT/${M4_OUT:-build/m4}/write/"
        fi
        m4err="$ROOT/${M4_OUT:-build/m4}/err.txt"
        rm -f "$m4err"
        lane_progress "m4|$m4err|${3:-20000}|" & progress_pid=$!
        st=0; run_in "$HOSTTEST_IMAGE" make "${make_args[@]}" || st=$?
        lane_progress_stop "$progress_pid"
        exit "$st" ;;
    net)  # <game-dir> <save-dir> [guest-ms] (issue #178): two games in one container, on its network. The
          # first hosts a TCP/IP game with the save's character (tests/m4/scripts/net-host.txt); once it is in
          # the game the second joins it at 127.0.0.1 (net-join.txt). Their folders and logs are build/m4-net/host
          # and build/m4-net/join; NET_JOIN=<script file> and NET_HOST=<script file> give other scripts.
          # NET_ADDR=<address>: only the second, joining a game hosted elsewhere at that address (a console's, or
          # Azahar's on this machine). NET_HOST_ONLY=1: only the first, on the real clock and with its port 4000
          # published on this machine, for a console or Azahar to join (at this machine's address; Azahar: 127.0.0.1).
          # NET_BIN=<a test aot run's AOT_OUT>: the two as compiled code (that run's program, CpuAot, the real
          # clock) in place of Box86, which has none of PlugY's sites.
          # NET_LINK=1: the two over local wireless's streams (rt_net_link, the datagrams over UDP in the
          # container), the second joining 10.255.0.1; NET_LINK_LOSE=<per thousand>: datagrams lost on the way.
        [ -n "${2:-}" ] && [ -f "$2/Game.exe" ] || die "test net <game-dir with Game.exe> <save-dir> [guest-ms]"
        [ -n "${3:-}" ] && [ -f "$3/registry.txt" ] || die "test net: ${3:-(none)} is not a save folder (no registry.txt)"
        ms="${4:-170000}"
        ensure_image hosttest "$HOSTTEST_IMAGE"
        rm -rf "$ROOT/build/m4-net/host" "$ROOT/build/m4-net/join"
        mkdir -p "$ROOT/build/m4-net/host/write" "$ROOT/build/m4-net/join/write"
        # NET_JOIN_SAVE=1: the save is the joining game's (the host makes a character: net-host-new.txt).
        cp -R "$3/." "$ROOT/build/m4-net/$([ -n "${NET_JOIN_SAVE:-}" ] && echo join || echo host)/write/"
        RUN_EXTRA=(-v "$(host_path "$(cd "$2" && pwd)"):/game:ro" -e D2_NET=1 -e "D2_NET_TRACE=${D2_NET_TRACE:-1}"
                   -e "NET_HOST_ONLY=${NET_HOST_ONLY:-}" -e "NET_LINK=${NET_LINK:-}" -e "D2_NET_LINK_LOSE=${NET_LINK_LOSE:-0}" -e "NET_MS=$ms" -e "NET_HOST=${NET_HOST:-tests/m4/scripts/net-host.txt}"
                   -e "NET_JOIN=${NET_JOIN:-tests/m4/scripts/net-join.txt}" -e "NET_ADDR=${NET_ADDR:-}")
        for v in D2_PLAY D2_PLAY_GOLD_OWN M4_FAST M4_BOTTOM; do [ -n "${!v:-}" ] && RUN_EXTRA+=(-e "$v=${!v}"); done
        if [ -n "${NET_HOST_ONLY:-}" ]; then RUN_EXTRA+=(-p 4000:4000 -p 4001:4001); elif [ -z "${NET_BIN:-}" ]; then RUN_EXTRA+=(-e M4_VIRTUAL_CLOCK=1 -e WX86_FAKETSC=1); fi
        if [ -n "${NET_BIN:-}" ]; then
            [ -d "$ROOT/$NET_BIN" ] || die "test net: NET_BIN=$NET_BIN is not a folder (a test aot run's AOT_OUT)"
            D2_AOT_BUILD=keep aot_prepare "$2"   # the program's name and parts, as that run built it (AOT_CPU, D2_AOT_SET as then)
            RUN_EXTRA+=(-e D2_AOT=1 -e D2_AOT_FNS= -e M4_LAYOUT=ctr -e "NET_BIN=/work/$NET_BIN" -e "NET_MAKE=${AOT_MAKE[*]}")
        else
            RUN_EXTRA+=(-e NET_BIN=/work/build/m4-net -e NET_MAKE=)
            run_in "$HOSTTEST_IMAGE" make -s -C tests/m4 host OUT=/work/build/m4-net > "$ROOT/build/m4-net/make.txt" 2>&1 \
                || { tail -30 "$ROOT/build/m4-net/make.txt"; die "test net: the build failed"; }
        fi
        st=0
        RUN_NETWORK=bridge run_in "$HOSTTEST_IMAGE" sh -c '
            run() { [ -n "$NET_LINK" ] && { [ "$1" = host ] && export D2_NET_LINK=1 || export D2_NET_LINK=2; }
                    M4_OWN_VERDICT=1 M4_SCRIPT="$(cat "$2")" make -s -C tests/m4 run-built OUT=/work/build/m4-net/$1 BIN_OUT=$NET_BIN MS=$NET_MS $NET_MAKE > /work/build/m4-net/$1.txt 2>&1; }
            if [ -n "$NET_ADDR" ]; then   # the other side is elsewhere: this one joins it alone
                case "$NET_ADDR" in   # a name (host.docker.internal: the machine the container runs on) is looked up here
                *[!0-9.]*) NET_ADDR="$(getent hosts "$NET_ADDR" | cut -d" " -f1 | head -1)"; echo "test net: joining $NET_ADDR" ;;
                esac
                sed "s/127\\.0\\.0\\.1/$NET_ADDR/" "$NET_JOIN" > /work/build/m4-net/join.script
                run join /work/build/m4-net/join.script
                exit $?
            fi
            if [ -n "$NET_HOST_ONLY" ]; then run host "$NET_HOST"; exit $?; fi
            run host "$NET_HOST" & host=$!
            n=0
            until grep -aq "autoplay: ingame reached" /work/build/m4-net/host/err.txt 2>/dev/null; do
                n=$((n + 1)); [ $n -gt 600 ] && { echo "test net: the host did not reach the game"; kill $host; exit 1; }
                kill -0 $host 2>/dev/null || { echo "test net: the host ended before it reached the game"; exit 1; }
                sleep 1
            done
            if [ -n "$NET_LINK" ]; then sed "s/127\\.0\\.0\\.1/10.255.0.1/" "$NET_JOIN" > /work/build/m4-net/join.script; NET_JOIN=/work/build/m4-net/join.script; fi
            run join "$NET_JOIN"
            wait $host' || st=$?
        for side in host join; do
            echo "== $side"
            grep -a "net:\|autoplay: \|fatal exit(\|STOP\|RESULT" "$ROOT/build/m4-net/$side/err.txt" 2>/dev/null |
                grep -av "net: in [0-9]\|net: select's" | tail -14 | cut -c1-170
        done
        # The verdict: the joining game reached the game (its script's wait), and neither stopped.
        if [ -z "${NET_HOST_ONLY:-}" ]; then
            if grep -aq "STOP\|signal 11" "$ROOT"/build/m4-net/*/err.txt 2>/dev/null; then
                echo "RESULT net FAIL (a game stopped)"; st=1
            elif grep -aq "autoplay: ingame reached" "$ROOT/build/m4-net/join/err.txt" 2>/dev/null; then
                echo "RESULT net PASS (the joining game reached the game)"
            else
                echo "RESULT net FAIL (the joining game did not reach the game)"; st=1
            fi
        fi
        exit "$st" ;;
    aot)  # <game-dir> [<save-dir>] (issue #114): the recompiler on its Game.exe, then the lane's scripts with
          # D2_AOT=5 in one lane of their own (build/m4-aot), each from a fresh write folder (Act II's a copy
          # of the save) and its log kept as build/m4-aot/<script>.txt; from each, the "aot check:" totals:
          # PASS with calls checked and none differing.
        [ -n "${2:-}" ] && [ -f "$2/Game.exe" ] || die "test aot <game-dir with Game.exe> [<save-dir>]"
        [ -z "${3:-}" ] || [ -f "$3/registry.txt" ] || die "test aot: $3 is not a save folder (no registry.txt)"
        # D2_AOT_BUILD=keep: the C the last run wrote; AOT_RUNS=<script ...>: those scripts alone;
        # D2_AOT_FNS=<first>-<last>: only those hookable functions (src/game/aot_spike.cpp); AOT_MODE=1:
        # the production mode instead of the check (the lane's end alone is judged then); AOT_SPLIT=1:
        # compiled functions calling each other through Box86 (tests/m4/Makefile).
        D2_AOT_BUILD="${D2_AOT_BUILD:-1}" aot_prepare "$2"
        [ "${AOT_C_ONLY:-}" = 1 ] && exit 0   # the recompiler's C and report alone (build/aot/spike): no build, no run
        runs=("town-walk 70000" "fight 120000")
        [ -n "${3:-}" ] && runs+=("act2-east 150000")
        # Act IV's save beside the one given (dist/save/DuringCh4Mid/save, or AOT_SAVE_ACT4=<save folder>): the
        # River of Flame too.
        save4="${AOT_SAVE_ACT4:-}"
        [ -n "$save4" ] || { [ -n "${3:-}" ] && save4="$(dirname "$(dirname "$3")")/DuringCh4Mid/save"; }
        [ -n "$save4" ] && [ -f "$save4/registry.txt" ] && runs+=("act4-river 110000")
        # And Act IV finished (dist/save/BeforeCh4End/save, or AOT_SAVE_ACT5=<save folder>): to Act V, by name
        # alone (AOT_RUNS=act5-load, with AOT_CPU=aot or the whole game compiled): where Box86 runs the
        # game's read of Harrogath's map the game ends at the portal (docs/hardware-test.md), and the check
        # with its own few functions compiled is that.
        save5="${AOT_SAVE_ACT5:-}"
        [ -n "$save5" ] || { [ -n "${3:-}" ] && save5="$(dirname "$(dirname "$3")")/BeforeCh4End/save"; }
        if [ -n "${AOT_RUNS:-}" ]; then
            # By name alone: menu-exit (its end is an exit), and PlugY's stash (issue #175: with the save, and
            # AOT_CPU=aot and AOT_ENV="M4_LAYOUT=ctr D2_PLAY=stash M4_FAST=1 M4_BOTTOM=map"; the second enters the game from the first's write folder).
            all=("${runs[@]}" "bot ${BOT_MS:-3600000}" "act5-load 130000" "chat-commands 80000" "coldplains 150000" "menu-exit 45000" "plugy-stash-move 115000" "plugy-stash-autosave 450000" "plugy-stash-load 100000" "plugy-stash-pages 100000" "plugy-points 80000" "plugy-extras 60000" "plugy-pages 75000" "net-host 130000" "net-host-exit 150000" "net-points 105000" "net-stash 125000" "net-gold 100000" "net-items 125000" "net-stash-pages 110000"); runs=()
            for r in "${all[@]}"; do [[ " $AOT_RUNS " == *" ${r% *} "* ]] && runs+=("$r"); done
        fi
        # AOT_OUT=<dir under build/>: this run's folders and logs there (build/m4-aot); AOT_BIN=<dir>: the
        # binary another run built there, not built again (a check and a timed run side by side:
        # the second with AOT_OUT of its own, AOT_BIN the first's and D2_AOT_BUILD=keep).
        out="${AOT_OUT:-build/m4-aot}"
        bin="${AOT_BIN:-$out}"
        save="${3:-}"
        mkdir -p "$ROOT/$out"
        # One build for every script (AOT_JOBS, 2: two of the generated C's objects side by side; the C is
        # in parts of AOT_PART_MB, issue #135, after one 44 MB file at -j2 ran out of Docker's 8 GB), then each
        # script in a folder of its own (build/m4-aot/<script>/, the binary shared: run-built). The
        # check's scripts run side by side, each qemu a thread of its own (AOT_PARALLEL=0: one at a
        # time); a timed run (AOT_MODE) one at a time unless AOT_PARALLEL=1, so the runs don't share
        # the host's cores. Each run is cut after AOT_TIMEOUT seconds (3600: side by side, Act II's
        # took over 1800 with another lane on the host).
        if [ -z "${AOT_BIN:-}" ] && ! run_in "$HOSTTEST_IMAGE" make -j"${AOT_JOBS:-2}" -C tests/m4 host OUT="/work/$out" ${AOT_MAKE[@]+"${AOT_MAKE[@]}"} \
                ${AOT_SPLIT:+AOT_SPLIT=1} > "$ROOT/$out/make.txt" 2>&1 < /dev/null; then
            echo "RESULT aot.build FAIL (see $out/make.txt)"
            grep -a "error" "$ROOT/$out/make.txt" | head -10 || true
            exit 1
        fi
        par="${AOT_PARALLEL:-}"
        [ -n "$par" ] || { [ "${AOT_MODE:-5}" = 5 ] && par=1 || par=0; }
        aot_run_one() { # <script> <ms>
            local name="$1" ms="$2" dir="$out/$1"
            rm -rf "${ROOT:?}/$dir" && mkdir -p "$ROOT/$dir/write"
            case "$name" in
            act2-east|chat-commands|coldplains|plugy-stash-move|plugy-stash-autosave|plugy-points|plugy-extras|plugy-pages|net-host|net-host-exit|net-points|net-stash|net-gold|net-items) cp -R "$save/." "$ROOT/$dir/write/" ;;
            act4-river) cp -R "$save4/." "$ROOT/$dir/write/" ;;
            act5-load) cp -R "$save5/." "$ROOT/$dir/write/" ;;
            bot) cp -R "${BOT_SAVE:-$(dirname "$(dirname "$save")")/DuringCh5Mid/save}/." "$ROOT/$dir/write/" ;;   # issue #189
            plugy-stash-load|plugy-stash-pages|net-stash-pages) cp -R "$ROOT/$out/plugy-stash-move/write/." "$ROOT/$dir/write/" ;;   # what the first saved
            esac
            local RUN_EXTRA=(-v "$game_mount:/game:ro" -e "D2_AOT=${AOT_MODE:-5}" -e "D2_AOT_FNS=${D2_AOT_FNS:-}" -e M4_VIRTUAL_CLOCK=1 -e WX86_FAKETSC=1
                       -e "M4_SCRIPT=$(cat "$ROOT/tests/m4/scripts/$name.txt")")
            for v in ${AOT_ENV:-}; do RUN_EXTRA+=(-e "$v"); done   # AOT_ENV="M4_ASYNCIO=1 D2_DCC=2": the console's ways
            # The bot's run (issue #189, AOT_RUNS=bot): the game enters the save's game and its bot port
            # listens on BOT_PORT (4777), published to this machine alone, for the controller (tools/lab).
            local RUN_NETWORK="${RUN_NETWORK:-}"
            if [ "$name" = bot ]; then
                RUN_NETWORK=bridge
                RUN_EXTRA+=(-p "127.0.0.1:${BOT_PORT:-4777}:${BOT_PORT:-4777}" -e "D2_BOT_PORT=${BOT_PORT:-4777}")
            fi
            [ -n "$RUN_NETWORK" ] || unset RUN_NETWORK
            run_in "$HOSTTEST_IMAGE" make -C tests/m4 run-built MS="$ms" OUT="/work/$dir" BIN_OUT="/work/$bin" TIMEOUT="${AOT_TIMEOUT:-3600}" \
                ${AOT_MAKE[@]+"${AOT_MAKE[@]}"} ${AOT_SPLIT:+AOT_SPLIT=1} > "$ROOT/$out/$name-make.txt" 2>&1 < /dev/null || true
            cp "$ROOT/$dir/err.txt" "$ROOT/$out/$name.txt" 2>/dev/null || : > "$ROOT/$out/$name.txt"
        }
        game_mount="$(host_path "$(cd "$2" && pwd)")"
        prog=()
        for r in ${runs[@]+"${runs[@]}"}; do
            rm -f "$ROOT/$out/${r% *}/err.txt"   # no earlier run's progress
            prog+=("${r% *}|$ROOT/$out/${r% *}/err.txt|${r#* }|$ROOT/tests/m4/scripts/${r% *}.txt")
        done
        lane_progress ${prog[@]+"${prog[@]}"} & progress_pid=$!
        pids=()
        for r in ${runs[@]+"${runs[@]}"}; do
            if [ "$par" = 1 ]; then aot_run_one "${r% *}" "${r#* }" & pids+=($!); else aot_run_one "${r% *}" "${r#* }"; fi
        done
        [ "${#pids[@]}" = 0 ] || wait "${pids[@]}"
        lane_progress_stop "$progress_pid"
        fail=0
        for r in ${runs[@]+"${runs[@]}"}; do
            name="${r% *}"
            last="$(grep -ah "aot check: .* since the start" "$ROOT/$out/$name.txt" | tail -1 || true)"
            differs="$(grep -ac "aot check: .* differs on its call" "$ROOT/$out/$name.txt" || true)"
            calls="$(sed -n 's/.*since the start \([0-9]*\) calls.*/\1/p' <<<"$last")"
            ndiff="$(sed -n 's/.*functions, \([0-9]*\) differ.*/\1/p' <<<"$last")"
            status="$(sed -n 's/^exit status //p' "$ROOT/$out/$name-make.txt" | tail -1)"
            # The game's own end: a script's run ends at its time (code 0); an exit of the game's
            # (an exception it raised, say) is a failure whatever was checked before it.
            code="$(sed -n 's/^\[rt\] RESULT .*code=\([0-9]*\).*/\1/p' "$ROOT/$out/$name.txt" | tail -1)"
            # The script's own end (issue #115): its last wait reached, else the game played something
            # else (a run that never got in game measures the menus).
            goal="$(sed -En 's/^[0-9]+ (wait|tapuntil) ([a-z0-9]+).*/\2/p' "$ROOT/tests/m4/scripts/$name.txt" | tail -1)"
            if [ -n "$goal" ] && ! grep -aq "autoplay: $goal reached" "$ROOT/$out/$name.txt"; then
                echo "RESULT aot.check.$name FAIL (the script never reached its last wait, $goal; see $out/$name.txt)"
                fail=1
            elif [ "${code:-x}" != 0 ]; then
                echo "RESULT aot.check.$name FAIL (the game ended with code ${code:-none}; ${last:-no aot check line}; see $out/$name.txt)"
                grep -ah "RaiseException\|exception" "$ROOT/$out/$name.txt" | head -3 || true
                fail=1
            elif [ "${AOT_MODE:-5}" != 5 ]; then
                echo "RESULT aot.run.$name PASS (mode ${AOT_MODE}, the game ran to its time)"
            elif [ -n "$calls" ] && [ "$calls" -gt 0 ] && [ "${ndiff:-1}" = 0 ] && [ "${differs:-0}" = 0 ]; then
                echo "RESULT aot.check.$name PASS (lane exit ${status:-?}; since the start ${last#*since the start })"
            else
                echo "RESULT aot.check.$name FAIL (lane exit ${status:-?}; ${last:-no aot check line: see $out/$name.txt})"
                grep -ah "aot check: .* differs" "$ROOT/$out/$name.txt" | head -5 || true
                fail=1
            fi
        done
        exit "$fail" ;;
    aot-census)  # <game-dir> (issue #135): every function on d2d's list given to the recompiler; what it refuses and
                 # what compiled code still hands to Box86, by cause, weighted by size and by the lane's executed
                 # bytes (build/m4-prof/*.err, WX86_HOTPROF=1 D2_NOLINK=1, where present); build/aot/census/census.txt
        [ -n "${2:-}" ] && [ -f "$2/Game.exe" ] || die "test aot-census <game-dir with Game.exe>"
        RUN_EXTRA=(-v "$(host_path "$(cd "$2" && pwd)/Game.exe"):/aot/Game.exe:ro")
        hot=()
        for f in "$ROOT"/build/m4-prof/*.err; do [ -f "$f" ] && hot+=(--hot "build/m4-prof/$(basename "$f")"); done
        aot_recompiler_build
        aot_recompile "$AOT_RECOMPILER" /aot/Game.exe --census --modes sig --out build/aot/census ${hot[@]+"${hot[@]}"} ;;
    aot-explain)  # <game-dir> <va,va,...> (issue #115): why each is left to Box86, with D2_AOT_SET's summaries
        [ -n "${2:-}" ] && [ -f "$2/Game.exe" ] && [ -n "${3:-}" ] || die "test aot-explain <game-dir> <va,...>"
        RUN_EXTRA=(-v "$(host_path "$(cd "$2" && pwd)/Game.exe"):/aot/Game.exe:ro")
        aot_recompiler_build
        # shellcheck disable=SC2046
        run_in "$HOSTTEST_IMAGE" "$AOT_RECOMPILER" /aot/Game.exe --explain "$3" $(aot_args) ;;
    aot-left)  # <game-dir> (issue #138): what Box86 still ran in the last test aot, run as AOT_MODE=1 AOT_ENV="WX86_HOTPROF=1
               # D2_NOLINK=1 M4_HOTPROF_TOP=20000": its block counter folded into functions, each classed by the
               # build's aot_spike.json (hooked, not hookable, refused, not on d2d's list), against the Box86
               # lane's profile of the same scripts (build/m4-prof/*.err) where there is one.
        [ -n "${2:-}" ] && [ -f "$2/Game.exe" ] || die "test aot-left <game-dir>"
        RUN_EXTRA=(-v "$(host_path "$(cd "$2" && pwd)/Game.exe"):/aot/Game.exe:ro")
        logs=(); base=()
        for f in "$ROOT"/build/m4-aot/{town-walk,fight,act2-east}.txt; do [ -f "$f" ] && logs+=("build/m4-aot/$(basename "$f")"); done
        for f in "$ROOT"/build/m4-prof/*.err; do [ -f "$f" ] && base+=("build/m4-prof/$(basename "$f")"); done
        [ "${#logs[@]}" -gt 0 ] || die "no build/m4-aot/<script>.txt: run test aot first"
        run_in "$HOSTTEST_IMAGE" python3 -I tools/aot/box86_left.py /aot/Game.exe build/aot/spike/aot_spike.json "${logs[@]}" \
            ${base[@]+--baseline "${base[@]}"} ;;
    aot-compare)  # <game-dir> <a> <b> [census] (issue #144): two recompilers on the same Game.exe, what they write
                  # compared (the C byte for byte, the reports but for their timings). Each of a and b is rs (this
                  # tree's tools/aot/recompile), rs@<rev> (that commit's) or py@<rev> (a commit's recompile.py,
                  # which this tree no longer has).
                  # D2_AOT_SET's functions (coverage by default), or with census d2d's whole list as aot-census.
                  # Output in build/aot/cmp/<side>/.
        [ -n "${2:-}" ] && [ -f "$2/Game.exe" ] && [ -n "${3:-}" ] && [ -n "${4:-}" ] ||
            die "test aot-compare <game-dir> <rs|rs@rev|py@rev> <rs|rs@rev|py@rev> [census]"
        RUN_EXTRA=(-v "$(host_path "$(cd "$2" && pwd)/Game.exe"):/aot/Game.exe:ro" -e "AOT_PART_MB=${AOT_PART_MB:-8}"
                   -e "AOT_PROGRESS=${AOT_PROGRESS:-30}")
        if [ "${5:-}" = census ]; then
            args=(--census --modes sig)
            for f in "$ROOT"/build/m4-prof/*.err; do [ -f "$f" ] && args+=(--hot "build/m4-prof/$(basename "$f")"); done
        else
            # shellcheck disable=SC2207
            D2_AOT_SET="${D2_AOT_SET:-coverage}"; args=($(aot_args))
        fi
        sides=()
        for side in "$3" "$4"; do
            label="${side//[^A-Za-z0-9._-]/_}"
            sides+=("$label")
            out="build/aot/cmp/$label"
            rm -rf "${ROOT:?}/$out"
            case "$side" in
            py@*)   # that commit's recompile.py, beside this one (it finds the shims' sources from its own path)
                ref="tools/aot/.recompile-$label.py"
                git -C "$ROOT" show "${side#py@}:tools/aot/recompile.py" > "$ROOT/$ref" || die "no recompile.py at ${side#py@}"
                st=0; AOT_MEASURE=1 aot_recompile python3 -I "$ref" /aot/Game.exe "${args[@]}" --out "$out" || st=$?
                rm -f "$ROOT/$ref"; [ "$st" = 0 ] || exit "$st" ;;
            rs) aot_recompiler_build && AOT_MEASURE=1 aot_recompile "$AOT_RECOMPILER" /aot/Game.exe "${args[@]}" --out "$out" ;;
            rs@*)   # that commit's crate, built beside this one's (the shims' sources are this tree's)
                src="build/aot/cmp-src/$label"
                rm -rf "${ROOT:?}/$src"; mkdir -p "$ROOT/$src"
                git -C "$ROOT" archive "${side#rs@}" tools/aot/recompile | tar -x -C "$ROOT/$src" ||
                    die "no tools/aot/recompile at ${side#rs@}"
                aot_recompiler_build "$src/tools/aot/recompile" "build/aot-rs/target-$label" &&
                    AOT_MEASURE=1 aot_recompile "build/aot-rs/target-$label/release/recompile" /aot/Game.exe "${args[@]}" --out "$out" ;;
            *)  die "aot-compare: a side is rs, rs@<rev> or py@<rev>, not $side" ;;
            esac || exit 1
        done
        run_in "$HOSTTEST_IMAGE" python3 -I tools/aot/compare.py "build/aot/cmp/${sides[0]}" "build/aot/cmp/${sides[1]}" ;;
    *)    die "test host | test x86 [golden] | test cpu [armv7|armv6] | test m3 | test report | test governor | test gameexe | test frames | test pad | test pool | test d2d [<game-dir>] | test tls | test m4 <game-dir> | test aot <game-dir> [<save-dir>] | test aot-explain <game-dir> <va,...> | test aot-census <game-dir> | test aot-left <game-dir> | test aot-compare <game-dir> <a> <b> [census] | test settings | test aim | test menu | test app-compile" ;;
    esac
    ;;
package)
    do_build release
    run_in "$TOOLCHAIN_IMAGE" sh scripts/package.sh release
    ;;
package-cia)   # [<game-dir> | --slim|--full <game-dir>]: the game app (+ the user's own 1.14d files) -> dist/cia/*.cia
    [ "${1:-}" = --prof ] && die "package-cia --prof is gone: every build has the profiler (INFO > profiler run)"
    mode=sdcard
    case "${1:-}" in --slim) mode=slim; shift ;; --full) mode=full; shift ;; --sdcard) shift ;; esac
    stage="$ROOT/build/cia/romfs/game"
    rm -rf "$ROOT/build/cia/romfs" "$ROOT/build/cia/art-src" "$ROOT"/build/cia/game-art* && mkdir -p "$stage"
    RUN_EXTRA=(-e "D2_CIA_MODE=$mode")
    [ -n "${D2_BANNER:-}" ] && RUN_EXTRA+=(-e "D2_BANNER=$D2_BANNER")
    [ -n "${D2_BANNER_FRAMES:-}" ] && RUN_EXTRA+=(-e "D2_BANNER_FRAMES=$D2_BANNER_FRAMES")
    [ -n "${D2_BANNER_TURN:-}" ] && RUN_EXTRA+=(-e "D2_BANNER_TURN=$D2_BANNER_TURN")
    # The HOME-menu art (packaging/cia/game_art.py) comes from the user's
    # Game.exe, d2data.mpq, d2exp.mpq and d2xmusic.mpq, mounted read-only outside the
    # RomFS: the CIA holds the icon, banner and tune made from them. (For
    # sdcard that is all that is used of the game directory.)
    art="${1:-${D2_GAME_DIR:-}}"
    if [ -n "$art" ]; then
        [ -f "$art/Game.exe" ] || die "package-cia <game-dir>: no Game.exe in $art"
        art="$(cd "$art" && pwd)"
        for f in "$art"/*; do
            case "$(basename "$f" | tr 'A-Z' 'a-z')" in
            game.exe|d2data.mpq|d2exp.mpq|d2xmusic.mpq) RUN_EXTRA+=(-v "$(host_path "$f"):/work/build/cia/art-src/$(basename "$f"):ro") ;;
            esac
        done
    fi
    if [ "$mode" != sdcard ]; then
        [ -n "${1:-}" ] && [ -f "$1/Game.exe" ] || die "package-cia --$mode <game-dir with Game.exe and the MPQs>"
        game="$(cd "$1" && pwd)"
        # Slim: only what the game reads without audio or cinematics; the rest
        # become empty MPQs (package-cia.sh). Files are bind-mounted one by one
        # (read-only) into the RomFS staging folder: nothing is copied.
        keep='^(game\.exe|d2data\.mpq|d2exp\.mpq|d2char\.mpq|d2sfx\.mpq|patch_d2\.mpq)$'
        for f in "$game"/*; do
            b="$(basename "$f")"
            [ -f "$f" ] || continue
            if [ "$mode" = full ] || echo "$b" | tr 'A-Z' 'a-z' | grep -Eq "$keep"; then
                RUN_EXTRA+=(-v "$(host_path "$f"):/work/build/cia/romfs/game/$b:ro")
            fi
        done
    fi
    ensure_image hosttest "$HOSTTEST_IMAGE"
    ensure_image toolchain "$TOOLCHAIN_IMAGE"
    ensure_image ctrtools "$CTRTOOLS_IMAGE"
    saved_extra=(${RUN_EXTRA[@]+"${RUN_EXTRA[@]}"}); RUN_EXTRA=()
    run_in "$HOSTTEST_IMAGE" make -C tests/cpu VARIANT=armv6 lib >/dev/null     # the patched backend tree
    # The one CIA (issue #205): 3ds-d2-aot-..., the game's code compiled ahead (CpuAot) and no Box86
    # in it. It needs <game-dir>: the recompiler reads its Game.exe.
    cia_cpus=aot
    [ -n "$art" ] || die "package-cia <game-dir>: the recompiler reads its Game.exe"
    aot_build_asked="${D2_AOT_BUILD:-}"; aot_set_asked="${D2_AOT_SET:-}"
    for cia_cpu in $cia_cpus; do
    RUN_EXTRA=(); AOT_MAKE=()
    ctr_out=build/cpu/ctr-aot; ctr_cpu=()
    D2_AOT_BUILD="$aot_build_asked"; D2_AOT_SET="$aot_set_asked"
    if [ "$cia_cpu" = aot ]; then   # the whole list compiled: all of the game's code is the AOT's
        ctr_out=build/cpu/ctr-aot; ctr_cpu=(CPU=aot)
        [ -z "${AOT_SAMPLE:-}" ] || { ctr_out=build/cpu/ctr-aot-sample; ctr_cpu+=(AOT_SAMPLE=1); }   # its sampled profile (docs/aot.md)
        if [ -n "${AOT_OPT:-}" ]; then   # the generated C at another optimisation, in a build directory of its own
            aot_tag="$(printf %s "$AOT_OPT" | tr -cd 'A-Za-z0-9')"; ctr_out="$ctr_out-$aot_tag"; ctr_cpu+=("AOT_TAG=$aot_tag")
        fi
        [ "$aot_build_asked" = keep ] || D2_AOT_BUILD=1   # keep: the C the last run wrote, if it was the whole list's
        D2_AOT_SET=whole
    fi
    if [ "${D2_AOT_BUILD:-}" = 1 ] || [ "${D2_AOT_BUILD:-}" = keep ]; then   # the AOT spike (issue #113): needs the user's Game.exe (keep: the C the last run wrote)
        [ -n "$art" ] || die "D2_AOT_BUILD=$D2_AOT_BUILD package-cia <game-dir>: the recompiler reads its Game.exe"
        aot_prepare "$art" "$cia_cpu"
        echo "docker.sh: this CIA holds code compiled from Game.exe, which may be shared; Game.exe, the MPQs and saves may not (docs/aot.md)"
    fi
    # Reports (issue #26): the build ID and version ("0.4.0-dev" unless built
    # from its release tag: scripts/version.sh, issue #61), and the Sentry
    # project if D2_REPORT_DSN is set (even to nothing: no reports); otherwise
    # the Makefile takes packaging/cia/report.dsn.
    version="$(sh "$ROOT/scripts/version.sh")"
    bid="$(build_id)"
    # The build ID covers the AOT step: the recompiler's and its arguments'
    # hash, never Game.exe's.
    [ ${#AOT_MAKE[@]} -gt 0 ] && bid="$bid-aot$(cat "$ROOT"/tools/aot/recompile/Cargo.lock "$ROOT"/tools/aot/recompile/src/*.rs "$ROOT"/src/game/native_sites_table.h "$(aot_args_file)" | sha256sum | cut -c1-6)"
    report_vars=(BUILD_ID="$bid" D2_VERSION="$version" ${AOT_MAKE[@]+"${AOT_MAKE[@]}"} ${ctr_cpu[@]+"${ctr_cpu[@]}"})
    [ -n "${D2_REPORT_DSN+x}" ] && report_vars+=(D2_REPORT_DSN="$D2_REPORT_DSN")
    # The AOT parts first, AOT_JOBS at a time (2; issue #135: at -j8 cc1 ran out of Docker's 8 GB).
    [ ${#AOT_MAKE[@]} -gt 0 ] && run_in "$TOOLCHAIN_IMAGE" make -s -j"${AOT_JOBS:-2}" -C tests/cpu/ctr "${report_vars[@]}" aot-objs
    run_in "$TOOLCHAIN_IMAGE" make -s -j8 -C tests/cpu/ctr "${report_vars[@]}" "../../../$ctr_out/3ds-d2-game-cia.elf" "../../../$ctr_out/tls.bin"
    RUN_EXTRA=(${saved_extra[@]+"${saved_extra[@]}"} -e "D2_VERSION=$version" -e "D2_BUILD_ID=$bid" -e "D2_CIA_CPU=$cia_cpu" -e "D2_CIA_ELF_DIR=$ctr_out")   # the CIA's name and code
    # The icon, banner model and tune (packaging/cia/game_art.py), made once: the banner's
    # version line is "v1.14D".
    if [ -n "$art" ] && [ ! -d "$ROOT/build/cia/game-art-$cia_cpu" ]; then
        ensure_image banner "$BANNER_IMAGE"
        mkdir -p "$ROOT/build/cia/game-art-$cia_cpu"
        RUN_EXTRA+=(-e "D2_BANNER_VERSION=v1.14D")
        run_in "$BANNER_IMAGE" python3 -I packaging/cia/game_art.py build/cia/art-src "build/cia/game-art-$cia_cpu" /opt/pycgfx
    fi
    run_in "$CTRTOOLS_IMAGE" sh scripts/package-cia.sh
    done
    ;;
sdcard-folder)   # [--full] <game-dir>: dist/sdcard/3ds/3ds-d2/game/ to copy once to the SD card root
    full=0; [ "${1:-}" = --full ] && { full=1; shift; }
    [ -n "${1:-}" ] && [ -f "$1/Game.exe" ] || die "sdcard-folder [--full] <game-dir with Game.exe and the MPQs>"
    game="$(cd "$1" && pwd)"
    dest="$ROOT/dist/sdcard/3ds/3ds-d2/game"
    rm -rf "$ROOT/dist/sdcard" && mkdir -p "$dest"
    # The files the game reads (hard links: nothing is copied on this disk;
    # cp if the game directory is on another volume), and empty MPQs for the
    # cinematics, music and speech it only checks for (as in the slim CIA).
    for f in "$game"/*; do
        b="$(basename "$f")"; l="$(echo "$b" | tr 'A-Z' 'a-z')"
        case "$l" in
        game.exe|d2data.mpq|d2exp.mpq|d2char.mpq|d2sfx.mpq|patch_d2.mpq) ln "$f" "$dest/$b" 2>/dev/null || cp "$f" "$dest/$b" ;;
        *.mpq) [ "$full" = 1 ] && { ln "$f" "$dest/$b" 2>/dev/null || cp "$f" "$dest/$b"; } ;;
        esac
    done
    # Slim: empty MPQs for the archives the game only checks for. Full: the
    # real ones (music, speech and the cinematics).
    if [ "$full" = 0 ]; then
        for f in d2video.mpq d2xvideo.mpq d2music.mpq d2xmusic.mpq d2speech.mpq d2xtalk.mpq; do
            python3 -I "$ROOT/packaging/cia/make_stub_mpq.py" "$dest/$f"
        done
    fi
    ls -la "$dest"; du -sh "$ROOT/dist/sdcard"
    echo "copy dist/sdcard/3ds onto the SD card root (it merges into the existing 3ds folder),"
    echo "then install the CIA from: scripts/docker.sh package-cia"
    ;;
redivivus-arm32)   # (issue #206): Redivivus' headless server built from its source for 32-bit ARM (ARMv6K,
               # hard float, on Linux): what compiles, what does not, how large. build/redivivus/arm32/summary.txt.
               # WHAT=game: the whole game, its client too (build/redivivus/arm32-game/).
               # OPT=-O2 or -Os: an optimised build (build/redivivus/arm32-O2/). TARGET, BUILD_TYPE and JOBS as tools/redivivus/arm32-build.sh has them. No game files.
    [ -d "$ROOT/third_party/redivivus/Source" ] || die "redivivus-arm32: no third_party/redivivus (git submodule update --init third_party/redivivus)"
    ensure_image hosttest "$HOSTTEST_IMAGE"
    redivivus_image
    "$ROOT/tools/redivivus/source.sh"
    RUN_EXTRA=(-e "TARGET=${TARGET:-}" -e "BUILD_TYPE=${BUILD_TYPE:-}" -e "JOBS=${JOBS:-}" -e "OPT=${OPT:-}" -e "WHAT=${WHAT:-}" -e "CC=${CC:-}" -e "DEBUG=${DEBUG:-}")
    run_in "$REDIVIVUS_IMAGE" sh -c 'TARGET=${TARGET:-} BUILD_TYPE=${BUILD_TYPE:-} JOBS=${JOBS:-6} OPT=${OPT:-} WHAT=${WHAT:-server} CC=${CC:-} tools/redivivus/arm32-build.sh' ;;
redivivus-ctr)   # (issue #206): Redivivus' whole game compiled, unit by unit, with the 3DS's own toolchain
               # (devkitARM, newlib, libctru, SDL3's 3DS port): build/redivivus/ctr/summary.txt says what does
               # not compile, which is what its layer asks of a system that a 3DS has not. No game files.
               # Compiled objects are cached (ccache, task 82): the folder ~/.cache/3ds-d2/ccache-$IMAGE_TAG
               # is this agent's own, shared by its task clones; D2_CCACHE_DIR overrides it.
    [ -d "$ROOT/third_party/redivivus/Source" ] || die "redivivus-ctr: no third_party/redivivus (git submodule update --init third_party/redivivus)"
    ensure_image toolchain "$TOOLCHAIN_IMAGE"
    docker build -q --target redivivus-ctr -t "$REDIVIVUS_CTR_IMAGE" "$(host_path "$ROOT")" >/dev/null
    "$ROOT/tools/redivivus/source.sh"
    red_id="$(build_id)"
    # The object cache (issue #206, task 82): a host folder of this agent's own, named by the
    # image tag (the agent's name where the lab sets it), so every task clone of the agent
    # starts from the objects the others compiled and no two agents on a machine share a cache.
    # A host folder, not a named volume: the container runs as the host user (-u in run_in), and
    # a named volume is root's, which the host user cannot write. cc-skip.sh routes the compiler
    # through ccache where CCACHE_DIR is set; the folder is the cache. D2_CCACHE_DIR, where set,
    # is the folder to use (the main checkout's build/ccache, say, shared by its task clones).
    ccache_host="${D2_CCACHE_DIR:-$HOME/.cache/3ds-d2/ccache-$IMAGE_TAG}"
    mkdir -p "$ccache_host"
    RUN_EXTRA=(-v "$(host_path "$ccache_host"):/ccache" -e "CCACHE_DIR=/ccache")
    RUN_EXTRA+=(-e "JOBS=${JOBS:-}" -e "RED_UNITS=${RED_UNITS:-}" -e "RED_UNIT_FLAGS=${RED_UNIT_FLAGS:-}" -e "RED_PROF=${RED_PROF:-}"   # (a test: tools/redivivus/cc-skip.sh; RED_PROF: the profiling hooks in compat.c)
               -e "D2_BUILD_ID=$red_id" -e "D2_VERSION=$(sh "$ROOT/scripts/version.sh")")
    # (Where the port's problem reports go, as package-cia has it: given on where it is set, even
    # to nothing; otherwise packaging/cia/report.dsn is read by the build itself.)
    [ -n "${D2_REPORT_DSN+x}" ] && RUN_EXTRA+=(-e "D2_REPORT_DSN=$D2_REPORT_DSN")
    run_in "$REDIVIVUS_CTR_IMAGE" sh -c 'JOBS=${JOBS:-6} tools/redivivus/ctr-build.sh' ;;
redivivus-ctr-cia)   # (issue #206): that ELF as a CIA of its own title (0xD2D3E, "(RED)"): dist/cia/3ds-d2-red-*.cia
    ensure_image toolchain "$TOOLCHAIN_IMAGE"
    ensure_image ctrtools "$CTRTOOLS_IMAGE"
    # (The TLS module for problem reports, the AOT build's own: made where it is not there yet.)
    run_in "$TOOLCHAIN_IMAGE" make -s -C tests/cpu/ctr ../../../build/cpu/ctr-aot/tls.bin
    RUN_EXTRA=(-e "D2_BUILD_ID=$(build_id)" -e "D2_VERSION=$(sh "$ROOT/scripts/version.sh")")
    run_in "$CTRTOOLS_IMAGE" sh tools/redivivus/ctr-cia.sh ;;
redivivus-arm32-run)   # <game-dir> (issue #206): that d2host started under qemu's user emulation with the game's
               # files, for SECONDS_RUN (60): build/redivivus/arm32<OPT>/run.txt. WHAT=game: the whole game,
               # with no screen and no sound, by a script of tools/redivivus/scripts (SCRIPT=title) whose
               # frames are saved in build/redivivus/arm32-game<OPT>/shots. The game's files are mounted
               # read-only and copied nowhere.
    [ -n "${1:-}" ] && [ -f "$1/d2data.mpq" ] || die "redivivus-arm32-run <game-dir with the MPQs>"
    redivivus_image
    RUN_EXTRA=(-v "$(host_path "$(cd "$1" && pwd)"):/game:ro" -e "OPT=${OPT:-}" -e "SECONDS_RUN=${SECONDS_RUN:-}" -e "ARGS=${ARGS:-}" -e "BIN=${BIN:-}" -e "WHAT=${WHAT:-}" -e "CC=${CC:-}" -e "SCRIPT=${SCRIPT:-}")
    run_in "$REDIVIVUS_IMAGE" tools/redivivus/arm32-run.sh ;;
redivivus-bridge)   # (issue #197): what this port changes in Game.exe (the natives' sites, the functions replaced
               # whole), by the function and the source file of Redivivus each is in: build/redivivus/bridge.tsv and
               # bridge.md. From the port's own tables and third_party/redivivus' address maps: no game files.
    [ -d "$ROOT/third_party/redivivus/Source" ] || die "redivivus-bridge: no third_party/redivivus (git submodule update --init third_party/redivivus)"
    aot_recompiler_build
    run_in "$HOSTTEST_IMAGE" "$AOT_RECOMPILER" --bridge ;;
plugy-sites)   # <game-dir> (issue #175): PlugY's patch sites on Game.exe 1.14d, read from third_party/PlugY's
               # source and checked against the game's bytes (tools/plugy/sites, Rust): src/plugy/SITES.md
    [ -n "${1:-}" ] && [ -f "$1/Game.exe" ] || die "plugy-sites <game-dir with Game.exe>"
    [ -d "$ROOT/third_party/PlugY/PlugY" ] || die "plugy-sites: no third_party/PlugY (git submodule update --init third_party/PlugY)"
    RUN_EXTRA=(-v "$(host_path "$(cd "$1" && pwd)/Game.exe"):/aot/Game.exe:ro")
    aot_recompiler_build tools/plugy/sites build/plugy-rs/target
    run_in "$HOSTTEST_IMAGE" sh -c 'build/plugy-rs/target/release/plugy-sites third_party/PlugY/PlugY /aot/Game.exe --md > build/plugy-rs/SITES.md'
    cp "$ROOT/build/plugy-rs/SITES.md" "$ROOT/src/plugy/SITES.md"
    echo "src/plugy/SITES.md: $(grep -c '^| Install_\|^|  |' "$ROOT/src/plugy/SITES.md" || true) rows"
    ;;
plugy-funcs)   # (issue #175): the game's functions and variables PlugY names, at their 1.14d addresses, from
               # third_party/PlugY's D2Funcs.h (tools/plugy/funcs, Rust): src/plugy/d2_funcs.inc
    [ -f "$ROOT/third_party/PlugY/Commons/D2Funcs.h" ] || die "plugy-funcs: no third_party/PlugY (git submodule update --init third_party/PlugY)"
    aot_recompiler_build tools/plugy/funcs build/plugy-rs/target
    run_in "$HOSTTEST_IMAGE" sh -c 'build/plugy-rs/target/release/plugy-funcs third_party/PlugY/Commons/D2Funcs.h > build/plugy-rs/d2_funcs.inc'
    cp "$ROOT/build/plugy-rs/d2_funcs.inc" "$ROOT/src/plugy/d2_funcs.inc"
    echo "src/plugy/d2_funcs.inc: $(grep -c '^PLUGY_' "$ROOT/src/plugy/d2_funcs.inc") lines"
    ;;
plugy-strings)   # (issue #175): PlugY's own strings in English, from third_party/PlugY's LocalizedStrings.ini
                 # (tools/plugy/strings, Rust): src/plugy/strings.inc
    [ -f "$ROOT/third_party/PlugY/PlugYInstaller/PlugY/LocalizedStrings.ini" ] || die "plugy-strings: no third_party/PlugY (git submodule update --init third_party/PlugY)"
    aot_recompiler_build tools/plugy/strings build/plugy-rs/target
    run_in "$HOSTTEST_IMAGE" sh -c 'build/plugy-rs/target/release/plugy-strings third_party/PlugY/PlugYInstaller/PlugY/LocalizedStrings.ini third_party/PlugY/PlugYInstaller/PlugY/statsinterface.txt > build/plugy-rs/strings.inc'
    cp "$ROOT/build/plugy-rs/strings.inc" "$ROOT/src/plugy/strings.inc"
    echo "src/plugy/strings.inc: $(grep -c '^PLUGY_' "$ROOT/src/plugy/strings.inc") lines"
    ;;
repro)
    ensure_image toolchain "$TOOLCHAIN_IMAGE"
    id="$(build_id)"
    run_in "$TOOLCHAIN_IMAGE" sh scripts/repro.sh "$id"
    ;;
shell)
    if [ "${1:-}" = hosttest ]; then ensure_image hosttest "$HOSTTEST_IMAGE"; run_in "$HOSTTEST_IMAGE" bash
    else ensure_image toolchain "$TOOLCHAIN_IMAGE"; run_in "$TOOLCHAIN_IMAGE" bash; fi
    ;;
*)
    # The whole header comment, not a fixed range of it: a command added to the list below is
    # discoverable here without this line being changed again (redivivus-bridge was not, #224).
    awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"
    exit 2
    ;;
esac
