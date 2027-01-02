#!/bin/sh
# Every patch of tools/redivivus/patches applies at its own line: no hunk lands at an offset, none
# with fuzz (proposal 131, issue #206: task 83 applied the 19 patches with patch -F0 --verbose and
# five hunks in three patches (0009, 0012, 0013) landed at offsets (+3, +7, +6) because their
# headers were generated against a tree without the earlier patches' insertions. They worked that
# day and would have moved silently if an earlier patch changed).
#
#   sh tests/patch-offsets/run.sh
#
# The submodule at its pin is extracted to a temporary folder (as tools/redivivus/source.sh does
# for the build), and every patch is applied in name order with patch -F0 --verbose. -F0 refuses
# fuzz; --verbose makes patch say "Hunk #N succeeded at <line> (offset <n> lines)" for any hunk
# that did not land at its header's line. Any offset or fuzz line fails the check, naming the
# patch, the hunk and the offset.
#
# Before a patch is applied, every hunk of it is also read by the check itself (the awk program
# below), so the verdict does not depend on which patch(1) the machine has (task 114, issue #206:
# GNU patch in CI refused the first hunk of patch 0022, which had three lines of context before
# its change and two after, while the patch of the Macs applied it). A hunk fails the reading
# where
#   (a) it has more lines of context before its changes than after, and its old lines do not end
#       at the last line of the file. GNU patch takes such a hunk to sit at the end of the file
#       and refuses it with -F0 anywhere else; less context before than after it accepts
#       anywhere, and more context before at the end of the file (both verified case by case
#       against GNU patch 2.7.6); or
#   (b) the header's counts do not match the hunk's own lines; or
#   (c) it has a bare empty line inside it. The format's empty context line is a single space;
#       patch(1) leniently reads a bare empty line as a context line with no content, and the
#       check did too until proposal 171 (issue #206: 0015-read-path.patch had fourteen such
#       lines, and is regenerated without them). An empty line once the hunk's counts are met
#       is only a separator between hunks and is not failed.
# Each hunk is read against the file as the earlier patches left it, so the reading runs in the
# same order as the applying. The patches folder may be given as PATCHES; the test beside this
# script uses that to run a copy of an old patch.
#
# Where the machine has GNU patch (patch --version says GNU, or gpatch), that patch applies the
# series and the RESULT line says which one ran.
#
# No game files, no container. Needs the third_party/redivivus submodule (git submodule update
# --init third_party/redivivus); without it the check says so and fails.
set -eu
here="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$here"
sub=third_party/redivivus
patches="${PATCHES:-tools/redivivus/patches}"

[ -d "$sub/Source" ] || { echo "FAIL no $sub (git submodule update --init $sub)"; echo "RESULT patch-offsets FAIL"; exit 1; }
ls "$patches"/*.patch >/dev/null 2>&1 || { echo "FAIL no patches in $patches"; echo "RESULT patch-offsets FAIL"; exit 1; }

# Which patch(1) applies the series: GNU patch where the machine has one (CI has it as patch, a
# Mac may have it as gpatch), the machine's own patch otherwise. The hunk reading below asks
# patch(1) nothing, so the verdict is the same either way; this only chooses what applies.
patch_cmd=patch
gnu_note=
if patch --version 2>/dev/null | head -1 | grep -q GNU; then
    gnu_note="patch: $(patch --version 2>/dev/null | head -1)"
elif command -v gpatch >/dev/null 2>&1; then
    patch_cmd=gpatch
    gnu_note="gpatch: $(gpatch --version 2>/dev/null | head -1)"
fi

pin="$(git -C "$sub" rev-parse HEAD)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
git -C "$sub" archive "$pin" | tar -x -C "$tmp"

# The hunk reading, in awk (POSIX awk, so mawk in CI and the awk of the Macs both run it; the
# script itself is POSIX sh, bash 3.2 on the Macs). Read with: awk -v root=<tree> -v patchname=<name> "$hunk_check" <patch>
hunk_check='
# Fail a hunk where GNU patch would refuse it with -F0, or that is not written as the format has
# it:
#   (a) more lines of context before the changes than after, and the old lines do not end at
#       the last line of the file (GNU patch takes such a hunk to sit at the end of the file);
#   (b) the header counts do not match the lines of the hunk itself;
#   (c) a bare empty line inside the hunk (the empty context line of the format is a single
#       space).
# Each hunk is read against the target file as root/ has it, so this runs before the patch is
# applied. One FAIL line per bad hunk, naming the patch, the file and the hunk; exit 1 if any
# failed.
function cutpath(f,   i, t) {
    i = index(f, " ")
    t = index(f, "\t")
    if (t > 0 && (i == 0 || t < i)) i = t
    if (i > 0) f = substr(f, 1, i - 1)
    if (substr(f, 1, 2) == "a/" || substr(f, 1, 2) == "b/") f = substr(f, 3)
    return f
}
function endhunk(    target, path, l, lines, lastold) {
    if (!inbody) return
    inbody = 0
    if (oldlines != oldcount || newlines != newcount) {
        printf "FAIL %s: %s hunk %d: header says -%d,%d +%d,%d but the hunk has %d old and %d new lines\n", patchname, file, hunk, oldstart, oldcount, newstart, newcount, oldlines, newlines
        nfail++
        return
    }
    if (cb == ca) return
    target = (newfile == "/dev/null") ? oldfile : newfile
    if (target == "" || target == "/dev/null") return
    lines = 0
    path = root "/" target
    while ((getline l < path) > 0) lines++
    close(path)
    lastold = oldstart + oldcount - 1
    if (cb > ca && lastold != lines) {
        printf "FAIL %s: %s hunk %d: %d lines of context before the changes and %d after, and the old lines do not end at the last line of the file (old lines %d-%d, the file has %d lines)\n", patchname, file, hunk, cb, ca, oldstart, lastold, lines
        nfail++
    }
}
BEGIN { inbody = 0; nfail = 0; hunk = 0; file = ""; oldfile = ""; newfile = "" }
{
    line = $0
    if (inbody) {
        c = substr(line, 1, 1)
        if (c == " ") { oldlines++; newlines++; if (changed) ca++; else cb++; next }
        if (line == "") {
            # Once the counts of the hunk are met the hunk is over and an empty line is only a
            # separator. Inside the hunk a bare empty line fails (c); it is still counted as a
            # context line, so the counts of the hunk itself stay readable and one bare line
            # makes one FAIL line.
            if (oldlines >= oldcount && newlines >= newcount) { endhunk(); next }
            printf "FAIL %s: %s hunk %d: bare empty line inside the hunk (an empty context line is a single space)\n", patchname, file, hunk
            nfail++
            oldlines++; newlines++; if (changed) ca++; else cb++; next
        }
        if (c == "+") { newlines++; changed = 1; ca = 0; next }
        if (c == "\\") next
        if (c == "-" && !(line ~ /^--- / && oldlines >= oldcount && newlines >= newcount)) {
            # A removed line, unless this is the --- header of the next file, which it can
            # only be once the counts of the hunk are met.
            oldlines++; changed = 1; ca = 0; next
        }
        endhunk()
    }
    if (line ~ /^--- /) {
        oldfile = cutpath(substr(line, 5))
        newfile = ""; file = oldfile; hunk = 0
        next
    }
    if (line ~ /^[+][+][+] /) {
        newfile = cutpath(substr(line, 5))
        if (newfile != "/dev/null") file = newfile
        next
    }
    if (line ~ /^@@ -[0-9]+/) {
        h = line; sub(/^@@ -/, "", h)
        if (match(h, / [+][0-9]/)) {
            olds = substr(h, 1, RSTART - 1)
            news = substr(h, RSTART + 1)
            sub(/ @@.*$/, "", news)
            split(olds, o, ",")
            split(news, n, ",")
            oldstart = o[1] + 0; oldcount = (o[2] == "" ? 1 : o[2] + 0)
            newstart = n[1] + 0; newcount = (n[2] == "" ? 1 : n[2] + 0)
        } else {
            oldstart = 0; oldcount = 0; newstart = 0; newcount = 0
        }
        hunk++
        oldlines = 0; newlines = 0; cb = 0; ca = 0; changed = 0
        inbody = 1
        next
    }
    if (line ~ /^diff /) { file = ""; oldfile = ""; newfile = ""; hunk = 0 }
}
END { endhunk(); if (nfail > 0) exit 1 }
'

failed=0
for p in "$patches"/*.patch; do
    name="$(basename "$p")"
    # Read every hunk itself first, against the tree as the earlier patches left it.
    if ! hout="$(awk -v root="$tmp" -v patchname="$name" "$hunk_check" "$p" 2>&1)"; then
        if [ -n "$hout" ]; then echo "$hout"; fi
        failed=1
        continue
    fi
    # --verbose: patch says where each hunk landed. -F0: no fuzz. The output is read for any
    # hunk that did not land at offset 0; a patch that does not apply at all fails too.
    out="$("$patch_cmd" -p1 -F0 --verbose -d "$tmp" < "$p" 2>&1)" || {
        echo "FAIL $name: does not apply"
        echo "$out" | grep -i 'fail\|reject' | head -3 | sed 's/^/     /'
        failed=1
        continue
    }
    # Any "offset" or "fuzz" in patch's verbose output is a hunk that did not land at its line.
    offsets=$(echo "$out" | grep -iE 'offset|fuzz' || true)
    if [ -n "$offsets" ]; then
        echo "$offsets" | sed "s/^/FAIL $name: /"
        failed=1
    fi
done

rm -rf "$tmp"
if [ "$failed" = 0 ]; then
    count=$(ls "$patches"/*.patch | wc -l | tr -d ' ')
    echo "RESULT patch-offsets PASS ($count patches, every hunk at offset 0, no fuzz, every hunk read by the check itself${gnu_note:+; $gnu_note})"
else
    echo "RESULT patch-offsets FAIL${gnu_note:+; $gnu_note}"
    exit 1
fi
