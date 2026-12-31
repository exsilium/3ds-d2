#!/usr/bin/env bash
# The red lane (issue #206): the red build built from this commit, packed as a CIA, and run in
# Azahar by its scripts (title-ctr, world, load-ctr) from the installed CIA. Each run passes when
# its game.log has "session: closed", its stderr.txt has the script's quit line, every frame the
# script names was kept, and Azahar's log has no unmapped access. load-ctr needs a character in
# the card's save folder: one is put there from the lab's saves and what was there is restored.
# title-ctr also runs the read-past self-test (RED_READPAST=1): its game.log must show the 63-byte
# reads answered and the control read from the gap refused (task 80, proposal 127).
#
#   tools/redivivus/ctr-lane.sh <main-root> <game-dir> <saves-dir> [out-dir]
#
# Run from the clone of the commit being tested (the build happens here, and the commit's own
# scripts are used). <main-root> is the checkout whose Azahar portable copy and emulated SD card
# are used (they hold the game's files); <game-dir> and <saves-dir> are the machine's own
# (dist/game, dist/save). The runs' results go to <out-dir> (default build/redivivus/ctr/lane/),
# one folder a script. Every Azahar started is ended (ctr-run.sh does; this checks).
#
# Prints one RESULT line: "RESULT red PASS" or "RESULT red FAIL (<what failed>)".
set -uo pipefail

began=$(date +%s)
main_root="${1:-}" game_dir="${2:-}" saves_dir="${3:-}" out_dir="${4:-build/redivivus/ctr/lane}"
[ -n "$main_root" ] && [ -n "$game_dir" ] && [ -n "$saves_dir" ] || {
    echo "ctr-lane.sh <main-root> <game-dir> <saves-dir> [out-dir]" >&2; exit 2;
}
clone_root="$PWD"
cd "$main_root" && main_root="$PWD" && cd "$clone_root"
[ -d "$main_root/build/azahar" ] || { echo "ctr-lane.sh: no Azahar in $main_root/build/azahar" >&2; exit 2; }
[ -f "$game_dir/Game.exe" ] || { echo "ctr-lane.sh: no game files in $game_dir" >&2; exit 2; }

# The Azahar binary and emulated SD card of the main checkout's portable copy.
AZ="$("$main_root/scripts/fetch-azahar.sh")"
case "$AZ" in
*/Azahar.app/Contents/MacOS/*) SD="$(ls -d "$(dirname "${AZ%/Azahar.app/*}")"/*/user/sdmc 2>/dev/null | head -1)" ;;
*)                            SD="$(dirname "$AZ")/user/sdmc" ;;
esac
[ -d "$SD/3ds/3ds-d2/game" ] || { echo "ctr-lane.sh: no game files on the SD card ($SD/3ds/3ds-d2/game)" >&2; exit 2; }
# Azahar's own log, for the unmapped-access check.
case "$AZ" in
*/Azahar.app/Contents/MacOS/*) AZLOG="$(dirname "$(dirname "$(dirname "$(dirname "$AZ")")")")/user/log/azahar_log.txt" ;;
*)                            AZLOG="$(dirname "$AZ")/user/log/azahar_log.txt" ;;
esac

save_card="$SD/3ds/3ds-d2/save/Diablo II/Save"
mkdir -p "$out_dir"; out_dir="$(cd "$out_dir" && pwd)"

echo "ctr-lane: building the red ELF (scripts/docker.sh redivivus-ctr)"
if ! scripts/docker.sh redivivus-ctr; then
    echo "RESULT red FAIL (the ELF did not build)"
    exit 1
fi
echo "ctr-lane: packing the CIA (scripts/docker.sh redivivus-ctr-cia)"
if ! scripts/docker.sh redivivus-ctr-cia; then
    echo "RESULT red FAIL (the CIA did not pack)"
    exit 1
fi
cia="$(ls -t dist/cia/3ds-d2-red-*.cia 2>/dev/null | head -1)"
[ -n "$cia" ] && [ -f "$cia" ] || { echo "RESULT red FAIL (no CIA in dist/cia)"; exit 1; }
cia="$(cd "$(dirname "$cia")" && pwd)/$(basename "$cia")"
echo "ctr-lane: CIA $cia"

# The frames a script names (lines "<ms> shot <name>.bmp").
frames_of() { sed -En 's/^[0-9]+ shot ([^ ]+\.bmp).*/\1/p' "tools/redivivus/scripts/$1.txt"; }

# The save folder on the card, put aside and restored around load-ctr.
save_backup=""
backup_save() {
    [ -d "$save_card" ] || return 0
    save_backup="$out_dir/save-backup-$(date +%Y%m%d-%H%M%S)"
    mv "$save_card" "$save_backup"
    mkdir -p "$save_card"
}
restore_save() {
    [ -n "$save_backup" ] || return 0
    rm -rf "$save_card"
    mv "$save_backup" "$save_card"
    save_backup=""
}
trap restore_save EXIT

# Put a character from the lab's saves into the card's save folder: the first save folder under
# <saves-dir> that holds a .d2s - any of them does for load-ctr.
put_character() {
    local from="" d
    for d in "$saves_dir"/*/save/"Diablo II"/Save; do
        [ -d "$d" ] || continue
        ls "$d"/*.d2s >/dev/null 2>&1 || continue
        from="$d"; break
    done
    [ -n "$from" ] || { echo "ctr-lane: no save folder with a .d2s under $saves_dir" >&2; return 1; }
    mkdir -p "$save_card"
    cp -R "$from"/. "$save_card/" 2>/dev/null || true
    ls "$save_card"/*.d2s >/dev/null 2>&1 || { echo "ctr-lane: no .d2s copied to $save_card" >&2; return 1; }
}

# What a run added to Azahar's log. Azahar rotates the log at each process's start (the previous
# one becomes azahar_log.old.txt), so after a run the current log is that run's own: the whole of
# it when the file is another one (new inode or first line), only the added tail when it is the
# same file appended to.
azlog_id="" azlog_head="" azlog_size=0
remember_azlog() {
    if [ -f "$AZLOG" ]; then
        azlog_id="$(ls -i "$AZLOG" | awk '{print $1}')"
        azlog_head="$(head -1 "$AZLOG")"
        azlog_size=$(wc -c < "$AZLOG" | tr -d ' ')
    else
        azlog_id="" azlog_head="" azlog_size=0
    fi
}
log_new() {
    [ -f "$AZLOG" ] || return 0
    if [ "$(ls -i "$AZLOG" | awk '{print $1}')" = "$azlog_id" ] && [ "$(head -1 "$AZLOG")" = "$azlog_head" ]; then
        tail -c +$((azlog_size + 1)) "$AZLOG" 2>/dev/null
    else
        cat "$AZLOG"
    fi
}

failed=0
for script in title-ctr world load-ctr; do
    echo "=== $script ==="
    run_out="$out_dir/$script"
    rm -rf "$run_out"; mkdir -p "$run_out"
    remember_azlog
    if [ "$script" = load-ctr ]; then
        backup_save
        put_character || { echo "RESULT red FAIL (load-ctr: no character put on the card)"; failed=1; restore_save; continue; }
    fi
    # The run: from this clone (its scripts, its CIA), on the main checkout's Azahar and card.
    # 200 s is enough for load-ctr's 102 s script plus the start; the script's own quit ends it.
    # (ctr-run.sh wipes its output folder, so its own log goes beside it, not in it.)
    # title-ctr also runs the read-past self-test (RED_READPAST=1: red_readpast_start in
    # src/red/red_rt.cpp makes the case on purpose at the start and logs what came back).
    if [ "$script" = title-ctr ]; then
        AZAHAR="$AZ" AZAHAR_SDMC="$SD" CTR_RUN_OUT="$run_out" RED_READPAST=1 \
            tools/redivivus/ctr-run.sh 200 "$script" "$cia" > "$out_dir/$script-ctr-run.txt" 2>&1
    else
        AZAHAR="$AZ" AZAHAR_SDMC="$SD" CTR_RUN_OUT="$run_out" \
            tools/redivivus/ctr-run.sh 200 "$script" "$cia" > "$out_dir/$script-ctr-run.txt" 2>&1
    fi
    run_code=$?
    if [ "$script" = load-ctr ]; then restore_save; fi
    # What the run left: game.log, stderr.txt, the .bmp frames.
    ok=1; why=""
    if [ ! -f "$run_out/game.log" ]; then ok=0; why="no game.log";
    elif ! grep -q '^session: closed' "$run_out/game.log"; then ok=0; why="game.log has no session: closed"; fi
    if [ "$ok" = 1 ]; then
        # The script's quit step, echoed by the scripted run as it is taken (UserScript.cpp).
        if [ ! -f "$run_out/stderr.txt" ]; then ok=0; why="no stderr.txt";
        elif ! grep -qE 'Win32Posix: script [0-9]+ ms: quit' "$run_out/stderr.txt"; then ok=0; why="stderr.txt has no quit line"; fi
    fi
    if [ "$ok" = 1 ]; then
        for f in $(frames_of "$script"); do
            [ -f "$run_out/$f" ] || { ok=0; why="frame $f was not kept"; break; }
        done
    fi
    if [ "$ok" = 1 ]; then
        # No unmapped memory access in what Azahar logged for this run ("Unmapping unmapped
        # buffer" is a host-side line about its own buffers, not a guest fault).
        bad="$(log_new | grep -iE 'unmapped|data abort' | grep -viE 'unmapping unmapped buffer')"
        [ -z "$bad" ] || { ok=0; why="Azahar's log: $(printf '%s' "$bad" | head -2 | tr '\n' ' ')"; }
    fi
    if [ "$ok" = 1 ] && [ "$script" = title-ctr ]; then
        # The read-past self-test (RED_READPAST=1, set above): the rule is that a read starting
        # in mapped readable memory is answered with the bytes there plus zeroes, and a read
        # starting in the gap is refused. Fail when a 63-byte read came back REFUSED or the
        # control read from the gap came back ANSWERED — a link layout that broke the rule.
        rp="$(grep '^red: readpast:' "$run_out/game.log" 2>/dev/null || true)"
        if [ -z "$rp" ]; then
            ok=0; why="no red: readpast: lines in game.log (the self-test did not run)"
        elif printf '%s' "$rp" | grep -q 'REFUSED'; then
            ok=0; why="read-past: $(printf '%s' "$rp" | grep 'REFUSED' | head -1)"
        elif printf '%s' "$rp" | grep -q 'ANSWERED (wrong)'; then
            ok=0; why="read-past: $(printf '%s' "$rp" | grep 'ANSWERED' | head -1)"
        elif ! printf '%s' "$rp" | grep -q 'refused, as before'; then
            ok=0; why="read-past: no control read from the gap refused"
        fi
    fi
    # Every Azahar this run started is ended (ctr-run.sh ends its own; check nothing is left).
    left="$(pgrep -f "[Aa]zahar.*0d2d3e00/content" 2>/dev/null || true)"
    [ -z "$left" ] || { ok=0; why="an Azahar of the run is still there: $(echo $left | tr '\n' ' ')"; }
    if [ "$ok" = 1 ]; then
        echo "ctr-lane: $script PASS (ctr-run.sh status $run_code)"
    else
        echo "ctr-lane: $script FAIL: $why (ctr-run.sh status $run_code)"
        failed=1
    fi
done

# The world script makes a "Tester" character in the card's save folder (ctr-run.sh removes it at
# the next run's start): take it out so the folder is left as it was found.
rm -f "$save_card"/Tester.* 2>/dev/null || true

echo "ctr-lane: $(( $(date +%s) - began )) s"
if [ "$failed" = 0 ]; then
    echo "RESULT red PASS (title-ctr, world, load-ctr: session closed, quit seen, frames kept, no unmapped access; title-ctr read-past self-test: 63-byte reads answered, gap read refused)"
    exit 0
else
    echo "RESULT red FAIL (see above)"
    exit 1
fi
