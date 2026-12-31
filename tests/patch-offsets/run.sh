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
# No game files, no container. Needs the third_party/redivivus submodule (git submodule update
# --init third_party/redivivus); without it the check says so and fails.
set -eu
here="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$here"
sub=third_party/redivivus
patches=tools/redivivus/patches

[ -d "$sub/Source" ] || { echo "FAIL no $sub (git submodule update --init $sub)"; echo "RESULT patch-offsets FAIL"; exit 1; }
ls "$patches"/*.patch >/dev/null 2>&1 || { echo "FAIL no patches in $patches"; echo "RESULT patch-offsets FAIL"; exit 1; }

pin="$(git -C "$sub" rev-parse HEAD)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
git -C "$sub" archive "$pin" | tar -x -C "$tmp"

failed=0
for p in "$patches"/*.patch; do
    name="$(basename "$p")"
    # --verbose: patch says where each hunk landed. -F0: no fuzz. The output is read for any
    # hunk that did not land at offset 0; a patch that does not apply at all fails too.
    out="$(patch -p1 -F0 --verbose -d "$tmp" < "$p" 2>&1)" || {
        echo "FAIL $name: does not apply"
        echo "$out" | grep -i 'fail\|reject' | head -3 | sed 's/^/     /'
        failed=1
        continue
    }
    # Any "offset" or "fuzz" in patch's verbose output is a hunk that did not land at its line.
    offsets=$(echo "$out" | grep -iE 'offset|fuzz' || true)
    if [ -n "$offsets" ]; then
        while IFS= read -r line; do
            echo "FAIL $name: $line"
        done <<< "$offsets"
        failed=1
    fi
done

rm -rf "$tmp"
if [ "$failed" = 0 ]; then
    count=$(ls "$patches"/*.patch | wc -l | tr -d ' ')
    echo "RESULT patch-offsets PASS ($count patches, every hunk at offset 0, no fuzz)"
else
    echo "RESULT patch-offsets FAIL"
    exit 1
fi
