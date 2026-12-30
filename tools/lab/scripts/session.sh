#!/usr/bin/env bash
# One session of the bot (issue #189, docs/bot-lab.md): the game started, kolbot run against it by
# the lab, and what both wrote gathered in one folder for the dashboard.
#
#   tools/lab/scripts/session.sh --target lane|azahar|console --out <dir> [--experiment hammerdin-baal]
#       [--seconds 600] [--runs 1] [--mode held|free] [--entry default.dbj] [--cia <file>]
#       [--host <address> [--port 4777]] [--character <name> [--fresh]]
#
# In <dir> afterwards: game.log (the game's), lab.log (the controller's and kolbot's),
# events.jsonl (the bot's record), shots/ (the run's pictures and clips, named in events.jsonl),
# session.json (what was asked, and how it ended).
#
# lane: the compiled game on Linux (scripts/docker.sh test aot, AOT_RUNS=bot), already built with
#   the bot's set (docs/bot-lab.md, "Running"); the controller runs in the lane's container when
#   build/lab/node holds Node for Linux (a round trip is shorter there), else here through the
#   container's published port.
# azahar: the newest CIA under dist/cia (or --cia), its bot port turned on by botport= in
#   settings.txt; the controller runs here.
# console: a game that runs already on another machine, a real console on the network, at --host
#   and --port: nothing is started here but the controller. On the console the bot port is turned
#   on in the game's options (OPTIONS, its second page, "test: bot port": its note then shows the address), for
#   that session of the game only. The game may stand in its menus (the controller goes in, with
#   the character chosen there) or in a game. Its log is on its card: the controller asks for it
#   over the port and game.log is what came.
# --character <name>: the run plays a character of the lab's own, kept in build/lab/chars/<name>
#   (its save folder, and kolbot-SoloPlay's record of it): the run starts from that save and the
#   save as the game left it is kept for the next. Not there yet, or with --fresh, the save is an
#   empty one and the lab makes the character in the game's menus (the profile's class); with
#   --fresh, what was there is kept aside under its date, not overwritten. The lane only, so far.
set -euo pipefail
# (All of it in one function, read whole before any of it runs: bash reads a script as it goes, and
# one changed on disk during a session lost that session its end.)
main() {
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT"

target="" out="" experiment="hammerdin-baal" seconds=600 runs=1 mode="" entry="" cia="" host="" port=4777 character="" fresh=0
while [ $# -gt 0 ]; do
  case "$1" in
    --target) target="$2"; shift 2 ;;
    --out) out="$2"; shift 2 ;;
    --experiment) experiment="$2"; shift 2 ;;
    --seconds) seconds="$2"; shift 2 ;;
    --runs) runs="$2"; shift 2 ;;
    --mode) mode="$2"; shift 2 ;;
    --entry) entry="$2"; shift 2 ;;
    --cia) cia="$2"; shift 2 ;;
    --host) host="$2"; shift 2 ;;
    --port) port="$2"; shift 2 ;;
    --character) character="$2"; shift 2 ;;
    --fresh) fresh=1; shift ;;
    *) echo "session.sh: unknown option $1" >&2; exit 2 ;;
  esac
done
[ -n "$target" ] && [ -n "$out" ] || { echo "session.sh --target lane|azahar|console --out <dir> [...]" >&2; exit 2; }
[ -n "$mode" ] || { [ "$target" = lane ] && mode=held || mode=free; }
if [ "$target" = console ]; then
  # (An address, and nothing that a command would read as an option of its own.)
  [[ "$host" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$ ]] || { echo "session.sh: --target console needs --host <address>" >&2; exit 2; }
  [[ "$port" =~ ^[0-9]{1,5}$ ]] && [ "$port" -ge 1 ] && [ "$port" -le 65535 ] || { echo "session.sh: --port is 1 to 65535" >&2; exit 2; }
fi
# kolbot and D2BS are submodules an ordinary clone leaves out: said here, before a lane is built for
# half an hour and the controller then finds it has no bot to run (an agent's first run, #195).
for need in third_party/kolbot/d2bs/kolbot/default.dbj third_party/d2bs/D2Ptrs.h; do
  [ -f "$need" ] || { echo "session.sh: the lab needs ${need%/*/*}: git submodule update --init --checkout third_party/kolbot third_party/d2bs" >&2; exit 2; }
done
mkdir -p "$out"
out="$(cd "$out" && pwd)"
profile="session-$(basename "$out")"
lab_args=(--experiment "$experiment" --profile "$profile" --mode "$mode" --ms "$((seconds * 1000))" --runs "$runs")
[ -z "$entry" ] || lab_args+=(--entry "$entry")
# A profile of kolbot-SoloPlay's plays the game as it was made: none of the port's gameplay options
# (PlugY's larger stash is not the stash SoloPlay's own count of its squares is for).
profile_file="tools/lab/profiles/${experiment%.json}.json"
[ -f "$profile_file" ] || profile_file="build/lab/profiles/${experiment%.json}.json"   # one made in the dashboard
solo=0
[ -f "$profile_file" ] && grep -q '"solo"' "$profile_file" && solo=1
# (Its bot is a submodule of kolbot's own: said before the lane is started for it.)
if [ "$solo" = 1 ] && [ -z "$(ls third_party/kolbot/d2bs/kolbot/libs/SoloPlay 2>/dev/null)" ]; then
  echo "session.sh: this profile needs kolbot-SoloPlay: git -C third_party/kolbot submodule update --init --checkout d2bs/kolbot/libs/SoloPlay" >&2; exit 2
fi
# (M4_FRAME_READS: each file the game's thread reads, by name and the game's clock, beside the bot's
# record: tools/lab/src/reads.ts makes of the two what each area and monster needs read, issue #190.)
lane_env_default="M4_LAYOUT=ctr-n3 M4_BEYOND_MB=48 M4_SPRITE_MB=38 D2_PLAY=stash M4_FAST=1 M4_FRAME_READS=/work/build/m4-bot/bot/reads.txt"
[ "$solo" = 1 ] && lane_env_default="M4_LAYOUT=ctr-n3 M4_BEYOND_MB=48 M4_SPRITE_MB=38 M4_FAST=1 M4_FRAME_READS=/work/build/m4-bot/bot/reads.txt"
bot_save=""
if [ -n "$character" ]; then
  [[ "$character" =~ ^[A-Za-z][A-Za-z0-9_-]{0,31}$ ]] || { echo "session.sh: --character is a name of letters, digits, - and _" >&2; exit 2; }
  [ "$target" = lane ] || { echo "session.sh: --character is for the lane so far" >&2; exit 2; }
  chardir="build/lab/chars/$character"
  if [ "$fresh" = 1 ] && [ -d "$chardir" ]; then
    mv "$chardir" "$chardir.$(date -u +%Y%m%dT%H%M%SZ)"   # kept aside, not overwritten
  fi
  if [ ! -f "$chardir/save/registry.txt" ]; then
    # An empty save: a save folder's settings with no character in it.
    mkdir -p "$chardir/save/Diablo II/Save"
    cp dist/save/BeforeCh1End/save/registry.txt "$chardir/save/registry.txt"
    [ ! -f dist/save/BeforeCh1End/save/default.key ] || cp dist/save/BeforeCh1End/save/default.key "$chardir/save/default.key"
    lab_args+=(--create on)
  fi
  bot_save="$ROOT/$chardir/save"
  lab_args+=(--chardir "$chardir")
fi
started="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
status=0

# Ending what this session started (#224): by the process ids noted when they were started, asked
# first (TERM), killed if still there after a few seconds, checked gone — never by name. Another
# session on this machine may run its own emulator or lane, and it is not ours to end.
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
end_noted() {   # end_noted <pid>...: the noted pids and their trees, asked first, then killed
  local pids="" p left=""
  for p in "$@"; do
    if [ -n "$p" ] && kill -0 "$p" 2>/dev/null; then pids="$pids $(tree "$p")"; fi
  done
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
  for p in $left; do gone "$p" || echo "session.sh: pid $p did not end" >&2; done
  return 0
}
lane_id="" lane_pid="" emu_pid="" ctl_pid=""   # what this session started, noted as it starts
end_lane() {   # the lane container this session noted, and no other: asked, killed, checked gone
  if [ -z "$lane_id" ]; then return 0; fi
  docker stop --time 5 "$lane_id" >/dev/null 2>&1 || true   # (asked first; killed after 5 s if still there)
  if docker ps -q --filter "id=$lane_id" 2>/dev/null | grep -q .; then
    echo "session.sh: the lane container ${lane_id:0:12} did not end" >&2
  fi
  lane_id=""
}
end_mine() {   # what this session noted, by target (a console's game is not ours to end)
  case "$target" in
  lane) end_lane; end_noted "$lane_pid" ;;
  azahar) end_noted "$emu_pid" "$ctl_pid" ;;
  esac
  return 0
}

# Cancelled (the dashboard's Cancel, Ctrl-C): what this session started is ended with it.
# (A console's game is not ours to end: its controller goes, and the game plays on.)
trap 'end_mine; exit 130' INT TERM

case "$target" in
lane)
  # (Proposal 64: a lane container of this checkout already running — a leftover of a crashed
  # earlier session, which can take the bot port or the card — is said, not ended: another
  # session's container is not ours to end. Matched by this agent's image tag, as the discovery
  # below is; the line goes to this session's own log, where the failure would otherwise be
  # unexplained.)
  leftover="$(docker ps --filter "ancestor=3ds-d2/hosttest:${D2_IMAGE_TAG:-local}" --no-trunc --format '{{.ID}} {{.Command}}' 2>/dev/null | grep "run-built" | cut -d' ' -f1 | head -1 || true)"
  [ -z "$leftover" ] || echo "session.sh: a lane container of this checkout is already running (${leftover:0:12}): not this session's, left running" >&2
  # (A lane container already running is not this session's: it is left running. What this session
  # starts is noted below — the container's id when it appears — and ended by that id, never by
  # image: another session's container is not ours to end.)
  ( [ -z "$bot_save" ] || export BOT_SAVE="$bot_save"
    # (The lane cuts a run after an hour of this machine's time unless told otherwise, and a
    # script that asks much runs the lane's clock at half the wall's: a run of two hours was cut
    # at its twenty-eighth minute.)
    export AOT_TIMEOUT="${AOT_TIMEOUT:-$((seconds * 4 + 1800))}"
    # The game's compiled code is kept from run to run while what it is made from is the same: the
    # recompiler, the natives' sites, the list of functions, the Game.exe. A checkout that moved on
    # (an agent's, pulled since its last build) has it made again, an hour and more; kept blindly,
    # the game stopped at its start ("this Game.exe isn't the one this build was compiled from").
    made_from="$(cat tools/aot/recompile/Cargo.lock tools/aot/recompile/src/*.rs src/game/native_sites_table.h tools/aot/whole.args dist/game/Game.exe 2>/dev/null | shasum -a 256 | cut -c1-32)"
    aot_build=1
    [ -f build/aot/spike/aot_spike.c ] && [ "$(cat build/aot/spike/.lab-made-from 2>/dev/null)" = "$made_from" ] && aot_build=keep
    # (Taken away only where it is made again: a run that kept it and ended early, before the game
    # ran, had it gone, and the next run built for half an hour what was there.)
    [ "$aot_build" = keep ] || rm -f build/aot/spike/.lab-made-from
    ( while kill -0 $$ 2>/dev/null; do   # (said only once the game runs: then it was built whole)
        if docker ps --filter "ancestor=3ds-d2/hosttest:${D2_IMAGE_TAG:-local}" --no-trunc --format '{{.Command}}' | grep -q "run-built"; then echo "$made_from" > build/aot/spike/.lab-made-from; break; fi
        sleep 5
      done ) &
    AOT_CPU=aot D2_AOT_SET=whole AOT_MODE=1 D2_AOT_BUILD=$aot_build AOT_RUNS=bot AOT_PARALLEL=0 AOT_OUT=build/m4-bot BOT_MS=$(((seconds + 600) * 1000)) LANE_PROGRESS=0 \
      AOT_ENV="${LANE_ENV:-$lane_env_default}" \
      scripts/docker.sh test aot dist/game dist/save/BeforeCh1End/save > "$out/lane.txt" 2>&1 || true ) &
  lane_pid=$!
  # The lane's own start: at once when the game is built, an hour and more when its code has to be
  # compiled again first. Waited for as long as the lane's command lives.
  id=""
  while kill -0 "$lane_pid" 2>/dev/null; do
    id="$(docker ps --filter "ancestor=3ds-d2/hosttest:${D2_IMAGE_TAG:-local}" --no-trunc --format '{{.ID}} {{.Command}}' | grep "run-built" | cut -d' ' -f1 | head -1 || true)"
    [ -n "$id" ] && break
    sleep 2
  done
  lane_id="$id"   # the container this session started, noted
  if [ -z "$id" ]; then
    # What the lane said of itself goes with the session: on an agent's machine it is all the lab sees.
    cp build/m4-bot/bot.txt "$out/lane-bot.txt" 2>/dev/null || true
    cp build/m4-bot/bot-make.txt "$out/lane-make.txt" 2>/dev/null || true
    cp build/m4-bot/bot/err.txt "$out/game.log" 2>/dev/null || true
    echo "session.sh: the lane did not start (see $out/lane.txt, lane-bot.txt and lane-make.txt beside it)" >&2; exit 1
  fi
  if [ -x build/lab/node/bin/node ]; then
    # (the lab's own settings from here go in with it)
    lab_env=()
    for v in LAB_ALSO LAB_LINK LAB_DEFER LAB_SUMS LAB_RUNS LAB_SHARE LAB_PARTS LAB_SLEEPREAD LAB_VERIFY LAB_MISS LAB_LAG_MS LAB_LAG_KBS; do [ -z "${!v:-}" ] || lab_env+=(-e "$v=${!v}"); done
    docker exec -u "$(id -u):$(id -g)" -e HOME=/tmp ${lab_env[@]+"${lab_env[@]}"} -w /work/tools/lab "$id" /work/build/lab/node/bin/node src/run.ts "${lab_args[@]}" > "$out/lab.log" 2>&1 || status=$?
  else
    ( cd tools/lab && node src/run.ts "${lab_args[@]}" ) > "$out/lab.log" 2>&1 || status=$?
  fi
  cp build/m4-bot/bot/err.txt "$out/game.log" 2>/dev/null || true
  end_lane
  cp build/m4-bot/bot/reads.txt "$out/reads.txt" 2>/dev/null || true
  # The character's save as the game left it, for its next run (only what a run that got into a
  # game left: a save folder with a character in it).
  if [ -n "$character" ] && ls build/m4-bot/bot/write/"Diablo II"/Save/*.d2s >/dev/null 2>&1; then
    mkdir -p "$chardir/save"
    cp -R build/m4-bot/bot/write/. "$chardir/save/"
  fi
  wait || true
  ;;
azahar)
  # (Proposal 64: an emulator of this checkout already running — a leftover of a crashed earlier
  # session, which can take the bot port or the card — is said, not ended: another session's
  # Azahar is not ours to end. Matched by this checkout's own build/azahar path, which the
  # portable copy's binary and its card are under; the pattern is escaped for pgrep's regex, as
  # run-game-azahar.sh escapes its title file's.)
  az_pat="$(printf '%s' "$ROOT/build/azahar/" | sed 's/[][\\.^$*+?(){}|]/\\&/g')"
  leftover="$(pgrep -f "$az_pat" 2>/dev/null | tr '\n' ' ' | sed 's/ *$//' || true)"
  [ -z "$leftover" ] || echo "session.sh: an emulator of this checkout is already running (pid $leftover): not this session's, left running" >&2
  [ -n "$cia" ] || cia="$(ls -t dist/cia/*aot*.cia | head -1)"
  # (An emulator already running is not this session's: it is left running. What this session
  # starts is noted below — the emulator's script and the controller, by pid — and ended by pid,
  # never by name: another session's Azahar is not ours to end.)
  # LAB_GAME_SETTINGS="classahead=0 sdmodel=0": more lines for the game's settings.txt, to compare.
  more=(); for one in ${LAB_GAME_SETTINGS:-}; do more+=(--setting "$one"); done
  # (The emulator is given a quarter more than the run and four minutes: the run is counted on the
  # game's clock, which stands while the game is held, and the game's start is before it. Given two
  # minutes more only, a run of twenty lost its game a minute before its end.)
  # (--install: the game's files into the emulated card where they are not yet, an agent's first run.)
  # (The renderer: software on a Mac, where the lab's machines are Intel ones with AMD GPUs that can
  # use neither Vulkan nor OpenGL, and so that two machines' runs are drawn the same way; as the
  # emulator's settings have it elsewhere. LAB_AZAHAR_RENDERER=0|1|2 says otherwise.)
  renderer="${LAB_AZAHAR_RENDERER:-}"
  [ -n "$renderer" ] || { [ "$(uname -s)" = Darwin ] && renderer=0; }
  scripts/measure-smoothness.sh --cia "$cia" ${renderer:+--renderer "$renderer"} --install dist/game --save DuringCh5Mid --out "$out/azahar" --script tests/m4/scripts/bot.txt \
      --seconds "$((seconds + seconds / 4 + 240))" --setting maphelp=0 --setting play=stash --setting botport=4777 ${more[@]+"${more[@]}"} > "$out/azahar.txt" 2>&1 &
  emu_pid=$!
  # The emulator's script ends at once where the machine lacks something it needs (GNU sed on a Mac):
  # said now, not after half an hour of the controller asking a port nothing listens on.
  sleep 5
  if ! kill -0 "$emu_pid" 2>/dev/null; then
    echo "session.sh: the emulator's script ended at once: $(tail -1 "$out/azahar.txt" 2>/dev/null)" >&2
    exit 1
  fi
  # The controller, noted by its pid (exec: the subshell becomes node), and ended by the watcher
  # below where the emulator's script ends without a game — by pid, not by name.
  ( cd tools/lab && exec node src/run.ts "${lab_args[@]}" ) > "$out/lab.log" 2>&1 &
  ctl_pid=$!
  # (And where the emulator's script ends later without a game, the fetching of the emulator or the
  # copying of the game's files done: the controller is ended with it.)
  ( while kill -0 "$emu_pid" 2>/dev/null; do sleep 5; done
    grep -q "^the game was not started" "$out/azahar.txt" 2>/dev/null && kill -TERM "$ctl_pid" 2>/dev/null ) &
  wait "$ctl_pid" || status=$?
  if grep -q "^the game was not started" "$out/azahar.txt" 2>/dev/null; then
    echo "session.sh: $(grep "^the game was not started" "$out/azahar.txt" | tail -1)" >&2
    end_mine
    exit 1
  fi
  wait || true   # the emulator's script and the watcher, if they are still running
  end_noted "$emu_pid"   # (what this session started, if any of it is still there)
  cp "$out/azahar/game.log" "$out/game.log" 2>/dev/null || true
  # The emulator's own log, where the game left none: what Azahar said of a title it did not run
  # (its last megabyte; on an agent's machine it is all the lab sees of it).
  if [ ! -s "$out/game.log" ]; then
    emu_log="$(ls -t build/azahar/*/*/user/log/azahar_log.txt build/azahar/*/user/log/azahar_log.txt 2>/dev/null | head -1)"
    [ -z "$emu_log" ] || tail -c 1048576 "$emu_log" > "$out/azahar-emulator.log" 2>/dev/null || true
  fi
  ;;
console)
  # Two minutes of trying to connect, not the half hour a build may take here: the game runs or it does not.
  ( cd tools/lab && node src/run.ts "${lab_args[@]}" --host "$host" --port "$port" --tries 120 --enter on --gamelog "$out/game.log" ${LAB_LINK:+--link "$LAB_LINK"} ) > "$out/lab.log" 2>&1 || status=$?
  ;;
*) echo "session.sh: --target lane, azahar or console" >&2; exit 2 ;;
esac

cp "build/lab/run/$profile/events.jsonl" "$out/events.jsonl" 2>/dev/null || true
rm -rf "$out/shots"
cp -R "build/lab/run/$profile/shots" "$out/shots" 2>/dev/null || true   # the run's pictures, named in events.jsonl
cat > "$out/session.json" <<JSON
{"target": "$target", "experiment": "$experiment", "mode": "$mode", "seconds": $seconds, "runs": $runs,
 "started": "$started", "ended": "$(date -u +%Y-%m-%dT%H:%M:%SZ)", "status": $status, "cia": "$(basename "${cia:-}")", "host": "$host"}
JSON
echo "session.sh: $out (controller's exit $status)"
exit "$status"
}
main "$@"
