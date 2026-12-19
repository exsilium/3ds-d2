#!/usr/bin/env bash
# One session of the bot (issue #189, docs/bot-lab.md): the game started, kolbot run against it by
# the lab, and what both wrote gathered in one folder for the dashboard.
#
#   tools/lab/scripts/session.sh --target lane|azahar|console --out <dir> [--experiment hammerdin-baal]
#       [--seconds 600] [--runs 1] [--mode held|free] [--entry default.dbj] [--cia <file>]
#       [--host <address> [--port 4777]]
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
set -euo pipefail
# (All of it in one function, read whole before any of it runs: bash reads a script as it goes, and
# one changed on disk during a session lost that session its end.)
main() {
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT"

target="" out="" experiment="hammerdin-baal" seconds=600 runs=1 mode="" entry="" cia="" host="" port=4777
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
mkdir -p "$out"
out="$(cd "$out" && pwd)"
profile="session-$(basename "$out")"
lab_args=(--experiment "$experiment" --profile "$profile" --mode "$mode" --ms "$((seconds * 1000))" --runs "$runs")
[ -z "$entry" ] || lab_args+=(--entry "$entry")
started="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
status=0

kill_lane() { docker ps -q --filter ancestor=3ds-d2/hosttest:local | xargs -r docker kill >/dev/null 2>&1 || true; }
kill_azahar() { ps axo pid,comm | grep 'MacOS/[a]zahar\|[a]zahar.AppImage' | awk '{print $1}' | xargs -r kill -9 2>/dev/null || true; }

# Cancelled (the dashboard's Cancel, Ctrl-C): the game is ended with the session.
# (A console's game is not ours to end: its controller goes, and the game plays on.)
trap '[ "$target" != lane ] || kill_lane; [ "$target" != azahar ] || kill_azahar; exit 130' INT TERM

case "$target" in
lane)
  kill_lane
  ( AOT_CPU=aot D2_AOT_SET=whole AOT_MODE=1 D2_AOT_BUILD=keep AOT_RUNS=bot AOT_PARALLEL=0 AOT_OUT=build/m4-bot BOT_MS=$(((seconds + 600) * 1000)) LANE_PROGRESS=0 \
      AOT_ENV="${LANE_ENV:-M4_LAYOUT=ctr-n3 M4_BEYOND_MB=48 M4_SPRITE_MB=38 D2_PLAY=stash M4_FAST=1}" \
      scripts/docker.sh test aot dist/game dist/save/BeforeCh1End/save > "$out/lane.txt" 2>&1 || true ) &
  lane_pid=$!
  # The lane's own start: at once when the game is built, an hour and more when its code has to be
  # compiled again first. Waited for as long as the lane's command lives.
  id=""
  while kill -0 "$lane_pid" 2>/dev/null; do
    id="$(docker ps --no-trunc --format '{{.ID}} {{.Command}}' | grep "run-built" | cut -d' ' -f1 | head -1 || true)"
    [ -n "$id" ] && break
    sleep 2
  done
  [ -n "$id" ] || { echo "session.sh: the lane did not start (see $out/lane.txt)" >&2; exit 1; }
  if [ -x build/lab/node/bin/node ]; then
    docker exec -u "$(id -u):$(id -g)" -e HOME=/tmp -w /work/tools/lab "$id" /work/build/lab/node/bin/node src/run.ts "${lab_args[@]}" > "$out/lab.log" 2>&1 || status=$?
  else
    ( cd tools/lab && node src/run.ts "${lab_args[@]}" ) > "$out/lab.log" 2>&1 || status=$?
  fi
  cp build/m4-bot/bot/err.txt "$out/game.log" 2>/dev/null || true
  kill_lane
  wait || true
  ;;
azahar)
  [ -n "$cia" ] || cia="$(ls -t dist/cia/*aot*.cia | head -1)"
  kill_azahar
  # (The emulator is given a quarter more than the run and four minutes: the run is counted on the
  # game's clock, which stands while the game is held, and the game's start is before it. Given two
  # minutes more only, a run of twenty lost its game a minute before its end.)
  scripts/measure-smoothness.sh --cia "$cia" --save DuringCh5Mid --out "$out/azahar" --script tests/m4/scripts/bot.txt \
      --seconds "$((seconds + seconds / 4 + 240))" --setting maphelp=0 --setting play=stash --setting botport=4777 > "$out/azahar.txt" 2>&1 &
  ( cd tools/lab && node src/run.ts "${lab_args[@]}" ) > "$out/lab.log" 2>&1 || status=$?
  wait || true
  kill_azahar
  cp "$out/azahar/game.log" "$out/game.log" 2>/dev/null || true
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
