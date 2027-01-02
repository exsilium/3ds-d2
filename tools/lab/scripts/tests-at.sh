#!/bin/bash
# The test lanes of a named commit, run beside this checkout and not in it (#210):
#   tools/lab/scripts/tests-at.sh <commit> <out-dir> <lane> [<lane> ...]
# The lanes are the cloud's CI's, by name (src/lanes.ts has the list): each name is one command of
# this script's own, run in a clone of the commit (at-common.sh) with this checkout's game files
# and saves. A name that is not in the list is refused; nothing else of what is asked is run.
# The clone is one folder for every commit (build/lab/agent/checkouts/tests): the commit is checked
# out over the one before and what was built stays, so only what the commit changed is built again.
# The name "fresh" among the lanes makes the folder anew first, for a run that owes nothing to an
# earlier one (the cloud's CI is always that).
# In <out-dir>: tests.txt (what this script said), lane-<name>.txt (what each lane said) and
# results.jsonl (a line as a lane begins and one as it ends: pass or fail, its exit status, its
# seconds and its result line). Every lane asked for is run, whatever the ones before it did.
# Ends with 0 when all passed, 1 when one did not.
set -uo pipefail
cd "$(dirname "$0")/../../.."
ROOT="$PWD"
commit="${1:-}" out="${2:-}"
[[ "$commit" =~ ^[0-9a-f]{7,40}$ ]] && [ -n "$out" ] && [ $# -ge 3 ] || { echo "tests-at.sh <commit's hash> <out-dir> <lane> [<lane> ...]" >&2; exit 2; }
shift 2
KNOWN=" fresh paths patch-offsets ctr-judge-test host x86 cpu m3 release report governor gameexe frames pad pool link settings aim menu controls tls m4-touch m4-act4 m4-act4-queue net aot cia red "
for lane in "$@"; do
  case "$KNOWN" in *" $lane "*) ;; *) echo "tests-at.sh: no lane $lane (one of:$KNOWN)" >&2; exit 2 ;; esac
done
mkdir -p "$out"
out="$(cd "$out" && pwd)"
exec > "$out/tests.txt" 2>&1

. "$ROOT/tools/lab/scripts/at-common.sh"
case " $* " in *" fresh "*) echo "fresh: the clone made anew"; rm -rf "$ROOT/build/lab/agent/checkouts/tests" ;; esac
checkout_at "$commit" tests || { echo "tests-at.sh: the commit was not checked out"; exit 3; }
game="$ROOT/dist/game" saves="$ROOT/dist/save"

# A result's line, for JSON: the printable characters of it, without the two that would end the string.
clean() { LC_ALL=C tr -d '"\\' | LC_ALL=C tr -c '[:print:]' ' ' | cut -c1-200; }
note() {   # <lane> <state> <status> <seconds> <line>
  printf '{"lane":"%s","state":"%s","code":%s,"seconds":%s,"line":"%s"}\n' "$1" "$2" "$3" "$4" "$(printf '%s' "$5" | clean)" >> "$out/results.jsonl"
}
# The lane's last line that says how it went, from its own output or a file it leaves.
result_of() { grep -a "$1" "$2" 2>/dev/null | tail -1; }
needs() {   # the game's files, and the saves named
  [ -f "$game/Game.exe" ] || { echo "no game files in dist/game"; return 1; }
  local s
  for s in "$@"; do [ -f "$saves/$s/save/registry.txt" ] || { echo "no save folder dist/save/$s"; return 1; }; done
}
# Any save folder with a character in it: the red lane takes any of the lab's saves, not one name.
any_character() {
  local d
  for d in "$saves"/*/save/"Diablo II"/Save/*.d2s; do [ -f "$d" ] && return 0; done
  echo "no save folder with a .d2s in dist/save"; return 1
}
# The game lanes run the compiled code (CpuAot, AOT_CPU=aot), as a player runs it, not Box86: the
# whole game compiled once (D2_AOT_BUILD=1 the first m4 lane of a run, keep after: the C in
# build/aot/spike is shared), the binary shared in build/m4-aot-bin (M4_BIN_OUT), the console's
# layout (M4_LAYOUT=ctr: the compiled code has the console's sites in it), the production mode
# (D2_AOT=1). Each lane keeps its own OUT (its err.txt, its write folder) and its pass criterion.
m4_built=""
m4() {   # <out folder's name> <script> <guest ms> <save> [VAR=value ...]: the game on the lane, with a script
  local name="$1" script="$2" ms="$3" save="$4"; shift 4
  # The first m4 lane of a run pre-builds the whole game through the aot case with AOT_JOBS
  # (as CI's game job does), not single-threaded through the m4 case's make (proposal 28, #206).
  # The net lane builds the same binary; if it ran first, the pre-build is skipped.
  if [ -z "$m4_built" ]; then
    if [ ! -f "$wt/build/m4-aot-bin/m4_host_aot" ]; then
      ( cd "$wt" && AOT_CPU=aot D2_AOT_SET=whole D2_AOT_BUILD=1 AOT_VARIANTS=d AOT_OUT=build/m4-aot-bin AOT_RUNS=none \
          AOT_JOBS="${AOT_JOBS:-3}" scripts/docker.sh test aot "$game" ) || return 1
    fi
    m4_built=1
  fi
  rm -f "$wt/build/$name/err.txt"
  ( cd "$wt" && env "$@" AOT_CPU=aot D2_AOT_SET=whole D2_AOT_BUILD=keep AOT_VARIANTS=d M4_LAYOUT=ctr D2_AOT=1 \
      M4_BIN_OUT=build/m4-aot-bin M4_SAVE="$saves/$save/save" M4_VIRTUAL_CLOCK=1 WX86_FAKETSC=1 M4_OUT="build/$name" \
      M4_SCRIPT="$(cat "tests/m4/scripts/$script")" scripts/docker.sh test m4 "$game" "$ms" )
}

failed=0
for lane in $KNOWN; do
  case " $* " in *" $lane "*) ;; *) continue ;; esac
  log="$out/lane-$lane.txt"
  began=$(date +%s)
  note "$lane" running null null ""
  echo "lane $lane"
  line="" code=0 want=""
  case "$lane" in
  fresh)
    echo "the clone was made anew before the commit was checked out: nothing built before is used" > "$log"
    line="the clone made anew" ;;
  paths)
    ( cd "$wt" && sh tests/paths/run.sh ) > "$log" 2>&1; code=$?
    line="$(result_of 'RESULT' "$log")" ;;
  patch-offsets)
    # Needs the redivivus submodule in the clone; at-common.sh fetches what the commit's .gitmodules lists.
    ( cd "$wt" && git submodule update --init third_party/redivivus 2>&1 && sh tests/patch-offsets/run.sh ) > "$log" 2>&1; code=$?
    line="$(result_of 'RESULT' "$log")" ;;
  ctr-judge-test)
    ( cd "$wt" && bash tools/redivivus/ctr-judge-test.sh ) > "$log" 2>&1; code=$?
    line="$(result_of 'ctr-judge-test:' "$log")" ;;
  host|x86|cpu|m3|report|governor|gameexe|frames|pad|pool|link|settings|aim|menu|controls|tls)
    ( cd "$wt" && scripts/docker.sh test "$lane" ) > "$log" 2>&1; code=$?
    line="$(result_of 'RESULT' "$log")"
    # (The cpu lane's last line sets the backend against the x86 golden file, where upstream
    # Box86's known gaps always differ: tests/cpu/baseline. The lane's status is its verdict.)
    [ "$lane" != cpu ] || line="status $code; against the golden file, upstream's known gaps included: $(printf '%s' "$line" | sed 's/^RESULT cpu.compare [A-Z]* //')"
    [ "$lane" != governor ] || line="$(result_of '^governor:' "$log")"
    [ "$lane" != aim ] || line="$(result_of '^aim:' "$log")"
    [ "$lane" != menu ] || line="$(result_of '^menu:' "$log")" ;;
  release)
    ( cd "$wt" && scripts/docker.sh build release ) > "$log" 2>&1; code=$?
    line="$(result_of '^built\|RESULT' "$log")" ;;
  m4-touch)
    if needs BeforeCh1End > "$log" 2>&1; then m4 m4-touch bottom-touch.txt 90000 BeforeCh1End >> "$log" 2>&1; code=$?; else code=2; fi
    line="$(result_of 'RESULT script' "$wt/build/m4-touch/err.txt")"; want="RESULT script PASS" ;;
  m4-act4)
    if needs DuringCh4Mid > "$log" 2>&1; then m4 m4-act4 act4-river.txt 110000 DuringCh4Mid D2_NATIVE_CHECK=1 >> "$log" 2>&1; code=$?; else code=2; fi
    line="$(result_of 'RESULT script' "$wt/build/m4-act4/err.txt")"; want="RESULT script PASS" ;;
  m4-act4-queue)
    if needs DuringCh4Mid > "$log" 2>&1; then m4 m4-act4-queue act4-river.txt 110000 DuringCh4Mid D2_FLOOR_QUEUE=3 >> "$log" 2>&1; code=$?; else code=2; fi
    line="$(result_of 'RESULT script' "$wt/build/m4-act4-queue/err.txt")"; want="RESULT script PASS" ;;
  net)
    if needs BeforeCh1End > "$log" 2>&1; then
      # The compiled code (CpuAot): the two run the program the m4 lanes built (NET_BIN); with no m4
      # lane in this run, build it first (the whole game compiled, nothing run: AOT_RUNS matches no name).
      if [ ! -f "$wt/build/m4-aot-bin/m4_host_aot" ]; then
        ( cd "$wt" && AOT_CPU=aot D2_AOT_SET=whole D2_AOT_BUILD=1 AOT_VARIANTS=d AOT_OUT=build/m4-aot-bin AOT_RUNS=none \
            scripts/docker.sh test aot "$game" ) >> "$log" 2>&1; code=$?
      else code=0; fi
      if [ "$code" = 0 ]; then
        ( cd "$wt" && AOT_CPU=aot D2_AOT_SET=whole NET_BIN=build/m4-aot-bin \
            scripts/docker.sh test net "$game" "$saves/BeforeCh1End/save" ) >> "$log" 2>&1; code=$?
      fi
    else code=2; fi
    line="$(result_of 'RESULT net' "$log")"; want="RESULT net PASS" ;;
  aot)
    if needs BeforeCh1End > "$log" 2>&1; then ( cd "$wt" && D2_AOT_BUILD=1 scripts/docker.sh test aot "$game" "$saves/BeforeCh1End/save" ) >> "$log" 2>&1; code=$?; else code=2; fi
    line="$(grep -a 'RESULT aot' "$log" | grep -av ' PASS' | tail -1)"
    [ -n "$line" ] && code=$(( code ? code : 1 ))   # (a check that did not pass, whatever the lane's status)
    [ -n "$line" ] || line="$(grep -ac 'RESULT aot.* PASS' "$log") checks passed"
    grep -aq 'RESULT aot.* PASS' "$log" || code=$(( code ? code : 1 )) ;;
  cia)
    if needs > "$log" 2>&1; then ( cd "$wt" && D2_CIA_CPU=aot D2_AOT_BUILD=1 AOT_JOBS="${AOT_JOBS:-3}" scripts/docker.sh package-cia "$game" ) >> "$log" 2>&1; code=$?; else code=2; fi
    line="$(result_of '^sha256:\|^size:' "$log")"
    # The commit's package, for package-at.sh: it need not be built a second time for a session.
    if [ "$code" = 0 ]; then
      built="$(ls -t "$wt"/dist/cia/*aot*.cia 2>/dev/null | head -1 || true)"
      rm -f "$wt"/dist/cia/.commit-*
      [ -z "$built" ] || basename "$built" > "$wt/dist/cia/.commit-$full"
    fi ;;
  red)
    if needs > "$log" 2>&1 && any_character >> "$log" 2>&1; then ( cd "$wt" && tools/redivivus/ctr-lane.sh "$ROOT" "$game" "$saves" ) >> "$log" 2>&1; code=$?; else code=2; fi
    line="$(result_of '^RESULT red' "$log")"; want="RESULT red PASS" ;;
  esac
  [ -n "$line" ] || line="$(tail -1 "$log" 2>/dev/null)"
  state=pass
  [ "$code" = 0 ] || state=fail
  if [ -n "$want" ]; then case "$line" in *"$want"*) ;; *) state=fail ;; esac; fi
  [ "$state" = pass ] || failed=1
  note "$lane" "$state" "$code" "$(( $(date +%s) - began ))" "$line"
  echo "lane $lane: $state (status $code)"
done
exit $failed
