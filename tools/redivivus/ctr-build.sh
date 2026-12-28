#!/bin/sh
# In the redivivus-ctr image (scripts/docker.sh redivivus-ctr, issue #206): Redivivus' whole game
# configured with the 3DS's own toolchain (ctr.cmake) and every unit compiled, whatever the ones
# before it did. Nothing is linked: what does not compile says what the layer under the game asks
# for that a 3DS has not. Leaves build/redivivus/ctr: configure.txt, build.txt, summary.txt.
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
# What the layer asks of a POSIX system that newlib with libctru has not: ctr-compat's headers,
# after the toolchain's own (a header it has is its own).
compat="$PWD/tools/redivivus/ctr-compat/include"
export CFLAGS="-DD2_OS_LINUX=1 -idirafter $compat" CXXFLAGS="-DD2_OS_LINUX=1 -fpermissive -idirafter $compat -include ctype.h -fkeep-inline-functions -ffunction-sections -fdata-sections"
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
ninja -C "$out/b" -j "${JOBS:-6}" d2_modern > "$out/link.txt" 2>&1
lcode=$?
{
    echo
    echo "the game linked with devkitARM: ninja's status $lcode"
    echo "undefined references: $(grep -c 'undefined reference to' "$out/link.txt") (distinct: $(grep -o "undefined reference to \`[^']*'" "$out/link.txt" | sort -u | wc -l))"
    grep -o "undefined reference to \`[^']*'" "$out/link.txt" | sed "s/undefined reference to \`//; s/'\$//" | sort | uniq -c | sort -rn | head -80
    echo
    echo "the link's other complaints:"
    grep -v 'undefined reference to\|^\[\|more undefined references' "$out/link.txt" | grep -i 'error\|cannot find\|multiple definition\|region\|overflow' | cut -c1-200 | sort | uniq -c | sort -rn | head -20
    if [ $lcode = 0 ]; then
        arm-none-eabi-size "$out/b/diablo2.elf"
        # A .3dsx is the same program made to load at any address, and its maker takes no
        # address that is not on a 4-byte boundary: the game's packed records hold such.
        3dsxtool "$out/b/diablo2.elf" "$out/b/diablo2.3dsx" > "$out/3dsx.txt" 2>&1 && echo "a .3dsx: $(ls -la "$out/b/diablo2.3dsx" | awk '{print $5}') bytes" || echo "no .3dsx: $(head -1 "$out/3dsx.txt")"
    fi
} > "$out/link-summary.txt"
cat "$out/link-summary.txt"
