#!/usr/bin/env bash
# A release's tag checked before its files are built (.github/workflows/release.yml):
#
#   scripts/release-check.sh <tag>      prints tag=, version= and rehearsal= lines (a workflow's outputs)
#
# The tag is v<version>, the version scripts/package-cia.sh's; it is at HEAD, which is on master; and
# scripts/version.sh gives that version here, without "-dev" (the app's problem reports go by it).
# With no tag: a rehearsal, from wherever HEAD is, for the draft release ci-release-rehearsal.
set -euo pipefail
cd "$(dirname "$0")/.."
# No committed file carries a machine's path or a person's name in one (proposal 139, issue #206):
# the same check CI's tests job runs, here before a release's files are built. Its output goes to
# stderr: this script's stdout is the workflow's outputs (the tag=, version=, rehearsal= lines).
sh tests/paths/run.sh >&2
tag="${1:-}"
version="$(sed -n 's/^version=\([0-9.]*\).*/\1/p' scripts/package-cia.sh)"
[ -n "$version" ] || { echo "release-check.sh: no version= in scripts/package-cia.sh" >&2; exit 1; }
if [ -z "$tag" ]; then
    echo "tag=ci-release-rehearsal"
    echo "version=$(sh scripts/version.sh)"
    echo "rehearsal=true"
    exit 0
fi
fail() { echo "release-check.sh: $*" >&2; exit 1; }
[ "$tag" = "v$version" ] || fail "the release's tag is $tag, and scripts/package-cia.sh's version is $version (the tag would be v$version)"
[ "$(git rev-parse -q --verify "refs/tags/$tag^{commit}" || true)" = "$(git rev-parse HEAD)" ] || fail "the tag $tag is not at the commit being built"
git merge-base --is-ancestor HEAD "${RELEASE_BRANCH:-origin/master}" || fail "the tag $tag is not on ${RELEASE_BRANCH:-origin/master}"
built="$(sh scripts/version.sh)"
[ "$built" = "$version" ] || fail "a build here would report as $built, not $version (scripts/version.sh)"
echo "tag=$tag"
echo "version=$version"
echo "rehearsal=false"
