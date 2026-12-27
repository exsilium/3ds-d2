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
    # (The copy has no .git of its own: the submodule's, with the copy as its work tree.)
    git -C "$sub" --work-tree="$PWD/$src" diff --no-color HEAD -- . ':(exclude).source-stamp'
    exit 0
fi
key="$pin $(cat "$patches"/*.patch 2>/dev/null | shasum -a 256 | cut -d' ' -f1)"
if [ "${1:-}" != fresh ] && [ -f "$src/.source-stamp" ] && [ "$(cat "$src/.source-stamp")" = "$key" ]; then
    exit 0
fi
rm -rf "$src"
mkdir -p "$src"
git -C "$sub" archive "$pin" | tar -x -C "$src"
for p in "$patches"/*.patch; do
    [ -f "$p" ] || continue
    patch -p1 -s -d "$src" < "$p" || { echo "source.sh: $p does not apply to $sub at ${pin%${pin#????????????}}" >&2; exit 1; }
    echo "source.sh: applied $(basename "$p")"
done
# (patch's leftovers would show in a diff as changes.)
find "$src" -name '*.orig' -delete
echo "$key" > "$src/.source-stamp"
echo "source.sh: $src is $sub at ${pin%${pin#????????????}} with $(ls "$patches"/*.patch 2>/dev/null | wc -l | tr -d ' ') patches"
