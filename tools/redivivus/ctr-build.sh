#!/bin/sh
# In the redivivus-ctr image (scripts/docker.sh redivivus-ctr, issue #206): Redivivus' whole game
# configured with the 3DS's own toolchain (ctr.cmake) and every unit compiled, whatever the ones
# before it did. The ELF link and relocatable 3dsx packaging report separate results
# in build/redivivus/ctr/link-summary.txt. Either failure fails the command.
set -u
src=build/redivivus/src out=build/redivivus/ctr
mkdir -p "$out"
# The source told what it is on and for (ctr.cmake says why these two).
# Its build defines the software renderer's and the layer's targets only where it finds OpenGL
# and GLU as well as SDL3: two empty libraries and an empty header stand for them (the units that
# would use them are not compiled: skip-units-ctr.txt).
fake="$PWD/$out/fakegl"
mkdir -p "$fake/GL"
: > "$fake/GL/gl.h"; : > "$fake/GL/glu.h"
[ -f "$fake/libGL.a" ] || { arm-none-eabi-ar rcs "$fake/libGL.a"; arm-none-eabi-ar rcs "$fake/libGLU.a"; }
export CC_SKIP_LIST="$PWD/tools/redivivus/skip-units-ctr.txt"
# ccache (issue #206, task 82), where CCACHE_DIR is set (docker.sh mounts the cache): the
# preprocessor mode (CCACHE_NODIRECT=1), which hashes the preprocessed source — every macro
# expansion, every included header's content — and not the source file's text alone. The direct
# mode's manifest can miss a header read only under a condition the manifest did not record;
# the preprocessor mode cannot give a stale object. Slower on a lookup, and a lookup is what a
# cached build is.
[ -n "${CCACHE_DIR:-}" ] && export CCACHE_NODIRECT=1
# What the layer asks of a POSIX system that newlib with libctru has not: ctr-compat's headers,
# after the toolchain's own (a header it has is its own).
compat="$PWD/tools/redivivus/ctr-compat/include"
export CFLAGS="-DD2_OS_LINUX=1 -idirafter $compat" CXXFLAGS="-DD2_OS_LINUX=1 -fpermissive -idirafter $compat -include ctype.h -fkeep-inline-functions -ffunction-sections -fdata-sections"
# RED_PROF=1 (issue #206, task 21): the function-profiling hooks in ctr-compat/compat.c, compiled
# in behind -DRED_PROF. The units to instrument are chosen by RED_UNITS and RED_UNIT_FLAGS
# (cc-skip.sh), which docker.sh passes through; compat.c itself is never instrumented (it is C,
# and cc-skip.sh launches only the C++ compiler), so the hooks cannot recurse.
[ "${RED_PROF:-}" = 1 ] && CFLAGS="$CFLAGS -DRED_PROF"
# (-fkeep-inline-functions: the source defines some functions "inline" in one unit and calls them
# from others, which GCC emits nowhere otherwise. Every inline function is then emitted, the
# unused with the used, each in a section of its own; the link drops the sections nothing
# reaches, and what only they refer to is not asked for.)
export LDFLAGS="-Wl,--gc-sections"
# (No debug records, as the Linux measurements have none: with them the linked game is 477 MB.)
export CC_NO_DEBUG="${CC_NO_DEBUG:-1}"
# The flags are read when the build is first configured: configured anew when they are others.
flags="$CFLAGS|$CXXFLAGS|$LDFLAGS"
[ "$(cat "$out/flags.txt" 2>/dev/null)" = "$flags" ] || { rm -rf "$out/b/CMakeCache.txt" "$out/b/CMakeFiles"; echo "$flags" > "$out/flags.txt"; }
# (ctype.h: glibc's headers bring isspace and the like to units that never ask for them; newlib's do not.)
# The build's name and version, as the log's first lines say them (compat.c): the AOT build's
# name with "-red" for its "-aot...". Written anew only when it is another, so that a build of
# the same commit compiles nothing.
mkdir -p "$out/gen"
printf '#define RED_BUILD_ID "%s-red"\n#define RED_VERSION "%s"\n' "${D2_BUILD_ID:-unversioned}" "${D2_VERSION:-0.0.0-dev}" > "$out/gen/red-build.h.new"
cmp -s "$out/gen/red-build.h.new" "$out/gen/red-build.h" 2>/dev/null && rm "$out/gen/red-build.h.new" || mv "$out/gen/red-build.h.new" "$out/gen/red-build.h"
# The same for the port's problem reports (src/app/ctr_report.cpp), with where they are sent:
# D2_REPORT_DSN, or packaging/cia/report.dsn where that is not set, as the AOT build's makefile
# has it. Never printed.
dsn="${D2_REPORT_DSN-$(tr -d '\r\n' < packaging/cia/report.dsn 2>/dev/null)}"
printf '#define D2_BUILD_ID "%s-red"\n#define D2_VERSION "%s"\n#define D2_REPORT_DSN "%s"\n' "${D2_BUILD_ID:-unversioned}" "${D2_VERSION:-0.0.0-dev}" "$dsn" > "$out/gen/red-report.h.new"
cmp -s "$out/gen/red-report.h.new" "$out/gen/red-report.h" 2>/dev/null && rm "$out/gen/red-report.h.new" || mv "$out/gen/red-report.h.new" "$out/gen/red-report.h"
# zlib for the port's reports. The game has a zlib of its own inside Storm, in a namespace, but
# for two tables it leaves with their plain names, which the toolchain's zlib has too: a copy
# of the toolchain's with those two named otherwise is what is linked.
[ -f "$out/gen/libz-port.a" ] || arm-none-eabi-objcopy --redefine-sym _length_code=port_z_length_code \
    --redefine-sym _dist_code=port_z_dist_code "$DEVKITPRO/portlibs/3ds/lib/libz.a" "$out/gen/libz-port.a"
cmake -S "$src" -B "$out/b" -G Ninja -DCMAKE_TOOLCHAIN_FILE="$PWD/tools/redivivus/ctr.cmake" \
    -DSDL3_DIR=/opt/ctr-sdl3/lib/cmake/SDL3 -DREDIVIVUS_OPENGL=OFF \
    -DOPENGL_gl_LIBRARY="$fake/libGL.a" -DOPENGL_glu_LIBRARY="$fake/libGLU.a" -DOPENGL_INCLUDE_DIR="$fake" \
    -DCMAKE_PROJECT_Redivivus_INCLUDE="$PWD/tools/redivivus/ctr-project.cmake" > "$out/configure.txt" 2>&1
code=$?
tail -4 "$out/configure.txt"
[ $code = 0 ] || { echo "redivivus-ctr: the configure step failed ($out/configure.txt)"; grep -n "CMake Error" -A6 "$out/configure.txt" | head -30; exit 1; }
# Every object of the game, the software renderer and the layer (the targets that hold them).
targets=""
for t in d2_modern_opengl_objs d2_modern_objs d2_uni_objs d2_win32posix_kernel d2_win32posix d2_modern_link_deps d2_modern_media; do
    ninja -C "$out/b" -t targets all 2>/dev/null | grep -q "^$t:" && targets="$targets $t"
done
echo "targets:$targets"
ninja -C "$out/b" -k 0 -j "${JOBS:-6}" $targets > "$out/build.txt" 2>&1
code=$?
{
    echo "the game's units with devkitARM: ninja's status $code"
    echo "units compiled: $(find "$out/b" -name '*.o' | wc -l)"
    echo "units that failed: $(grep -c '^FAILED: .*\.o' "$out/build.txt")"
    echo
    echo "the units that failed, by module:"
    grep '^FAILED: .*\.o' "$out/build.txt" | sed 's|.*/Source/||; s|.*/3rdparty/|3rdparty/|; s|.*/Redivivus/|Redivivus/|' | cut -d/ -f1-2 | sort | uniq -c | sort -rn | head -30
    echo
    echo "headers not found (how many units ask for each):"
    grep -h 'fatal error: .*No such file' "$out/build.txt" | sed 's/.*fatal error: //; s/: No such file.*//' | sort | uniq -c | sort -rn | head -40
    echo
    echo "the other errors, by their text:"
    grep -h ' error: ' "$out/build.txt" | grep -v 'No such file' | sed 's/^[^ ]*: error: //; s/[0-9][0-9]*/N/g' | cut -c1-120 | sort | uniq -c | sort -rn | head -50
} > "$out/summary.txt"
head -70 "$out/summary.txt"
# The game linked (d2_modern, as an ELF: a .3dsx is made of it once it links). What the link
# does not find says what a 3DS has not that the game's code or the layer calls.
[ $code = 0 ] || exit 0
# The port's table of the game's variables (src/red/red_globals.txt: a Game.exe address and the
# source's name for what is there). The names are looked up in the linked game and the game is
# linked again with their addresses in the table; the table's size does not change with what
# is in it, so the second link puts everything where the first did, which is checked.
red_table() {   # <nm's output, or nothing> -> gen/red_globals_table.inc; says how many names were not found
    awk -v nmfile="$1" '
        BEGIN { if (nmfile != "") while ((getline line < nmfile) > 0) { a = substr(line, 1, 8); n = substr(line, 12); if (n in at) twice[n] = 1; at[n] = a } }
        /^[ \t]*(#|$)/ { next }
        { name = $4; for (i = 5; i <= NF; i++) name = name " " $i
          addr = (name in at) && !(name in twice) ? at[name] : "0"
          if (nmfile != "" && addr == "0") { missing++; print "red_globals.txt: " name ((name in twice) ? ": more than one of that name" : ": not in the linked game") > "/dev/stderr" }
          printf "    {0x%su, %s, %s, 0x%su},   // %s\n", $1, $2, $3, addr, name }
        END { exit missing > 0 ? 3 : 0 }' "$PWD/src/red/red_globals.txt" > "$out/gen/red_globals_table.inc.new"
    local rc=$?
    cmp -s "$out/gen/red_globals_table.inc.new" "$out/gen/red_globals_table.inc" 2>/dev/null && rm "$out/gen/red_globals_table.inc.new" || mv "$out/gen/red_globals_table.inc.new" "$out/gen/red_globals_table.inc"
    return $rc
}
[ -f "$out/gen/red_globals_table.inc" ] || red_table ""
pcode=0
rm -f "$out/b/diablo2.3dsx" "$out/3dsx.txt"
ninja -C "$out/b" -j "${JOBS:-6}" d2_modern > "$out/link.txt" 2>&1
lcode=$?   # taken at once: after the ELF check below it would be the check's status, not the link's
if [ -f "$out/b/diablo2.elf" ]; then
    for pass in 1 2 3; do
        arm-none-eabi-nm -C "$out/b/diablo2.elf" > "$out/gen/nm.txt"
        cp "$out/gen/red_globals_table.inc" "$out/gen/red_globals_table.before" 2>/dev/null || true
        red_table "$out/gen/nm.txt" 2> "$out/red-globals.txt" || true
        cmp -s "$out/gen/red_globals_table.inc" "$out/gen/red_globals_table.before" && break
        [ $pass -lt 3 ] || { echo "redivivus-ctr: the table of the game's variables does not settle: a link moves what it names" >> "$out/red-globals.txt"; break; }
        ninja -C "$out/b" -j "${JOBS:-6}" d2_modern >> "$out/link.txt" 2>&1
        lcode=$?
        [ $lcode = 0 ] || break   # a failed re-link leaves the ELF of the pass before: no more passes
    done
    echo "the port's table of the game's variables: $(grep -c '^    {' "$out/gen/red_globals_table.inc") named, $(grep -c ', 0x0u},' "$out/gen/red_globals_table.inc") not found (pass $pass)"; cat "$out/red-globals.txt"
fi
{
    echo
    echo "the game linked with devkitARM: ninja's status $lcode"
    echo "undefined references: $(grep -c 'undefined reference to' "$out/link.txt") (distinct: $(grep -o "undefined reference to \`[^']*'" "$out/link.txt" | sort -u | wc -l))"
    grep -o "undefined reference to \`[^']*'" "$out/link.txt" | sed "s/undefined reference to \`//; s/'\$//" | sort | uniq -c | sort -rn | head -80
    echo
    echo "the link's other complaints:"
    grep -v 'undefined reference to\|^\[\|more undefined references' "$out/link.txt" | grep -i 'error\|cannot find\|multiple definition\|region\|overflow' | cut -c1-200 | sort | uniq -c | sort -rn | head -20
    if [ "$lcode" != 0 ] || [ ! -s "$out/b/diablo2.elf" ]; then
        echo "RESULT red ELF FAIL"
        echo "RESULT red 3dsx SKIP"
        [ "$lcode" != 0 ] || lcode=1
    else
        arm-none-eabi-size "$out/b/diablo2.elf"
        echo "RESULT red ELF PASS"
        if 3dsxtool "$out/b/diablo2.elf" "$out/b/diablo2.3dsx" > "$out/3dsx.txt" 2>&1 &&
           [ -s "$out/b/diablo2.3dsx" ]; then
            echo "RESULT red 3dsx PASS ($(wc -c < "$out/b/diablo2.3dsx") bytes)"
        else
            rm -f "$out/b/diablo2.3dsx"
            echo "RESULT red 3dsx FAIL ($(head -1 "$out/3dsx.txt"))"
            pcode=1
        fi
    fi
} > "$out/link-summary.txt"
cat "$out/link-summary.txt"
[ "$lcode" = 0 ] || exit "$lcode"
exit "$pcode"
