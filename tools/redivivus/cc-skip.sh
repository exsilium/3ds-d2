#!/bin/sh
# A compiler launcher for the Redivivus measurements (issue #206; CMAKE_CXX_COMPILER_LAUNCHER in
# arm32-linux.cmake): a unit named in the list (tools/redivivus/skip-units.txt, or CC_SKIP_LIST's
# file: a path's end a line, or a folder's with its "/"; "#" a note) is compiled as an empty one, and every other unit as it is. For units that are not
# part of what is measured and that the build would otherwise stop at before reaching the rest.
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
