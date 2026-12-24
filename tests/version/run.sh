#!/bin/sh
# scripts/version.sh against the tags a commit may carry (the v0.6.0 release: its commit had the
# dev pre-release's tag beside its own, the script read the one `git describe` names, and the
# release's run stopped at its check).
#
#   sh tests/version/run.sh
#
# A repository of its own in a temporary folder, with this one's scripts/version.sh and the version
# line of scripts/package-cia.sh; no game files, no container. A release build is a commit tagged
# v<version> with nothing uncommitted, whatever other tags are on it; everything else is -dev.
set -eu
here="$(cd "$(dirname "$0")/../.." && pwd)"
version="$(sed -n 's/^version=\([0-9.]*\).*/\1/p' "$here/scripts/package-cia.sh")"
[ -n "$version" ] || { echo "FAIL no version= in scripts/package-cia.sh"; exit 1; }
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/scripts"
cp "$here/scripts/version.sh" "$tmp/scripts/version.sh"
grep '^version=' "$here/scripts/package-cia.sh" > "$tmp/scripts/package-cia.sh"
git -C "$tmp" init -q
# (A name for the commit and for the annotated tag below, in this repository alone: a CI runner has
# none, and git refuses both without one.)
git -C "$tmp" config user.name test
git -C "$tmp" config user.email test@example.invalid
git -C "$tmp" add -A
git -C "$tmp" commit -q -m first

failed=0
check() { # <what> <wanted>
    got="$(sh "$tmp/scripts/version.sh")"
    if [ "$got" = "$2" ]; then echo "ok   $1: $got"; else echo "FAIL $1: $got, wanted $2"; failed=1; fi
}
check "no tag" "$version-dev"
git -C "$tmp" tag dev
check "the dev tag alone" "$version-dev"
git -C "$tmp" tag "v$version"
check "the release's tag beside dev" "$version"
git -C "$tmp" tag "ci-something"
git -C "$tmp" tag -a "zz-annotated" -m "an annotated tag, which git describe prefers"
check "the release's tag among four" "$version"
git -C "$tmp" tag -d dev ci-something zz-annotated > /dev/null
check "the release's tag alone" "$version"
echo changed > "$tmp/changed.txt"
check "the release's tag, a file not committed" "$version-dev"
rm "$tmp/changed.txt"
git -C "$tmp" tag -d "v$version" > /dev/null
git -C "$tmp" tag "v9.9.9"
check "another version's tag" "$version-dev"
[ "$failed" = 0 ] && echo "RESULT version PASS" || { echo "RESULT version FAIL"; exit 1; }
