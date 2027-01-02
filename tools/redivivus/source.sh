#!/bin/sh
# Redivivus' source as the red build compiles it (issue #206): the submodule at its pin, copied
# into build/redivivus/src, with this repository's patches applied on top
# (tools/redivivus/patches/*.patch, in their names' order). The submodule itself is never
# changed, and nothing of it is kept in the repository but the patches' own lines.
#
#   tools/redivivus/source.sh           makes build/redivivus/src (again only when the pin or a
#                                       patch has changed)
#   tools/redivivus/source.sh diff      what build/redivivus/src differs by from the pin now, as
#                                       a patch on stdout: how a patch is written (edit the copy,
#                                       take the diff, save it as patches/NNNN-what.patch)
#   tools/redivivus/source.sh diff --since NNNN
#                                       what the copy differs by from the state after patch NNNN
#                                       (the pin with the patches up to and including NNNN
#                                       applied): the beginning of the next patch, so an
#                                       incremental change is diffed against the tree it will
#                                       sit on and applies at offset 0
#   tools/redivivus/source.sh fresh     the copy made again whatever its state (edits in it lost)
#
# Run on the host (it needs the submodule's git), by scripts/docker.sh before the steps that
# build from the copy.
set -eu
cd "$(dirname "$0")/../.."
sub=third_party/redivivus src=build/redivivus/src patches=tools/redivivus/patches
[ -d "$sub/Source" ] || { echo "source.sh: no $sub (git submodule update --init $sub)" >&2; exit 1; }
pin="$(git -C "$sub" rev-parse HEAD)"
if [ "${1:-}" = diff ]; then
    [ -d "$src" ] || { echo "source.sh: no $src yet" >&2; exit 1; }
    if [ "${2:-}" = "--since" ]; then
        [ -n "${3:-}" ] || { echo "source.sh: diff --since needs a patch's name (NNNN or NNNN-what)" >&2; exit 1; }
        since="${3%.patch}"
        # The comparison tree: the pin with the patches up to and including the named one
        # applied, under build/ and removed after. A temporary git repo whose HEAD is that
        # tree, so the diff is taken the same way as the plain diff below, against the state
        # the next patch will sit on rather than against the bare pin.
        cmp="$src.since.$$"
        rm -rf "$cmp"
        mkdir -p "$cmp"
        git -C "$sub" archive "$pin" | tar -x -C "$cmp"
        found=
        for p in "$patches"/*.patch; do
            [ -f "$p" ] || continue
            patch -p1 -s -d "$cmp" < "$p" || { echo "source.sh: $p does not apply to $sub at ${pin%${pin#????????????}}" >&2; rm -rf "$cmp"; exit 1; }
            case "$(basename "$p" .patch)" in
                "$since"|"$since"-*) found=1; break ;;
            esac
        done
        [ -n "$found" ] || { echo "source.sh: no patch named $since in $patches" >&2; rm -rf "$cmp"; exit 1; }
        find "$cmp" -name '*.orig' -delete
        git -C "$cmp" init -q
        git -C "$cmp" add -A
        git -C "$cmp" -c user.email=source.sh@localhost -c user.name=source.sh commit -qm "state after $since"
        git -C "$cmp" --work-tree="$PWD/$src" diff --no-color HEAD -- . ':(exclude).source-stamp'
        rm -rf "$cmp"
        exit 0
    fi
    # (The copy has no .git of its own: the submodule's, with the copy as its work tree.)
    git -C "$sub" --work-tree="$PWD/$src" diff --no-color HEAD -- . ':(exclude).source-stamp'
    exit 0
fi
key="$pin $(cat "$patches"/*.patch 2>/dev/null | shasum -a 256 | cut -d' ' -f1)"
if [ "${1:-}" != fresh ] && [ -f "$src/.source-stamp" ] && [ "$(cat "$src/.source-stamp")" = "$key" ]; then
    exit 0
fi
# The copy made anew: extracted to a temporary tree beside the old one, then synced over it so
# that a file whose content did not change keeps its old time (ninja then compiles only what a
# patch really touched, not every unit because every file is new). The stamp goes into the
# temporary tree so it is synced like any other file.
tmp="$src.tmp.$$"
rm -rf "$tmp"
mkdir -p "$tmp"
git -C "$sub" archive "$pin" | tar -x -C "$tmp"
for p in "$patches"/*.patch; do
    [ -f "$p" ] || continue
    patch -p1 -s -d "$tmp" < "$p" || { echo "source.sh: $p does not apply to $sub at ${pin%${pin#????????????}}" >&2; rm -rf "$tmp"; exit 1; }
    echo "source.sh: applied $(basename "$p")"
done
# (patch's leftovers would show in a diff as changes.)
find "$tmp" -name '*.orig' -delete
echo "$key" > "$tmp/.source-stamp"
if [ -d "$src" ]; then
    # Sync the new tree over the old: copy a file only where its content differs, and remove
    # what the new tree does not have. Unchanged files keep their old mtime.
    (cd "$tmp" && find . -type f) | while read -r f; do
        if [ -f "$src/$f" ] && cmp -s "$tmp/$f" "$src/$f"; then
            : # same content: the old file stays, with its old time
        else
            mkdir -p "$src/$(dirname "$f")"
            cp "$tmp/$f" "$src/$f"
        fi
    done
    (cd "$src" && find . -type f) | while read -r f; do
        [ -f "$tmp/$f" ] || rm -f "$src/$f"
    done
    rm -rf "$tmp"
else
    mv "$tmp" "$src"
fi
echo "source.sh: $src is $sub at ${pin%${pin#????????????}} with $(ls "$patches"/*.patch 2>/dev/null | wc -l | tr -d ' ') patches"
