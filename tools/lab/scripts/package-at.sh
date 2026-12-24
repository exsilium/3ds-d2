#!/bin/bash
# The console's package of a named commit, built beside this checkout and not in it (#195):
#   tools/lab/scripts/package-at.sh <commit> <out-dir>
# The commit is checked out in a worktree of its own (build/lab/agent/worktrees/<commit>), with the
# submodules a build needs, and scripts/docker.sh package-cia is run there with this checkout's
# game files. This checkout is not touched: its branch, its changes and the lab's own scripts, which
# are the ones that then run the session, stay as they are.
# In <out-dir>: package.txt (what the build said) and package-cia.txt (the package's path, one line).
# A commit built before is not built again: its package is there. The two newest worktrees are kept.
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
wt="build/lab/agent/worktrees/${full:0:12}"
echo "package-at.sh: commit $full in $wt"
if [ ! -e "$wt/.git" ]; then
  rm -rf "$wt"
  git worktree prune
  git worktree add --detach "$wt" "$full"
fi
[ "$(git -C "$wt" rev-parse HEAD)" = "$full" ] || { echo "package-at.sh: $wt is not at $full"; exit 3; }
# (The submodules a build reads; kolbot and D2BS are the lab's and stay out, as .gitmodules has them.)
git -C "$wt" submodule update --init

# One built already for this commit is the commit's package.
cia="$(ls -t "$wt"/dist/cia/*aot*.cia 2>/dev/null | head -1 || true)"
if [ -z "$cia" ]; then
  echo "package-at.sh: building (an hour and more where nothing of it is built yet)"
  ( cd "$wt" && D2_CIA_CPU=aot D2_AOT_BUILD=1 scripts/docker.sh package-cia "$ROOT/dist/game" )
  cia="$(ls -t "$wt"/dist/cia/*aot*.cia 2>/dev/null | head -1 || true)"
fi
[ -n "$cia" ] || { echo "package-at.sh: the build left no package in $wt/dist/cia"; exit 4; }
touch "$wt/.lab-used"

# The two used last are kept; a worktree is a few GB once built.
ls -dt build/lab/agent/worktrees/*/.lab-used 2>/dev/null | tail -n +3 | while read -r used; do
  old="$(dirname "$used")"
  echo "package-at.sh: letting go of $old"
  git worktree remove --force "$old" 2>/dev/null || rm -rf "$old"
done
git worktree prune

echo "package-at.sh: $ROOT/$cia"
echo "$ROOT/$cia" > "$out/package-cia.txt"
