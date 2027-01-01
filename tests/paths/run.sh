#!/bin/sh
# No committed file carries a machine's path or a person's name in one (proposal 130, issue #206:
# task 83 found docs/red-speed.md committing /Users/<name>/projects/.../dist/game on nine lines,
# plus the machine's name and a character's save file name, all added on a branch and caught only
# at review).
#
#   sh tests/paths/run.sh
#
# Every tracked file is read (git ls-files); binary files are skipped. The patterns are the home
# and volume folders of the three desktop systems, each with a name after them:
#
#   /Users/<name>/       macOS home
#   /home/<name>/        Linux home
#   /Volumes/<name>/     a macOS mounted volume
#   C:\Users\<name>\     Windows home (back or forward slashes)
#   C:/Users/<name>/
#
# How far the check reaches, and no further: it catches these path shapes. A machine's own name
# (MacBookPro, a Windows box's NETBIOS name) is not knowable from the repository, and a person's
# name outside a path (in prose, in a patch's From: header) is not caught either. What it catches
# is the class of mistake task 83 made: an absolute path with a person's or machine's name in it,
# committed by accident.
#
# A find is printed as file:line only, never the line's text: a secret found is not repeated in a
# log. The check lists its own exceptions below, each with a reason; a match that is an exception
# is not reported. The exceptions: placeholder words (<name>, username, USER, Public, Default) in
# example commands, and this check's own source, which carries the patterns as literal text.
set -eu
here="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$here"

# The patterns, as one extended regular expression. The name after the folder is one or more
# characters that are not a slash (or backslash, for Windows); a placeholder such as <name> is
# caught by the same pattern and filtered as an exception below.
pat='/Users/[^/]+/|/home/[^/]+/|/Volumes/[^/]+/|[A-Za-z]:[\\/][Uu]sers[\\/][^\\/]+[\\/]'

# Exceptions: a match that is not a name. Each is a reason, not a blanket pass.
#   - a placeholder: the angle-bracket or all-caps word everyone writes in an example command
#     (docs/bot-lab.md shows <name> in its example commands; those are not names).
#   - a well-known Windows folder that is not a person's (Public, Default).
is_exception() { # <matched line's text>
    case "$1" in
        *'<name>'*|*'<user>'*|*'<username>'*|*'<yourname>'*|*'<your-name>'*|\
        *'/Users/username/'*|*'/Users/user/'*|*'/Users/USER/'*|*'/Users/NAME/'*|\
        *'/home/username/'*|*'/home/user/'*|*'/home/USER/'*|*'/home/NAME/'*|\
        *'/Volumes/username/'*|*'/Volumes/user/'*|*'/Volumes/USER/'*|*'/Volumes/NAME/'*|\
        *'C:\Users\username\'*|*'C:\Users\user\'*|*'C:/Users/username/'*|*'C:/Users/user/'*|\
        *'C:\Users\Public\'*|*'C:/Users/Public/'*|*'C:\Users\Default\'*|*'C:/Users/Default/'*)
            return 0 ;;
    esac
    return 1
}

# Binary files are skipped by their extension; a text file with an unusual extension is still read.
skippable() {
    case "$1" in
        *.png|*.jpg|*.jpeg|*.gif|*.bmp|*.ico|*.icns|*.tiff|*.webp|\
        *.cia|*.3dsx|*.elf|*.bin|*.o|*.a|*.so|*.dylib|*.dll|*.exe|\
        *.mpq|*.wav|*.mp3|*.ogg|*.flac|*.bink|*.bik|\
        *.zip|*.gz|*.xz|*.bz2|*.7z|*.tar|\
        *.woff|*.woff2|*.ttf|*.otf|*.pfb|*.pfm)
            return 0 ;;
    esac
    return 1
}

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

git ls-files -z | while IFS= read -r -d '' f; do
    skippable "$f" && continue
    [ -f "$f" ] || continue
    # This check's own source carries the patterns as literal text; it is the one file
    # that must match itself. Listed here, with the reason, as the exceptions are.
    [ "$f" = "tests/paths/run.sh" ] && continue
    # grep -n gives line:text; only the line number is kept, the text never printed.
    hits=$(grep -nE "$pat" "$f" 2>/dev/null | cut -d: -f1 || true)
    [ -n "$hits" ] || continue
    for ln in $hits; do
        text=$(sed -n "${ln}p" "$f")
        is_exception "$text" && continue
        echo "$f:$ln" >> "$tmp/fails"
    done
done

if [ -f "$tmp/fails" ]; then
    while IFS= read -r line; do
        echo "FAIL $line"
    done < "$tmp/fails"
    count=$(wc -l < "$tmp/fails" | tr -d ' ')
    echo "RESULT paths FAIL ($count line(s) carry a machine path or a person's name; file:line above)"
    exit 1
else
    echo "RESULT paths PASS (no machine path or person's name in any tracked file)"
fi
