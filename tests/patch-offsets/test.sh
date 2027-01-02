#!/bin/sh
# The hunk reading of tests/patch-offsets/run.sh, tested on the hunks that started tasks 114 and
# 116 (issue #206). Three runs:
#   1. the 23 patches as they are must PASS;
#   2. the old 0022, kept as the fixture fixtures/old-0022-pool-state.patch.txt beside this
#      test (0022 as it was at 44361a5, the commit before the tip rewrote it; a file, not a
#      commit, because CI's checkout is shallow and stays so), behind the 21 patches before
#      it: its first hunk had three lines of context before its change and two after, in the
#      middle of the file, which GNU patch in CI refused with -F0 while the patch of the Macs
#      applied it — the reading must fail it on any machine, whatever patch(1) the machine has;
#   3. a copy of 0015 with its first empty context line stripped of its single space, behind
#      0001-0014: a bare empty line inside a hunk, as 0015 itself had fourteen before proposal
#      171 regenerated it — the reading must fail it, naming the patch and the hunk.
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
# more context before the change than after, away from the end of the file. The 21 before it are
# picked by inclusion, as the third case picks its own (proposal 173), so a patch added to the
# series after 0023 (a 0024) is not swept into this run: the run stops being meaningful past a
# patch that did not apply. The old 0022 comes from the fixture beside this test, not from a
# commit: CI's checkout is shallow and stays so.
tmp="$(mktemp -d "$here/build/patch-offsets-test.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
for p in tools/redivivus/patches/*.patch; do
    b="$(basename "$p")"
    case "$b" in
        000[1-9]-*|001[0-9]-*|002[01]-*) cp "$p" "$tmp/" ;;
    esac
done
cp tests/patch-offsets/fixtures/old-0022-pool-state.patch.txt "$tmp/0022-pool-state.patch"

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

# A bare empty line inside a hunk must fail the reading, naming the patch and the hunk (reason
# (c), proposal 171). The case: 0001-0014 and a copy of 0015 whose first empty context line is
# stripped of its single space. 0015 is the last patch in the folder, so nothing after it is
# read against a tree it did not change.
tmp2="$(mktemp -d "$here/build/patch-offsets-test.XXXXXX")"
trap 'rm -rf "$tmp" "$tmp2"' EXIT
for p in tools/redivivus/patches/*.patch; do
    b="$(basename "$p")"
    case "$b" in
        000[1-9]-*|001[0-5]-*) cp "$p" "$tmp2/" ;;
    esac
done
n="$(grep -n '^ $' "$tmp2/0015-read-path.patch" | head -1 | cut -d: -f1)"
[ -n "$n" ] || { echo "TEST FAIL: no empty context line in 0015 to strip"; fail=1; }
awk -v n="$n" 'NR == n { sub(/^ /, "") } { print }' "$tmp2/0015-read-path.patch" > "$tmp2/stripped"
mv "$tmp2/stripped" "$tmp2/0015-read-path.patch"

if out="$(PATCHES="$tmp2" sh tests/patch-offsets/run.sh 2>&1)"; then code=0; else code=$?; fi
echo "$out"
if [ "$code" -eq 0 ]; then
    echo "TEST FAIL: the 0015 copy with a bare empty line passed"
    fail=1
else
    echo "$out" | grep -q '^RESULT patch-offsets FAIL' || { echo "TEST FAIL: no RESULT FAIL line"; fail=1; }
    echo "$out" | grep -q '^FAIL 0015-read-path.patch: .* hunk [0-9][0-9]*: bare empty line' \
        || { echo "TEST FAIL: the bare empty line did not fail naming the patch and the hunk"; fail=1; }
    [ "$(echo "$out" | grep -c '^FAIL ')" -eq 1 ] \
        || { echo "TEST FAIL: expected exactly one FAIL line, the bare empty line"; fail=1; }
fi

if [ "$fail" -eq 0 ]; then
    echo "TEST patch-offsets PASS"
else
    echo "TEST patch-offsets FAIL"
    exit 1
fi
