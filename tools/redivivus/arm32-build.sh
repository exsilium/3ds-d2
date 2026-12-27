#!/bin/sh
# In the redivivus image (scripts/docker.sh redivivus-arm32, issue #206): Redivivus' headless
# server configured and built for 32-bit ARM out of its tree, every unit tried whatever the ones
# before it did. OPT (-O2, -Os): an optimised build, in a folder of its own (arm32-O2).
# Leaves in build/redivivus/arm32<OPT>: configure.txt, build.txt, and summary.txt (the
# units that compiled and that did not, the first error of each that did not, the sizes).
set -u
# CC=clang: clang in place of the cross GCC (arm32-linux.cmake's D2_COMPILER), in a folder with
# "-clang" in its name.
# WHAT=game: the whole game (d2_modern: the client too, on SDL3) in place of the server, in
# build/redivivus/arm32-game<OPT>.
src=third_party/redivivus
if [ "${WHAT:-server}" = game ]; then
    out="build/redivivus/arm32-game${CC:+-$CC}${OPT:-}" which="-DREDIVIVUS_OPENGL=OFF" TARGET="${TARGET:-d2_modern}"
else
    out="build/redivivus/arm32${CC:+-$CC}${OPT:-}" which="-DREDIVIVUS_SERVER=ON" TARGET="${TARGET:-d2host}"
fi
mkdir -p "$out"
# (No debug records unless DEBUG=1 asks: cc-skip.sh says why.)
[ "${DEBUG:-}" = 1 ] || export CC_NO_DEBUG=1
cmake -S "$src" -B "$out/b" -G Ninja -DCMAKE_TOOLCHAIN_FILE="$PWD/tools/redivivus/arm32-linux.cmake" \
    $which -DD2_COMPILER="${CC:-gcc}" -DD2_OPT="${OPT:-}" ${BUILD_TYPE:+-DCMAKE_BUILD_TYPE="$BUILD_TYPE"} > "$out/configure.txt" 2>&1
code=$?
tail -3 "$out/configure.txt"
[ $code = 0 ] || { echo "redivivus-arm32: the configure step failed ($out/configure.txt)"; exit 1; }
ninja -C "$out/b" -k 0 -j "${JOBS:-6}" "${TARGET:-d2host}" > "$out/build.txt" 2>&1
code=$?
# An optimised build: the link made again by hand, as ninja has it but without the table of
# exported names (with it every function is one the link must keep, reached or not), and with a
# value for the one name that only an unreached inline function of a header asks for (a table the
# client has and the server has not). What nothing reaches is dropped: the size is the program's.
if [ -n "${OPT:-}" ]; then
    ( cd "$out/b" && ninja -t commands "${TARGET:-d2host}" | tail -1 |
        sed 's/-Wl,--export-dynamic//; s/-rdynamic//; s/-o d2host /-o d2host-gc -Wl,--defsym=gnNpcMenuQuestIdTable=0 -Wl,--gc-sections /' > relink.sh &&
      sh relink.sh ) > "$out/relink.txt" 2>&1
    echo "the link again, unreached code dropped: status $? ($(grep -c 'undefined reference' "$out/relink.txt") undefined)"
fi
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
    for f in "$out/b/d2host" "$out/b/d2host-gc" "$out/b/diablo2" "$out/b/d2_modern" "$out/b"/*.so "$out/b"/*.a; do
        [ -f "$f" ] && echo "  $(basename "$f"): $(arm-linux-gnueabihf-size -t "$f" | tail -1 | awk '{print $1, $2, $3, $4}')"
    done
    [ -f "$out/b/d2host" ] && { echo; arm-linux-gnueabihf-readelf -h "$out/b/d2host" | grep -E 'Class|Machine|Flags'; }
} > "$out/summary.txt"
cat "$out/summary.txt" | head -60
