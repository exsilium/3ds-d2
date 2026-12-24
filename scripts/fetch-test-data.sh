#!/usr/bin/env bash
# The test data the game lanes need (issue #25), for a GitHub Actions run or a fresh clone:
#
#   S3_BASE=<url> [S3_SECRET=<word>] scripts/fetch-test-data.sh
#
# - the test saves, public: <S3_BASE>/{BeforeCh1End,DuringCh2Mid,BeforeCh2End,DuringCh4Mid,BeforeCh4End,DuringCh5Mid}.zip into dist/save/<name>/;
# - with S3_SECRET, the game's files: <S3_BASE>/dist-game-<S3_SECRET>.zip into dist/game/.
#
# What is already there is left alone. The game archive's name is its access token: nothing here prints
# a URL (no set -x, no curl -v), the archive is removed once unpacked, and its files stay under dist/,
# which is not in version control, and go into no cache, artifact or log (docs/build-and-run.md).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
: "${S3_BASE:?fetch-test-data.sh: S3_BASE is not set (the repository variable; a URL with no slash at its end)}"
dest="${FETCH_DEST:-$ROOT/dist}"
mkdir -p "$dest/save"

# <archive> <folder> [<only this top folder>]: unpacked with either kind of path separator (the saves'
# archives were made on Windows), nothing outside the folder, no __MACOSX.
unpack() {
    python3 -I - "$1" "$2" "${3:-}" <<'PY'
import os, sys, zipfile
archive, folder, only = sys.argv[1:4]
root = os.path.realpath(folder)
with zipfile.ZipFile(archive) as z:
    for info in z.infolist():
        name = info.filename.replace("\\", "/")
        parts = [p for p in name.split("/") if p not in ("", ".")]
        if not parts or ".." in parts or parts[0] == "__MACOSX" or (only and parts[0] != only):
            continue
        path = os.path.realpath(os.path.join(root, *parts))
        if not path.startswith(root + os.sep):
            continue
        if name.endswith("/"):
            os.makedirs(path, exist_ok=True)
            continue
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with z.open(info) as src, open(path, "wb") as out:
            while True:
                block = src.read(1 << 20)
                if not block:
                    break
                out.write(block)
PY
}

for save in BeforeCh1End DuringCh2Mid BeforeCh2End DuringCh4Mid BeforeCh4End DuringCh5Mid; do
    if [ -f "$dest/save/$save/save/registry.txt" ]; then
        echo "fetch-test-data.sh: dist/save/$save is there"
        continue
    fi
    curl -fsS --retry 3 -o "$dest/save/$save.zip" "$S3_BASE/$save.zip" || { echo "fetch-test-data.sh: $save.zip could not be fetched" >&2; exit 1; }
    unpack "$dest/save/$save.zip" "$dest/save" "$save"
    [ -f "$dest/save/$save/save/registry.txt" ] || { echo "fetch-test-data.sh: $save.zip has no $save/save/registry.txt" >&2; exit 1; }
    echo "fetch-test-data.sh: dist/save/$save fetched"
done

if [ -f "$dest/game/Game.exe" ]; then
    echo "fetch-test-data.sh: dist/game is there"
elif [ -n "${S3_SECRET:-}" ]; then
    tmp="$(mktemp "$dest/.game-XXXXXX")"
    trap 'rm -f "$tmp"' EXIT
    # curl's own error line names no URL; the status alone is said here.
    curl -fsS --retry 3 -o "$tmp" "$S3_BASE/dist-game-$S3_SECRET.zip" || { echo "fetch-test-data.sh: the game archive could not be fetched (S3_SECRET?)" >&2; exit 1; }
    unpack "$tmp" "$dest" game
    rm -f "$tmp"
    [ -f "$dest/game/Game.exe" ] || { echo "fetch-test-data.sh: the game archive has no game/Game.exe" >&2; exit 1; }
    echo "fetch-test-data.sh: dist/game fetched ($(ls "$dest/game" | wc -l | tr -d ' ') files, $(du -sh "$dest/game" | cut -f1))"
else
    echo "fetch-test-data.sh: no S3_SECRET, so no game files (the lanes that need them are not run)"
fi
