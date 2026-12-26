#!/bin/sh
# A compiler launcher for the Redivivus measurements (issue #206; CMAKE_CXX_COMPILER_LAUNCHER in
# arm32-linux.cmake): a unit named in SKIP (tools/redivivus/skip-units.txt: a path's end a line,
# "#" a note) is compiled as an empty one, and every other unit as it is. For units that are not
# part of what is measured and that the build would otherwise stop at before reaching the rest.
skip="$(dirname "$0")/skip-units.txt"
for a in "$@"; do
    case "$a" in
    *.cpp|*.c)
        while read -r end note; do
            case "$end" in ''|'#'*) continue ;; esac
            case "$a" in *"$end")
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
