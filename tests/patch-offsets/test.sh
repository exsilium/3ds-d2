#!/bin/sh
# The hunk reading of tests/patch-offsets/run.sh, tested on the hunk that started task 114
# (issue #206): patch 0022 as it was at 44361a5, the commit before the tip rewrote it, had a
# first hunk with three lines of context before its change and two after, in the middle of the
# file. GNU patch in CI refused that hunk with -F0 and the patch of the Macs applied it. The
# reading must fail it on any machine, whatever patch(1) the machine has, and pass the 23
# patches as they are.
#
#   sh tests/patch-offsets/test.sh
set -eu
here="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$here"
mkdir -p build

fail=0

# The 23 patches as they are must pass.
if out="$( (unset PATCHES; sh tests/patch-offsets/run.sh) 2>&1 )"; then code=0; else code=$?; fi
echo "$out"
if [ "$code" -ne 0 ] || ! echo "$out" | grep -q '^RESULT patch-offsets PASS'; then
    echo "TEST FAIL: the 23 patches as they are did not pass"
    fail=1
fi

# The old 0022, behind the 21 patches before it, must fail at its first hunk for reason (a):
# more context before the change than after, away from the end of the file. 0023 is left out
# with 0022; the run stops being meaningful past a patch that did not apply.
tmp="$(mktemp -d "$here/build/patch-offsets-test.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
for p in tools/redivivus/patches/*.patch; do
    b="$(basename "$p")"
    case "$b" in
        0022-*|0023-*) ;;
        *) cp "$p" "$tmp/" ;;
    esac
done
git show 44361a5:tools/redivivus/patches/0022-pool-state.patch > "$tmp/0022-pool-state.patch"

if out="$(PATCHES="$tmp" sh tests/patch-offsets/run.sh 2>&1)"; then code=0; else code=$?; fi
echo "$out"
if [ "$code" -eq 0 ]; then
    echo "TEST FAIL: the old 0022 passed"
    fail=1
else
    echo "$out" | grep -q '^RESULT patch-offsets FAIL' || { echo "TEST FAIL: no RESULT FAIL line"; fail=1; }
    echo "$out" | grep -q 'FAIL 0022-pool-state.patch: Source/Fog/Memory.cpp hunk 1: .*context' \
        || { echo "TEST FAIL: the old 0022 did not fail at hunk 1 for reason (a)"; fail=1; }
    [ "$(echo "$out" | grep -c '^FAIL ')" -eq 1 ] \
        || { echo "TEST FAIL: expected exactly one FAIL line, the old 0022 hunk 1"; fail=1; }
fi

if [ "$fail" -eq 0 ]; then
    echo "TEST patch-offsets PASS"
else
    echo "TEST patch-offsets FAIL"
    exit 1
fi
