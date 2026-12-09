#!/usr/bin/env bash
# A release's files added to it, and how to install under its notes (.github/workflows/release.yml):
#
#   scripts/release-attach.sh <tag> <folder with 3ds-d2-<tag>.cia, .cia.txt and .elf>
#
# A QR code of the CIA's address is made (qrencode) and added with the files; a file of the same name
# already on the release is replaced. The release's notes are kept as they are, and a block is put
# under them: the QR code, how to install, the CIA's SHA-256. Run again, the block is replaced, not
# added a second time. Needs gh logged in (GH_TOKEN) and GITHUB_REPOSITORY, or a clone of it.
set -euo pipefail
tag="${1:?release-attach.sh <tag> <folder>}"
dir="${2:?release-attach.sh <tag> <folder>}"
repo="${GITHUB_REPOSITORY:-$(gh repo view --json nameWithOwner --jq .nameWithOwner)}"
cia="$dir/3ds-d2-$tag.cia"
for f in "$cia" "$cia.txt" "$dir/3ds-d2-$tag.elf"; do [ -f "$f" ] || { echo "release-attach.sh: no $f" >&2; exit 1; }; done
base="https://github.com/$repo/releases/download/$tag"
qr="$dir/3ds-d2-$tag-qr.png"
qrencode -l M -s 8 -o "$qr" "$base/3ds-d2-$tag.cia"
gh release upload "$tag" --repo "$repo" --clobber "$cia" "$cia.txt" "$dir/3ds-d2-$tag.elf" "$qr"

sha="$(sed -n 's/^sha256: //p' "$cia.txt")"
version="$(sed -n 's/^version: \([^ ]*\).*/\1/p' "$cia.txt")"
gh release view "$tag" --repo "$repo" --json body --jq .body > "$dir/notes-before.md"
python3 -I - "$dir/notes-before.md" "$dir/notes.md" <<PY
import re, sys
before = open(sys.argv[1], encoding="utf-8").read().replace("\r\n", "\n")
begin, end = "<!-- 3ds-d2 install: written by the release workflow -->", "<!-- /3ds-d2 install -->"
before = re.sub(re.escape(begin) + r".*?" + re.escape(end) + r"\n?", "", before, flags=re.S).rstrip("\n")
block = begin + """
## Install

\`3ds-d2-$tag.cia\` is version $version, the AOT build. It reads the game's files from \`sdmc:/3ds/3ds-d2/game/\`: none are inside it.

In FBI: Remote Install, Scan QR Code.

![QR code of 3ds-d2-$tag.cia]($base/3ds-d2-$tag-qr.png)

SHA-256: \`$sha\`

\`3ds-d2-$tag.elf\` is this CIA's program with its symbols, for reading a crash.
""" + end + "\n"
open(sys.argv[2], "w", encoding="utf-8").write((before + "\n\n" if before else "") + block)
PY
gh release edit "$tag" --repo "$repo" --notes-file "$dir/notes.md" > /dev/null
echo "### Release \`$tag\`"
echo
echo "\`3ds-d2-$tag.cia\`, version $version, $(du -h "$cia" | cut -f1), SHA-256 \`$sha\`"
