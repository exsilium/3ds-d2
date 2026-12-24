#!/bin/bash
# The console's package of a named commit, built beside this checkout and not in it (#195):
#   tools/lab/scripts/package-at.sh <commit> <out-dir>
# The commit is checked out in a clone of this repository made beside it (build/lab/agent/checkouts/
# <commit>: a local clone, its objects shared with this one's, nothing fetched for it), with the
# submodules a build needs, and scripts/docker.sh package-cia is run there with this checkout's
# game files. This checkout is not touched: its branch, its changes and the lab's own scripts, which
# are the ones that then run the session, stay as they are.
# (A clone and not a worktree: the build runs in a container that sees the folder alone, and a
# worktree's submodules keep their repositories outside it, in this checkout's .git.)
# In <out-dir>: package.txt (what the build said) and package-cia.txt (the package's path, one line).
# A commit built before is not built again: its package is there. The two used last are kept.
set -euo pipefail
cd "$(dirname "$0")/../../.."
ROOT="$PWD"
commit="${1:-}" out="${2:-}"
[[ "$commit" =~ ^[0-9a-f]{7,40}$ ]] && [ -n "$out" ] || { echo "package-at.sh <commit's hash> <out-dir>" >&2; exit 2; }
[ -f dist/game/Game.exe ] || { echo "package-at.sh: no game files in dist/game" >&2; exit 2; }
mkdir -p "$out"
out="$(cd "$out" && pwd)"
exec > "$out/package.txt" 2>&1

git cat-file -e "$commit^{commit}" 2>/dev/null || git fetch --quiet origin
full="$(git rev-parse --verify "$commit^{commit}")" || { echo "package-at.sh: no commit $commit here or at origin"; exit 3; }
wt="build/lab/agent/checkouts/${full:0:12}"
echo "package-at.sh: commit $full in $wt"
if [ ! -d "$wt/.git" ]; then
  rm -rf "$wt"
  mkdir -p "$(dirname "$wt")"
  git clone --quiet --local --no-checkout "$ROOT" "$wt"
fi
git -C "$wt" checkout --quiet --detach "$full"
[ "$(git -C "$wt" rev-parse HEAD)" = "$full" ] || { echo "package-at.sh: $wt is not at $full"; exit 3; }
# The submodules a build reads, each from this checkout's own copy where it has one (nothing, or
# little, is fetched); kolbot and D2BS are the lab's and stay out, as .gitmodules has them.
git -C "$wt" config -f .gitmodules --get-regexp '^submodule\..*\.path$' | while read -r key sub; do
  name="${key#submodule.}"; name="${name%.path}"
  [ "$(git -C "$wt" config -f .gitmodules "submodule.$name.update" || true)" = none ] && continue
  if [ -d "$ROOT/.git/modules/$name" ]; then
    # (--dissociate: its objects copied in, not pointed at where the container cannot see.)
    git -C "$wt" submodule update --init --reference "$ROOT/.git/modules/$name" --dissociate "$sub"
  else
    git -C "$wt" submodule update --init "$sub"
  fi
done

# One built already for this commit is the commit's package.
cia="$(ls -t "$wt"/dist/cia/*aot*.cia 2>/dev/null | head -1 || true)"
if [ -z "$cia" ]; then
  echo "package-at.sh: building (an hour and more where nothing of it is built yet)"
  ( cd "$wt" && D2_CIA_CPU=aot D2_AOT_BUILD=1 scripts/docker.sh package-cia "$ROOT/dist/game" )
  cia="$(ls -t "$wt"/dist/cia/*aot*.cia 2>/dev/null | head -1 || true)"
fi
[ -n "$cia" ] || { echo "package-at.sh: the build left no package in $wt/dist/cia"; exit 4; }
touch "$wt/.lab-used"

# The two used last are kept; one is a few GB once built.
ls -dt build/lab/agent/checkouts/*/.lab-used 2>/dev/null | tail -n +3 | while read -r used; do
  old="$(dirname "$used")"
  echo "package-at.sh: letting go of $old"
  rm -rf "$old"
done

echo "package-at.sh: $ROOT/$cia"
echo "$ROOT/$cia" > "$out/package-cia.txt"
