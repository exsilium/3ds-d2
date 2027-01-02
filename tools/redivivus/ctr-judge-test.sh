#!/usr/bin/env bash
# tools/redivivus/ctr-judge-test.sh — the log checks of ctr-judge.sh against made-up runs
# (issue #206, task 87, proposal 132): each case builds a script file and an output folder
# (game.log, stderr.txt, frames, run-status.txt) under build/, judges it, and checks the
# verdict line and the return code. No emulator, no game files, nothing of the port run.
#
#   tools/redivivus/ctr-judge-test.sh        # prints ok/not ok a case, exits non-zero on a failure
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$ROOT/tools/redivivus/ctr-judge.sh"
mkdir -p "$ROOT/build"   # build/ is gitignored: a fresh checkout (CI, a lab clone) does not have it
tmp="$(mktemp -d "$ROOT/build/ctr-judge-test.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
pass=0 fail=0

check() { # <name> <expected-code> <actual-code> <verdict-line> <substring the line must carry>
    local name="$1" want="$2" got="$3" line="$4" need="$5"
    if [ "$got" = "$want" ] && printf '%s' "$line" | grep -qF "$need"; then
        pass=$((pass + 1)); echo "ok $pass - $name"
    else
        fail=$((fail + 1)); echo "not ok - $name (want code $want and '$need'; got code $got: $line)"
    fi
}

# A case's folder: script file + out dir with the given logs.
case_dir() { # <name> <script-content> <game.log-content> <stderr-content> <status-content> [frames...]
    local d="$tmp/$1"; shift
    mkdir -p "$d/out"
    printf '%s\n' "$1" > "$d/script.txt"; shift
    printf '%s\n' "$1" > "$d/out/game.log"; shift
    printf '%s\n' "$1" > "$d/out/stderr.txt"; shift
    printf '%s\n' "$1" > "$d/out/run-status.txt"; shift
    local f
    for f in "$@"; do : > "$d/out/$f"; done
    echo "$d"
}

run_case() { # <dir> -> prints the verdict line, returns judge_run's code
    local d="$1" line code
    if line="$(judge_run case "$d/script.txt" "$d/out")"; then code=0; else code=$?; fi
    printf '%s' "$line"
    return $code
}

SCRIPT=$'3000 click 400 300 right\n50000 shot a.bmp\n60000 shot b.bmp\n185000 quit'
LOG_CLOSED=$'session: start\nautoplay: script done: 9 checks, 0 failed: PASS\nsession: closed'
ERR_QUIT=$'Win32Posix: script 3000 ms: click\nWin32Posix: script 185000 ms: quit'
STATUS_OK=$'cap=430\ncapped=0\ngone=0\nwall=197'

with_autoplay() { printf '# autoplay\n37000 wait ingame\n' > "$1/script.autoplay.txt"; }

# 1. A clean pass: session closed, quit seen, autoplay PASS, both frames kept.
d=$(case_dir pass "$SCRIPT" "$LOG_CLOSED" "$ERR_QUIT" "$STATUS_OK" a.bmp b.bmp)
with_autoplay "$d"
line=$(run_case "$d"); code=$?
check "pass with autoplay and frames" 0 "$code" "$line" "autoplay: script done: 9 checks, 0 failed: PASS"

# 2. Cut by the cap before the script's quit (no quit line in stderr).
d=$(case_dir cut-before "$SCRIPT" $'session: start' $'Win32Posix: script 3000 ms: click' $'cap=180\ncapped=1\ngone=0\nwall=180')
line=$(run_case "$d"); code=$?
check "cut before the quit" 2 "$code" "$line" "cut by the cap at 180 s before its quit at 185 s"

# 3. Cut by the cap after the quit, before the session closed.
d=$(case_dir cut-after "$SCRIPT" $'session: start' "$ERR_QUIT" $'cap=200\ncapped=1\ngone=0\nwall=200')
line=$(run_case "$d"); code=$?
check "cut after the quit, close pending" 2 "$code" "$line" "cut by the cap at 200 s after its quit at 185 s, before the session closed"

# 4. A failed autoplay check that is not a walk miss: a plain fail.
LOG_FAIL=$'session: start\nautoplay: FAILED: expect bottom:info (the bottom screen shows map)\nautoplay: script done: 3 checks, 1 failed: FAIL\nsession: closed'
d=$(case_dir autoplay-fail "$SCRIPT" "$LOG_FAIL" "$ERR_QUIT" "$STATUS_OK" a.bmp b.bmp)
with_autoplay "$d"
line=$(run_case "$d"); code=$?
check "failed autoplay check" 1 "$code" "$line" "autoplay checks failed"

# 5. A layout-marked script whose walk missed: its own verdict, not a failure.
MARKED=$'# fixture-mark: layout\n'"$SCRIPT"
LOG_WALK=$'session: start\nautoplay: FAILED: expect level2\nautoplay: script done: 3 checks, 1 failed: FAIL\nsession: closed'
d=$(case_dir layout "$MARKED" "$LOG_WALK" "$ERR_QUIT" "$STATUS_OK" a.bmp b.bmp)
with_autoplay "$d"
line=$(run_case "$d"); code=$?
check "layout-marked walk miss" 2 "$code" "$line" "walk did not arrive on this layout"

# 6. The same mark, but a failure that is not the walk: still a plain fail.
LOG_WAIT=$'session: start\nautoplay: FAILED: wait ingame: not within 10 s\nautoplay: FAILED: expect level2\nautoplay: script done: 3 checks, 2 failed: FAIL\nsession: closed'
d=$(case_dir layout-nonwalk "$MARKED" "$LOG_WAIT" "$ERR_QUIT" "$STATUS_OK" a.bmp b.bmp)
with_autoplay "$d"
line=$(run_case "$d"); code=$?
check "marked script, non-walk failure" 1 "$code" "$line" "autoplay checks failed"

# 7. A walk miss on a script WITHOUT the mark: a plain fail.
d=$(case_dir unmarked-walk "$SCRIPT" "$LOG_WALK" "$ERR_QUIT" "$STATUS_OK" a.bmp b.bmp)
with_autoplay "$d"
line=$(run_case "$d"); code=$?
check "unmarked walk miss" 1 "$code" "$line" "autoplay checks failed"

# 8. A named frame not kept.
d=$(case_dir missing-shot "$SCRIPT" "$LOG_CLOSED" "$ERR_QUIT" "$STATUS_OK" a.bmp)
with_autoplay "$d"
line=$(run_case "$d"); code=$?
check "frame not kept" 1 "$code" "$line" "b.bmp"

# 9. A red: fault in game.log.
d=$(case_dir fault "$SCRIPT" $'session: start\nred: fault: pc 00401000 lr 00402000 sp 00103000 far 50000000\nsession: closed' "$ERR_QUIT" "$STATUS_OK" a.bmp b.bmp)
line=$(run_case "$d"); code=$?
check "red: fault" 1 "$code" "$line" "red: fault in game.log"

# 10. An unmapped access in stderr.txt (and the host-side line excepted in case 1's stderr).
d=$(case_dir unmapped "$SCRIPT" "$LOG_CLOSED" $'Win32Posix: script 185000 ms: quit\nData abort: unmapped access at 0x50000000' "$STATUS_OK" a.bmp b.bmp)
line=$(run_case "$d"); code=$?
check "unmapped access in stderr" 1 "$code" "$line" "unmapped access in stderr.txt"
d=$(case_dir unmapped-except "$SCRIPT" "$LOG_CLOSED" $'Win32Posix: script 185000 ms: quit\nUnmapping unmapped buffer 0x1234' "$STATUS_OK" a.bmp b.bmp)
line=$(run_case "$d"); code=$?
check "host-side unmapping line excepted" 0 "$code" "$line" "verdict case: PASS"

# 11. The emulator gone before the session closed.
d=$(case_dir gone "$SCRIPT" $'session: start' "" $'cap=430\ncapped=0\ngone=1\nwall=61')
line=$(run_case "$d"); code=$?
check "emulator gone early" 1 "$code" "$line" "the emulator exited"

# 12. A script with no quit of its own, cut by the cap: said as waiting for appended commands.
NOQUIT=$'3000 click 400 300 right\n42000 click 400 285'
d=$(case_dir no-quit "$NOQUIT" $'session: start' "" $'cap=144\ncapped=1\ngone=0\nwall=144')
line=$(run_case "$d"); code=$?
check "no-quit script cut" 2 "$code" "$line" "waits for commands appended while it runs"

# 13. No game.log at all.
d="$tmp/no-log"; mkdir -p "$d/out"; printf '%s\n' "$SCRIPT" > "$d/script.txt"
line=$(run_case "$d"); code=$?
check "no game.log" 1 "$code" "$line" "no game.log"

# 14. The autoplay file exists but never finished, though the session closed.
d=$(case_dir autoplay-unfinished "$SCRIPT" $'session: start\nsession: closed' "$ERR_QUIT" "$STATUS_OK" a.bmp b.bmp)
printf '# autoplay\n37000 wait ingame\n' > "$d/script.autoplay.txt"
line=$(run_case "$d"); code=$?
check "autoplay did not finish" 1 "$code" "$line" "the autoplay did not finish"

# 15. The session closed but the script's quit was not seen.
d=$(case_dir no-quit-seen "$SCRIPT" "$LOG_CLOSED" $'Win32Posix: script 3000 ms: click' "$STATUS_OK" a.bmp b.bmp)
with_autoplay "$d"
line=$(run_case "$d"); code=$?
check "quit not seen" 1 "$code" "$line" "was not seen in stderr.txt"

# A clean game alone cannot pass a leg with a host controller.
d=$(case_dir controller "$SCRIPT" "$LOG_CLOSED" "$ERR_QUIT" "$STATUS_OK" a.bmp b.bmp)
touch "$d/script.controller.sh"
line=$(run_case "$d"); code=$?
check "controller missing" 1 "$code" "$line" "controller exit status missing"
controller_case() {
    printf '%s\ncontroller=%s\n' "$STATUS_OK" "$1" > "$d/out/run-status.txt"
    line=$(run_case "$d"); code=$?
    check "controller $1" "$2" "$code" "$line" "$3"
}
controller_case 0 0 "controller exited 0"
controller_case 7 1 "controller exited 7"
controller_case cap 1 "controller did not finish by the cap"
controller_case gone 1 "emulator exited before the controller finished"

check_eq() { # <name> <want> <got>
    local name="$1" want="$2" got="$3"
    if [ "$got" = "$want" ]; then
        pass=$((pass + 1)); echo "ok $pass - $name"
    else
        fail=$((fail + 1)); echo "not ok - $name (want '$want', got '$got')"
    fi
}

# 17. No run-status.txt at all: the session did not close, and the verdict says so without
# claiming the cap cut the run.
d="$tmp/no-status"; mkdir -p "$d/out"
printf '%s\n' "$SCRIPT" > "$d/script.txt"
printf 'session: start\n' > "$d/out/game.log"
printf 'Win32Posix: script 3000 ms: click\n' > "$d/out/stderr.txt"
line=$(run_case "$d"); code=$?
check "no run-status, session not closed" 2 "$code" "$line" "the session did not close"

# 18. The cap rule and the script readers, against the project's own scripts.
check_eq "cap of a 215 s script" 490 "$(judge_cap 215000)"
check_eq "cap of an 88 s script" 236 "$(judge_cap 88000)"
check_eq "last step of memory-ctr" "215000 quit" "$(judge_last_step "$ROOT/tools/redivivus/scripts/memory-ctr.txt")"
check_eq "quit ms of panels-ctr" 185000 "$(judge_quit_ms "$ROOT/tools/redivivus/scripts/panels-ctr.txt")"
check_eq "frames of panels-ctr" 32 "$(judge_frames "$ROOT/tools/redivivus/scripts/panels-ctr.txt" | wc -l | tr -d ' ')"
check_eq "memory-ctr carries the layout mark" 0 "$(judge_layout_marked "$ROOT/tools/redivivus/scripts/memory-ctr.txt"; echo $?)"
check_eq "stereo-field-ctr carries the layout mark" 0 "$(judge_layout_marked "$ROOT/tools/redivivus/scripts/stereo-field-ctr.txt"; echo $?)"
check_eq "world carries no layout mark" 1 "$(judge_layout_marked "$ROOT/tools/redivivus/scripts/world.txt"; echo $?)"
check_eq "cost-moor2 has no quit step" "" "$(judge_quit_ms "$ROOT/tools/redivivus/scripts/cost-moor2.txt")"

# 19. The sound mark: a run that asked for sound, with the mixer running (callbacks and
# non-zero samples in the sondiag-raw line): PASS, and the line carries the counters.
SOUND_MARKED=$'# fixture-mark: sound\n'"$SCRIPT"
LOG_SOUND_OK=$'session: start\nautoplay: script done: 9 checks, 0 failed: PASS\n[rt] sondiag-raw: callbacks=3623 mixes=3623 nonzero-samples=2936539\nsession: closed'
d=$(case_dir sound-ok "$SOUND_MARKED" "$LOG_SOUND_OK" "$ERR_QUIT" "$STATUS_OK" a.bmp b.bmp)
with_autoplay "$d"
line=$(run_case "$d"); code=$?
check "sound mark, mixer running" 0 "$code" "$line" "sound: [rt] sondiag-raw: callbacks=3623"

# 20. The sound mark, but the card has no DSP firmware: zero callbacks. FAIL, and the
# verdict says the emulated console has no sound.
LOG_SOUND_ZERO=$'session: start\nautoplay: script done: 9 checks, 0 failed: PASS\n[rt] sondiag-raw: callbacks=0 mixes=0 nonzero-samples=0\nsession: closed'
d=$(case_dir sound-zero "$SOUND_MARKED" "$LOG_SOUND_ZERO" "$ERR_QUIT" "$STATUS_OK" a.bmp b.bmp)
with_autoplay "$d"
line=$(run_case "$d"); code=$?
check "sound mark, no callbacks" 1 "$code" "$line" "no callbacks: the emulated console has no sound"

# 21. The sound mark, callbacks but all silent: zero non-zero samples. FAIL.
LOG_SOUND_SILENT=$'session: start\nautoplay: script done: 9 checks, 0 failed: PASS\n[rt] sondiag-raw: callbacks=100 mixes=100 nonzero-samples=0\nsession: closed'
d=$(case_dir sound-silent "$SOUND_MARKED" "$LOG_SOUND_SILENT" "$ERR_QUIT" "$STATUS_OK" a.bmp b.bmp)
with_autoplay "$d"
line=$(run_case "$d"); code=$?
check "sound mark, silent output" 1 "$code" "$line" "callbacks but no non-zero samples"

# 22. The sound mark, but no sondiag-raw line at all (the mixer never ran). FAIL.
d=$(case_dir sound-noline "$SOUND_MARKED" "$LOG_CLOSED" "$ERR_QUIT" "$STATUS_OK" a.bmp b.bmp)
with_autoplay "$d"
line=$(run_case "$d"); code=$?
check "sound mark, no sondiag-raw line" 1 "$code" "$line" "no sondiag-raw line"

# 23. No sound mark, no sondiag-raw line: the check does not apply, PASS as before.
d=$(case_dir no-sound-mark "$SCRIPT" "$LOG_CLOSED" "$ERR_QUIT" "$STATUS_OK" a.bmp b.bmp)
with_autoplay "$d"
line=$(run_case "$d"); code=$?
check "no sound mark, no sondiag-raw line" 0 "$code" "$line" "verdict case: PASS"

# 23b. The counters are session totals: the first sondiag-raw line can read zero (the heartbeat
# logged before the mixer produced sound) while the last carries the run's final counts. The
# check reads the last line.
LOG_SOUND_MULTI=$'session: start\nautoplay: script done: 9 checks, 0 failed: PASS\n[rt] sondiag-raw: callbacks=327 mixes=327 nonzero-samples=0\n[rt] sondiag-raw: callbacks=3669 mixes=3669 nonzero-samples=3127996\nsession: closed'
d=$(case_dir sound-multi "$SOUND_MARKED" "$LOG_SOUND_MULTI" "$ERR_QUIT" "$STATUS_OK" a.bmp b.bmp)
with_autoplay "$d"
line=$(run_case "$d"); code=$?
check "sound mark, last line carries the counts" 0 "$code" "$line" "callbacks=3669"

# 24. The sound-mark reader against the project's own scripts.
check_eq "sondiag-world-ctr carries the sound mark" 0 "$(judge_sound_marked "$ROOT/tools/redivivus/scripts/sondiag-world-ctr.txt" 2>/dev/null; echo $?)"
check_eq "world carries no sound mark" 1 "$(judge_sound_marked "$ROOT/tools/redivivus/scripts/world.txt"; echo $?)"

# 25. The machine-busy note (proposal 166): a FAIL or CUT carries "(machine busy: load <n>, <k>
# other emulators)" where the machine was busy around the run — the load at or above the machine's
# cores, or two or more other emulators, each the higher of the start and end samples — and says
# nothing more on a PASS. No verdict changes.
cores="$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 1)"
check_absent() { # <name> <expected-code> <actual-code> <verdict-line> <substring the line must NOT carry>
    local name="$1" want="$2" got="$3" line="$4" not="$5"
    if [ "$got" = "$want" ] && ! printf '%s' "$line" | grep -qF "$not"; then
        pass=$((pass + 1)); echo "ok $pass - $name"
    else
        fail=$((fail + 1)); echo "not ok - $name (want code $want and no '$not'; got code $got: $line)"
    fi
}
LOG_FAULT=$'session: start\nred: fault: pc 00401000 lr 00402000 sp 00103000 far 50000000\nsession: closed'

# 25a. A FAIL with the load at the machine's cores (the threshold is at or above): the note, with
# the higher of the two load samples.
STATUS_BUSY_LOAD="cap=430
capped=0
gone=0
wall=197
load_start=${cores}.0
others_start=0
load_end=0.5
others_end=0"
d=$(case_dir busy-load "$SCRIPT" "$LOG_FAULT" "$ERR_QUIT" "$STATUS_BUSY_LOAD" a.bmp b.bmp)
line=$(run_case "$d"); code=$?
check "fail, load at the cores" 1 "$code" "$line" "(machine busy: load ${cores}.0, 0 other emulators)"

# 25b. A FAIL with two other emulators at the run's end only: the higher sample of each figure is
# the one named.
STATUS_BUSY_OTHERS="cap=430
capped=0
gone=0
wall=197
load_start=0.1
others_start=0
load_end=0.2
others_end=2"
d=$(case_dir busy-others "$SCRIPT" "$LOG_FAULT" "$ERR_QUIT" "$STATUS_BUSY_OTHERS" a.bmp b.bmp)
line=$(run_case "$d"); code=$?
check "fail, two other emulators at the end" 1 "$code" "$line" "(machine busy: load 0.2, 2 other emulators)"

# 25c. A CUT with other emulators at the run's start: the note, and the verdict stays a CUT.
STATUS_BUSY_CUT="cap=180
capped=1
gone=0
wall=180
load_start=0.1
others_start=3
load_end=0.1
others_end=0"
d=$(case_dir busy-cut "$SCRIPT" $'session: start' $'Win32Posix: script 3000 ms: click' "$STATUS_BUSY_CUT")
line=$(run_case "$d"); code=$?
check "cut, three other emulators at the start" 2 "$code" "$line" "(machine busy: load 0.1, 3 other emulators)"

# 25d. A PASS on a busy machine says nothing more.
d=$(case_dir busy-pass "$SCRIPT" "$LOG_CLOSED" "$ERR_QUIT" "$STATUS_BUSY_LOAD" a.bmp b.bmp)
with_autoplay "$d"
line=$(run_case "$d"); code=$?
check_absent "pass on a busy machine says nothing more" 0 "$code" "$line" "machine busy"

# 25e. One other emulator and a low load are not busy: no note.
STATUS_ONE_OTHER="cap=430
capped=0
gone=0
wall=197
load_start=0.5
others_start=0
load_end=0.5
others_end=1"
d=$(case_dir one-other "$SCRIPT" "$LOG_FAULT" "$ERR_QUIT" "$STATUS_ONE_OTHER" a.bmp b.bmp)
line=$(run_case "$d"); code=$?
check_absent "fail, one other emulator is not busy" 1 "$code" "$line" "machine busy"

# 25f. A run-status without the load and others lines (an older run's): no note.
d=$(case_dir old-status "$SCRIPT" "$LOG_FAULT" "$ERR_QUIT" "$STATUS_OK" a.bmp b.bmp)
line=$(run_case "$d"); code=$?
check_absent "fail, a status without the figures says nothing" 1 "$code" "$line" "machine busy"

echo "ctr-judge-test: $pass passed, $fail failed"
[ "$fail" = 0 ]
