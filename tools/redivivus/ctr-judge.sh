# tools/redivivus/ctr-judge.sh — sourced, not run (issue #206, task 87, proposals 132 and 135):
# the judging of one scripted run, shared by ctr-run.sh's --fixture mode (which prints a verdict
# line a script and gives the suite an exit status) and by ctr-lane.sh (whose own checks stay
# beside it). No game files are read here: only the run's own output folder and the script file.
#
# A run's output folder holds what ctr-run.sh copied back: game.log, stderr.txt, the .bmp frames
# the script named, and run-status.txt (cap, capped, gone, wall, and — proposal 166 — the
# machine's load average and how many other Azahar processes were running, at the run's start and
# at its end: load_start, others_start, load_end, others_end — written by ctr-run.sh after the
# run; where it is absent the run is judged as not capped and not gone).
#
# judge_run <name> <script-file> <out-dir> prints one verdict line and returns:
#   0  PASS        — session closed, the script's own quit seen, the autoplay's result line where
#                    the script has one and no check failed, every named frame kept, no
#                    "red: fault" in game.log, no unmapped access in stderr.txt
#   1  FAIL        — a plain failure (a fault, an unmapped access, the emulator gone before the
#                    session closed, a check failed, a frame not kept, ...)
#   2  inconclusive — CUT (the cap expired first: "cut by the cap at <s> s before its quit at
#                    <s> s", its own verdict, not a pass and not a plain fail) or LAYOUT (a
#                    layout-marked script whose walk missed: "walk did not arrive on this
#                    layout", not a failure of what the script is about)
#
# The script file carries what the runner needs to know, as lines the game itself skips:
#   # fixture-mark: layout   — the script's result depends on which of the camp's three layouts
#                              the new character drew (memory-ctr, stereo-field-ctr, the pacing
#                              scripts that share memory-ctr's walk; tasks 68 and 79). A failed
#                              "expect levelN" check on such a script is a walk miss, said as
#                              "walk did not arrive on this layout".
#   # fixture-mark: sound    — the script asks for sound: the run's sondiag-raw line must show
#                              callbacks going on through the run and samples that are not zero
#                              (task 96, proposal 148), and — where the run played a cinematic —
#                              the video sink's close lines must show its own channel carried
#                              sound (task 113, row F2). A run on a card without the DSP
#                              firmware reads zero counters; the check fails says so.
# A script whose last step is not a quit waits for commands appended while it runs
# (cost-moor2.txt): it has no quit of its own, and the runner says so instead of failing it.

# The script's last step, as "<ms> <verb>" (empty where the script has no step).
judge_last_step() {
    sed -En 's/^[[:space:]]*([0-9]+)[[:space:]]+([a-z]+).*/\1 \2/p' "$1" | tail -1
}

# The script's last quit step's time in ms (empty where it has none).
judge_quit_ms() {
    sed -En 's/^[[:space:]]*([0-9]+)[[:space:]]+quit([[:space:]]|$).*/\1/p' "$1" | tail -1
}

# The cap the fixture mode gives a script whose last step is at <ms>: that time twice over,
# plus a minute. The why: the script's clock is the emulated one (SDL_GetTicks), which runs
# slower than the wall's under load — about 1.2-1.3 to one seen (net-stash-ctr.txt's header),
# and task 81 saw a 148 s script still unclosed at 180 s wall and needed 300 s wall for a
# 185 s one — and the session close after the quit takes its own time. FIXTURE_SECONDS
# overrides all of it.
judge_cap() {
    echo $(( ($1 + 999) / 1000 * 2 + 60 ))
}

# The frames the script asks for by name (lines "<ms> shot <name>.bmp").
judge_frames() {
    sed -En 's/^[0-9]+ shot ([^ ]+\.bmp).*/\1/p' "$1"
}

# 0 where the script carries the layout mark.
judge_layout_marked() {
    grep -qE '^#[[:space:]]*fixture-mark:[[:space:]]*layout[[:space:]]*$' "$1" 2>/dev/null
}

# 0 where the script carries the sound mark.
judge_sound_marked() {
    grep -qE '^#[[:space:]]*fixture-mark:[[:space:]]*sound[[:space:]]*$' "$1" 2>/dev/null
}

# Keep the game verdict visible even when the host check also failed.

# The machine-busy note (proposal 166), printed for a FAIL or CUT verdict where the machine was
# busy around the run: " (machine busy: load <n>, <k> other emulators)", and nothing where it was
# not. Busy means either figure high, each taken as the higher of the run's start and end samples
# in run-status.txt (written by ctr-run.sh; a status without them says nothing):
#   load   — the 1-minute load average at or above the machine's cores: every core has a thread
#            waiting on average, and the emulated clock runs on wall time while the work per
#            frame is CPU-bound, so a fully subscribed machine stretches a run until the cap cuts
#            it or a timing check fails (judge_cap's why says the same of the cap).
#   others — two or more other Azahar processes: a machine may run two of the lab's agents by
#            design, one emulator each, so one other is normal and two or more is contention.
# A PASS says nothing more, and no verdict changes: the note is context, not judging.
judge_busy_note() {
    local out="$1" ls="" le="" os="" oe="" cores=""
    [ -f "$out/run-status.txt" ] || return 0
    ls="$(sed -n 's/^load_start=//p' "$out/run-status.txt")"
    le="$(sed -n 's/^load_end=//p' "$out/run-status.txt")"
    os="$(sed -n 's/^others_start=//p' "$out/run-status.txt")"
    oe="$(sed -n 's/^others_end=//p' "$out/run-status.txt")"
    cores="$(getconf _NPROCESSORS_ONLN 2>/dev/null || true)"
    awk -v ls="$ls" -v le="$le" -v os="$os" -v oe="$oe" -v cores="$cores" 'BEGIN {
        load = (ls + 0 >= le + 0) ? ls : le
        others = (os + 0 >= oe + 0) ? os : oe
        busy = 0
        if (load != "" && cores + 0 > 0 && load + 0 >= cores + 0) busy = 1
        if (others + 0 >= 2) busy = 1
        if (busy) printf " (machine busy: load %s, %d other emulators)", load, others
    }'
}

judge_run() {
    local script="$2" out="$3" line code=0 status="" reason
    if [ ! -f "${script%.txt}.controller.sh" ]; then
        judge_game "$@"
        return $?
    fi
    line="$(judge_game "$@")" || code=$?
    if [ -f "$out/run-status.txt" ]; then
        status="$(sed -n 's/^controller=//p' "$out/run-status.txt")"
    fi
    case "$status" in
        0) reason="controller exited 0" ;;
        cap) reason="controller did not finish by the cap" ;;
        gone) reason="emulator exited before the controller finished" ;;
        ""|*[!0-9]*) reason="controller exit status missing or invalid" ;;
        *) reason="controller exited $status" ;;
    esac
    if [ "$status" != 0 ]; then
        code=1
        line="verdict $1: FAIL (${line#* (}"
    fi
    echo "${line%)}; $reason)"
    return "$code"
}

judge_game() {
    local name="$1" script="$2" out="$3"
    local log="$out/game.log" err="$out/stderr.txt"
    local cap="" capped=0 gone=0 wall=""
    if [ -f "$out/run-status.txt" ]; then
        cap="$(sed -n 's/^cap=//p' "$out/run-status.txt")"
        capped="$(sed -n 's/^capped=//p' "$out/run-status.txt")"
        gone="$(sed -n 's/^gone=//p' "$out/run-status.txt")"
        wall="$(sed -n 's/^wall=//p' "$out/run-status.txt")"
    fi
    # The machine-busy note, appended to a FAIL or CUT verdict below (proposal 166); a PASS says
    # nothing more.
    local busy=""
    busy="$(judge_busy_note "$out")"
    local closed=0
    if [ -f "$log" ] && grep -q '^session: closed' "$log" 2>/dev/null; then closed=1; fi
    local quit_ms; quit_ms="$(judge_quit_ms "$script")"
    local quit_seen=0
    if [ -f "$err" ] && grep -qE 'Win32Posix: script [0-9]+ ms: quit' "$err" 2>/dev/null; then quit_seen=1; fi

    if [ ! -f "$log" ]; then
        echo "verdict $name: FAIL (no game.log: the program did not reach its start)$busy"
        return 1
    fi
    local fault unmapped
    fault="$(grep -m1 '^red: fault' "$log" 2>/dev/null || true)"
    unmapped="$(grep -im1 -E 'unmapped|data abort' "$err" 2>/dev/null | grep -vi 'unmapping unmapped buffer' || true)"
    if [ -n "$fault" ] || [ -n "$unmapped" ]; then
        local why=""
        if [ -n "$fault" ]; then why="red: fault in game.log: $fault"; fi
        if [ -n "$unmapped" ]; then why="$why${why:+; }unmapped access in stderr.txt: $unmapped"; fi
        echo "verdict $name: FAIL ($why)$busy"
        return 1
    fi
    if [ "$gone" = 1 ] && [ "$closed" = 0 ]; then
        echo "verdict $name: FAIL (the emulator exited${wall:+ at about ${wall} s} before the session closed)$busy"
        return 1
    fi
    if [ "$closed" = 0 ]; then
        # The cap expired first (capped=1 in run-status.txt), or the run's status is unknown
        # (no run-status.txt): its own verdict, neither a pass nor a plain fail. The wording
        # says which of the two it is — a verdict must not claim the cap cut a run it did not.
        if [ -n "$quit_ms" ]; then
            if [ "$quit_seen" = 1 ]; then
                if [ "$capped" = 1 ]; then
                    echo "verdict $name: CUT (cut by the cap${cap:+ at ${cap} s} after its quit at $((quit_ms / 1000)) s, before the session closed)$busy"
                else
                    echo "verdict $name: CUT (the session did not close after its quit at $((quit_ms / 1000)) s)$busy"
                fi
            else
                if [ "$capped" = 1 ]; then
                    echo "verdict $name: CUT (cut by the cap${cap:+ at ${cap} s} before its quit at $((quit_ms / 1000)) s)$busy"
                else
                    echo "verdict $name: CUT (the session did not close; the script's quit at $((quit_ms / 1000)) s was not seen)$busy"
                fi
            fi
        else
            if [ "$capped" = 1 ]; then
                echo "verdict $name: CUT (no quit of its own: the script waits for commands appended while it runs; cut by the cap${cap:+ at ${cap} s})$busy"
            else
                echo "verdict $name: CUT (the session did not close; no quit of its own: the script waits for commands appended while it runs)$busy"
            fi
        fi
        return 2
    fi

    # The session closed within the cap: every check, and all the problems together.
    local problems=""
    if [ -n "$quit_ms" ] && [ "$quit_seen" = 0 ]; then
        problems="the script's quit at $((quit_ms / 1000)) s was not seen in stderr.txt"
    fi
    local autoplay_result="" failed_lines="" layout_miss=0
    local ap="${script%.txt}.autoplay.txt"
    if [ -f "$ap" ]; then
        autoplay_result="$(grep -m1 '^autoplay: script done:' "$log" 2>/dev/null || true)"
        if [ -z "$autoplay_result" ]; then
            problems="$problems${problems:+; }the autoplay did not finish (no 'autoplay: script done' line in game.log)"
        else
            failed_lines="$(grep '^autoplay: FAILED:' "$log" 2>/dev/null || true)"
            if [ -n "$failed_lines" ]; then
                local nonwalk
                nonwalk="$(printf '%s\n' "$failed_lines" | grep -vE '^autoplay: FAILED: expect level[0-9]+([[:space:]]|$)' || true)"
                if [ -z "$nonwalk" ] && judge_layout_marked "$script"; then
                    layout_miss=1
                else
                    problems="$problems${problems:+; }autoplay checks failed: $(printf '%s' "$failed_lines" | tr '\n' ' ')"
                fi
            elif printf '%s' "$autoplay_result" | grep -q ': FAIL$'; then
                problems="$problems${problems:+; }autoplay result without its failed lines: $autoplay_result"
            fi
        fi
    fi
    local missing="" f
    for f in $(judge_frames "$script"); do
        if [ ! -f "$out/$f" ]; then missing="$missing $f"; fi
    done
    if [ -n "$missing" ]; then
        problems="$problems${problems:+; }shot(s) not kept:$missing"
    fi
    # The sound mark: the run asked for sound, so the sondiag-raw line must show the mixer
    # running — callbacks going on through the run and samples that are not zero. A card
    # without the DSP firmware reads zero counters (the emulated console has no sound).
    # The counters are session totals, never reset: the last line carries the run's final
    # counts, the first line the counts when the heartbeat first logged (possibly still zero).
    if judge_sound_marked "$script"; then
        local raw_line
        raw_line="$(grep 'sondiag-raw: callbacks=' "$log" 2>/dev/null | tail -1 || true)"
        if [ -z "$raw_line" ]; then
            problems="$problems${problems:+; }sound mark: no sondiag-raw line in game.log (the mixer did not run)"
        else
            local cb nz
            cb="$(printf '%s' "$raw_line" | sed -n 's/.*callbacks=\([0-9]*\).*/\1/p')"
            nz="$(printf '%s' "$raw_line" | sed -n 's/.*nonzero-samples=\([0-9]*\).*/\1/p')"
            if [ -z "$cb" ] || [ "$cb" = 0 ]; then
                problems="$problems${problems:+; }sound mark: $raw_line (no callbacks: the emulated console has no sound — no dspfirm.cdc on the card)"
            elif [ -z "$nz" ] || [ "$nz" = 0 ]; then
                problems="$problems${problems:+; }sound mark: $raw_line (callbacks but no non-zero samples: silent output)"
            fi
        fi
        # The video's own channel (row F2, task 113): where the run played a
        # cinematic, the sink's close lines must show the channel carried
        # sound — a run whose videos played silent fails here even when the
        # game's mixer sounds. A run that played no video has no close lines
        # and is not failed on this.
        if grep -q 'video audio: close' "$log" 2>/dev/null; then
            local vmax
            vmax="$(grep 'video audio: close' "$log" | sed -n 's/.*nonzero \([0-9][0-9]*\).*/\1/p' | sort -n | tail -1)"
            if [ -z "$vmax" ] || [ "$vmax" = 0 ]; then
                problems="$problems${problems:+; }sound mark: the video's channel carried no sound: $(grep 'video audio: close' "$log" | head -1)"
            fi
        fi
    fi
    if [ -n "$problems" ]; then
        echo "verdict $name: FAIL ($problems)$busy"
        return 1
    fi
    if [ "$layout_miss" = 1 ]; then
        echo "verdict $name: LAYOUT (walk did not arrive on this layout: $(printf '%s' "$failed_lines" | tr '\n' ' '); session closed, quit seen)"
        return 2
    fi

    local line="verdict $name: PASS (session closed${wall:+ at ${wall} s wall}${cap:+ under a ${cap} s cap}"
    if [ -n "$quit_ms" ]; then line="$line; quit at $((quit_ms / 1000)) s seen"; fi
    if [ -n "$autoplay_result" ]; then line="$line; $autoplay_result"; fi
    local nframes; nframes="$(judge_frames "$script" | wc -l | tr -d ' ')"
    if [ "$nframes" != 0 ]; then line="$line; $nframes/$nframes shots kept"; fi
    if judge_sound_marked "$script"; then
        local raw_line
        raw_line="$(grep 'sondiag-raw: callbacks=' "$log" 2>/dev/null | tail -1 || true)"
        line="$line; sound: $raw_line"
        local vline
        vline="$(grep 'video audio: close' "$log" 2>/dev/null | tail -1 || true)"
        [ -n "$vline" ] && line="$line; $vline"
    fi
    line="$line; no red: fault; no unmapped access in stderr)"
    echo "$line"
    return 0
}
