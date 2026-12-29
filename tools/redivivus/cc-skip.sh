#!/bin/sh
# A compiler launcher for the Redivivus measurements (issue #206; CMAKE_CXX_COMPILER_LAUNCHER in
# arm32-linux.cmake): a unit named in the list (tools/redivivus/skip-units.txt, or CC_SKIP_LIST's
# file: a path's end a line, or a folder's with its "/"; "#" a note) is compiled as an empty one, and every other unit as it is. For units that are not
# part of what is measured and that the build would otherwise stop at before reaching the rest.
# CC_NO_DEBUG=1 (arm32-build.sh's default): "-g" is left out of every command. Redivivus' build
# has it on every unit, and the debug records of one build of the whole game are several GB,
# which filled the disk these builds are made on. A size or a run needs none of them.
if [ "${CC_NO_DEBUG:-}" = 1 ]; then
    n=$#; i=0
    while [ $i -lt $n ]; do
        cur="$1"; shift; i=$((i + 1))
        [ "$cur" = "-g" ] || set -- "$@" "$cur"
    done
fi
# A unit named in noinline-units.txt is compiled with -fno-inline where the build is clang's and
# optimised: clang has no way but that to emit a function the source defines "inline" in one
# unit and calls from others (GCC has -fkeep-inline-functions).
case "$1 $*" in *clang*" -O"[2s]*)
    noinl="$(dirname "$0")/noinline-units.txt"
    for a in "$@"; do
        case "$a" in *.cpp)
            while read -r end note; do
                case "$end" in ''|'#'*) continue ;; esac
                case "$a" in *"$end"*) set -- "$@" -fno-inline; break ;; esac
            done < "$noinl" ;;
        esac
    done ;;
esac
# RED_UNITS (a test): the units whose path matches it are compiled with
# RED_UNIT_FLAGS added, -O0 for one: a fault is then found in a part of the game built without
# its inlining. (Their objects are to be removed first: the build does not know the flags changed.)
# RED_UNITS is a list of shell glob patterns separated by spaces (dash, which /bin/sh is in the
# build image, does not take a | in a case pattern from a variable, so each pattern is tried in
# turn): RED_UNITS='*D2CMP* *D2gfx*' instruments both modules.
if [ -n "${RED_UNITS:-}" ] && [ -n "${RED_UNIT_FLAGS:-}" ]; then
    for a in "$@"; do
        case "$a" in *.cpp|*.c)
            for pat in $RED_UNITS; do
                case "$a" in $pat) set -- "$@" $RED_UNIT_FLAGS; break 2 ;; esac
            done
            ;;
        esac
    done
fi
skip="${CC_SKIP_LIST:-$(dirname "$0")/skip-units.txt}"
# ...and a unit named in gcc-units.txt is compiled by the cross GCC whatever the build's compiler
# is (the same ABI, the same object format): clang's own options are left out of its command.
gccs="$(dirname "$0")/gcc-units.txt"
case "$1" in *clang*)
    for a in "$@"; do
        case "$a" in *.cpp|*.c)
            while read -r end note; do
                case "$end" in ''|'#'*) continue ;; esac
                case "$a" in *"$end")
                    echo "cc-skip: $a compiled by GCC ($note)" >&2
                    shift
                    n=$#; i=0
                    while [ $i -lt $n ]; do
                        cur="$1"; shift; i=$((i + 1))
                        case "$cur" in
                        --target=*|-fmax-type-align=*|-fpascal-strings|-Wno-writable-strings|-ferror-limit=*|-Wshorten-64-to-32) ;;
                        *) set -- "$@" "$cur" ;;
                        esac
                    done
                    exec arm-linux-gnueabihf-g++ -fpermissive -U_TIME_BITS -D_FILE_OFFSET_BITS=64 "$@" ;;
                esac
            done < "$gccs" ;;
        esac
    done ;;
esac
for a in "$@"; do
    case "$a" in
    *.cpp|*.c)
        while read -r end note; do
            case "$end" in ''|'#'*) continue ;; esac
            case "$a" in *"$end"*)
                echo "cc-skip: $a compiled as an empty unit ($note)" >&2
                empty="${TMPDIR:-/tmp}/cc-skip-empty.cpp"; : > "$empty"
                n=$#; i=0
                while [ $i -lt $n ]; do
                    cur="$1"; shift; i=$((i + 1))
                    [ "$cur" = "$a" ] && cur="$empty"
                    set -- "$@" "$cur"
                done
                exec "$@" ;;
            esac
        done < "$skip" ;;
    esac
done
exec "$@"
