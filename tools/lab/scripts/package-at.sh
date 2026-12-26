#!/bin/bash
# The console's package of a named commit, built beside this checkout and not in it (#195):
#   tools/lab/scripts/package-at.sh <commit> <out-dir>
# The commit is checked out in a clone beside this checkout (at-common.sh), and scripts/docker.sh
# package-cia is run there with this checkout's game files. This checkout's own scripts are the
# ones that then run the session.
# In <out-dir>: package.txt (what the build said) and package-cia.txt (the package's path, one line).
# A commit built before is not built again: its package is there. The two used last are kept.
# Nor one the tests' "cia" lane has just built for this commit (tests-at.sh's folder): that
# package is taken.
set -euo pipefail
cd "$(dirname "$0")/../../.."
ROOT="$PWD"
commit="${1:-}" out="${2:-}"
[[ "$commit" =~ ^[0-9a-f]{7,40}$ ]] && [ -n "$out" ] || { echo "package-at.sh <commit's hash> <out-dir>" >&2; exit 2; }
[ -f dist/game/Game.exe ] || { echo "package-at.sh: no game files in dist/game" >&2; exit 2; }
mkdir -p "$out"
out="$(cd "$out" && pwd)"
exec > "$out/package.txt" 2>&1

. "$ROOT/tools/lab/scripts/at-common.sh"
checkout_at "$commit" || { echo "package-at.sh: the commit was not checked out"; exit 3; }

# One built already for this commit is the commit's package.
cia="$(ls -t "$wt"/dist/cia/*aot*.cia 2>/dev/null | head -1 || true)"
tests="$ROOT/build/lab/agent/checkouts/tests/dist/cia"
if [ -z "$cia" ] && [ -f "$tests/.commit-$full" ] && [ -f "$tests/$(cat "$tests/.commit-$full")" ]; then
  echo "package-at.sh: the package the tests' lanes built for this commit: $(cat "$tests/.commit-$full")"
  mkdir -p "$wt/dist/cia"
  cp "$tests/$(cat "$tests/.commit-$full")" "$wt/dist/cia/"
  cia="$(ls -t "$wt"/dist/cia/*aot*.cia 2>/dev/null | head -1 || true)"
fi
if [ -z "$cia" ]; then
  echo "package-at.sh: building (an hour and more where nothing of it is built yet)"
  ( cd "$wt" && D2_CIA_CPU=aot D2_AOT_BUILD=1 scripts/docker.sh package-cia "$ROOT/dist/game" )
  cia="$(ls -t "$wt"/dist/cia/*aot*.cia 2>/dev/null | head -1 || true)"
fi
[ -n "$cia" ] || { echo "package-at.sh: the build left no package in $wt/dist/cia"; exit 4; }
used_at

echo "package-at.sh: $ROOT/$cia"
echo "$ROOT/$cia" > "$out/package-cia.txt"
