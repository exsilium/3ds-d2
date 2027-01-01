#!/usr/bin/env bash
# A portable Azahar for this project only, under build/azahar/<version>/: the release pinned in
# VERSION below — the one place the version is named; scripts/measure-smoothness.sh and the lab's
# agent (tools/lab/src/agent/spec.ts) read it from here — for this host (macOS, Linux, or
# Windows under Git Bash). A user/ folder makes Azahar portable: its settings
# and emulated SD card stay in it, apart from any Azahar installed on the
# machine. Azahar looks for it next to its binary (an AppImage: next to the
# file), and on macOS next to Azahar.app: build/azahar/<version>/<dir>/user/
# there, build/azahar/<version>/azahar.AppImage's user/ on Linux.
# scripts/run-game-azahar.sh uses this copy when it is there.
#
#   scripts/fetch-azahar.sh            fetch (once) and print the binary's path
#
# Each download is checked against packaging/azahar.sha256 when the file
# names it; a download it does not name is recorded there (first fetch).
# The renderer a fresh copy is seeded with is chosen by scripts/azahar-renderer.sh:
# AZAHAR_RENDERER=vulkan|opengl|software says it outright; not set, the default by
# machine — an Intel Mac the software renderer, everything else Vulkan, as before.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
. "$(dirname "${BASH_SOURCE[0]}")/azahar-renderer.sh"
VERSION=2127.1.1
BASE="https://github.com/azahar-emu/azahar/releases/download/$VERSION"
DEST="$ROOT/build/azahar/$VERSION"
SUMS="$ROOT/packaging/azahar.sha256"
die() { echo "fetch-azahar.sh: $*" >&2; exit 1; }

if [ "${AZAHAR_RENDERER_DRY:-}" = 1 ]; then
    # Says what a fresh copy's seed would carry, and fetches and writes nothing.
    azahar_renderer_dry
    printf '[Miscellaneous]\ncheck_for_update_on_start=false\ncheck_for_update_on_start\\default=false\n'
    echo "seed target: the fresh copy's user/config/qt-config.ini under $DEST"
    exit 0
fi

case "$(uname -s)" in
MINGW*|MSYS*|CYGWIN*) asset="azahar-windows-msvc-$VERSION.zip" ;;
Darwin) asset="azahar-macos-universal-$VERSION.zip" ;;
Linux) asset="azahar.AppImage" ;;
*) die "no Azahar release for $(uname -s)" ;;
esac

# The binary in what was unpacked, if it is there.
find_bin() {
    [ -d "$DEST" ] || return 0
    case "$asset" in
    *windows*) find "$DEST" -name azahar.exe -type f | head -1 ;;
    *macos*) find "$DEST" -path '*Azahar.app/Contents/MacOS/azahar' -type f | head -1 ;;
    *) [ -f "$DEST/azahar.AppImage" ] && echo "$DEST/azahar.AppImage" ;;
    esac
}

bin="$(find_bin)"
if [ -z "$bin" ]; then
    mkdir -p "$DEST"
    tmp="$DEST/$asset.part"
    echo "fetching $BASE/$asset" >&2
    # From inside the folder, by relative name: Windows' own curl.exe, the
    # first on Git Bash's PATH, does not take /c/... paths.
    (cd "$DEST" && curl -fL --retry 3 -o "$asset.part" "$BASE/$asset") || die "download failed"
    sum="$(sha256sum "$tmp" 2>/dev/null || shasum -a 256 "$tmp")"
    sum="${sum%% *}"
    want="$( [ -f "$SUMS" ] && awk -v a="$asset" '$2 == a {print $1}' "$SUMS" || true)"
    if [ -n "$want" ]; then
        [ "$sum" = "$want" ] || { rm -f "$tmp"; die "$asset: sha256 $sum, packaging/azahar.sha256 says $want"; }
    else
        echo "$sum  $asset" >> "$SUMS"
        echo "recorded $asset's sha256 in packaging/azahar.sha256 (commit it)" >&2
    fi
    case "$asset" in
    *.zip)
        # unzip's 1 is a warning (the Windows zip's backslash separators).
        if command -v unzip >/dev/null; then unzip -q -o "$tmp" -d "$DEST" || [ $? -eq 1 ]
        else (cd "$DEST" && tar -xf "$asset.part"); fi   # bsdtar (Windows' tar) reads zip
        rm -f "$tmp" ;;
    *) mv "$tmp" "$DEST/azahar.AppImage"; chmod +x "$DEST/azahar.AppImage" ;;
    esac
    bin="$(find_bin)"
    [ -n "$bin" ] || die "no azahar binary in $DEST after unpacking $asset"
fi
# Portable mode: user/ next to the binary (an AppImage: next to the file), on
# macOS next to Azahar.app. One left next to the macOS binary by an earlier
# version of this script, which Azahar never read, moves to its place.
case "$bin" in
*/Azahar.app/Contents/MacOS/*)
    user="${bin%/Azahar.app/Contents/MacOS/*}/user"
    old="$(dirname "$bin")/user"
    if [ -d "$old" ] && [ ! -e "$user" ]; then mv "$old" "$user"; fi ;;
*)  user="$(dirname "$bin")/user" ;;
esac
mkdir -p "$user"
# Its first settings: the renderer this machine runs with (scripts/azahar-renderer.sh: AZAHAR_RENDERER
# says it outright, otherwise the default by machine — an Intel Mac the software renderer, everything
# else Vulkan), and the update check off (an Azahar that asks about an update at its start stops on
# the dialog, and a scripted run stalls there). Why the defaults are what they are: on OpenGL
# (Windows, AMD driver) Azahar locks up at the game's first video frame, so Vulkan is the default
# everywhere else; on an Intel Mac Vulkan stalls at boot and macOS has no OpenGL 4.3 (graphics_api=1
# falls back to Vulkan), so the software renderer is the default there. What is known to work where
# is written in docs/build-and-run.md. Azahar fills in the rest.
cfg="$user/config/qt-config.ini"
if [ ! -f "$cfg" ]; then
    mkdir -p "$(dirname "$cfg")"
    api="$(azahar_renderer_api "$(azahar_renderer_name)")"
    printf '[Renderer]\ngraphics_api\\default=false\ngraphics_api=%s\n[Miscellaneous]\ncheck_for_update_on_start=false\ncheck_for_update_on_start\\default=false\n' "$api" > "$cfg"
fi
echo "$bin"
