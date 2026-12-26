#!/bin/sh
# In the redivivus image (scripts/docker.sh redivivus-arm32, issue #206): Redivivus' headless
# server configured and built for 32-bit ARM out of its tree, every unit tried whatever the ones
# before it did. OPT (-O2, -Os): an optimised build, in a folder of its own (arm32-O2).
# Leaves in build/redivivus/arm32<OPT>: configure.txt, build.txt, and summary.txt (the
# units that compiled and that did not, the first error of each that did not, the sizes).
set -u
src=third_party/redivivus out="build/redivivus/arm32${OPT:-}"
mkdir -p "$out"
cmake -S "$src" -B "$out/b" -G Ninja -DCMAKE_TOOLCHAIN_FILE="$PWD/tools/redivivus/arm32-linux.cmake" \
    -DREDIVIVUS_SERVER=ON -DD2_OPT="${OPT:-}" ${BUILD_TYPE:+-DCMAKE_BUILD_TYPE="$BUILD_TYPE"} > "$out/configure.txt" 2>&1
code=$?
tail -3 "$out/configure.txt"
[ $code = 0 ] || { echo "redivivus-arm32: the configure step failed ($out/configure.txt)"; exit 1; }
ninja -C "$out/b" -k 0 -j "${JOBS:-6}" "${TARGET:-d2host}" > "$out/build.txt" 2>&1
code=$?
{
    echo "target ${TARGET:-d2host}, ${OPT:-no optimisation, as Redivivus has it}${BUILD_TYPE:+, $BUILD_TYPE}: ninja's status $code"
    echo "units compiled: $(find "$out/b" -name '*.o' | wc -l)"
    echo "units that failed: $(grep -c '^FAILED: .*\.o' "$out/build.txt")"
    echo
    echo "the errors, by their text (how many units have each):"
    grep -h ' error: ' "$out/build.txt" | sed 's/^[^ ]*: error: //; s/[0-9][0-9]*/N/g' | cut -c1-110 | sort | uniq -c | sort -rn | head -40
    echo
    echo "the files with errors:"
    grep -h ' error: ' "$out/build.txt" | sed 's/:[0-9]*:[0-9]*: error:.*//' | sort | uniq -c | sort -rn | head -40
    echo
    echo "undefined at the link: $(grep -c 'undefined reference' "$out/build.txt") places, $(grep 'undefined reference' "$out/build.txt" | sed 's/.*undefined reference to //' | sort -u | wc -l) names"
    echo
    echo "sizes (text, data, bss, in all; bytes):"
    for f in "$out/b/d2host" "$out/b"/*.so "$out/b"/*.a; do
        [ -f "$f" ] && echo "  $(basename "$f"): $(arm-linux-gnueabihf-size -t "$f" | tail -1 | awk '{print $1, $2, $3, $4}')"
    done
    [ -f "$out/b/d2host" ] && { echo; arm-linux-gnueabihf-readelf -h "$out/b/d2host" | grep -E 'Class|Machine|Flags'; }
} > "$out/summary.txt"
cat "$out/summary.txt" | head -60
