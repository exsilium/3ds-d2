# Azahar's renderer, chosen for the machine it runs on (#224, proposal 78): the one rule, named in
# one place, that every script which writes Azahar's settings honours — scripts/fetch-azahar.sh (the
# seed of a fresh portable copy), scripts/run-game-azahar.sh and tools/redivivus/ctr-run.sh (on
# every run, beside the update check they already set), scripts/measure-smoothness.sh (its
# --renderer flag, and the runner it starts). Sourced, not run:
#   . "$(dirname "${BASH_SOURCE[0]}")/azahar-renderer.sh"        (from scripts/)
#   . "$ROOT/scripts/azahar-renderer.sh"                          (from tools/redivivus/)
#
# The rule:
#   AZAHAR_RENDERER=vulkan|opengl|software   says it outright (any other value is an error).
#   Not set: the default by machine — an Intel Mac (Darwin, x86_64) the software renderer
#   (graphics_api=0), everything else Vulkan (graphics_api=2), as the seed always was. Why: on an
#   Intel Mac Vulkan stalls at boot (the emulation thread waits for it forever, and no scripted
#   step runs) and macOS has no OpenGL 4.3, so graphics_api=1 falls back to Vulkan; the software
#   renderer is what runs the game there. On Windows with an AMD driver OpenGL locks up at the
#   game's first video frame, which is why Vulkan is the default everywhere else. What is known to
#   work where is written down in docs/build-and-run.md ("Azahar notes").
#
# graphics_api's numbers are Azahar's own: 0 software, 1 OpenGL, 2 Vulkan.
#
# For checking the choice without running anything long:
#   AZAHAR_RENDERER_DRY=1         a script that sources this prints what it would write and exits
#                                 before fetching, building or starting anything.
#   AZAHAR_RENDERER_HOST=<sys>:<arch>
#                               fakes the host the default is chosen for, e.g. "Darwin:arm64" (an
#                               Apple silicon Mac) or "Linux:x86_64"; the real host is
#                               $(uname -s):$(uname -m).

# The renderer's name (software|opengl|vulkan) this machine runs with: AZAHAR_RENDERER if set,
# otherwise the default by machine. Dies on an AZAHAR_RENDERER that is none of the three.
# The host the default is chosen for: the system and its processor. A shell run under Rosetta on an
# Apple silicon Mac says x86_64 of itself: the machine is asked (hw.optional.arm64), so that such a
# Mac is not taken for an Intel one and given the software renderer.
azahar_renderer_host() {
    local s m
    [ -n "${AZAHAR_RENDERER_HOST:-}" ] && { printf '%s\n' "$AZAHAR_RENDERER_HOST"; return 0; }
    s="$(uname -s)"; m="$(uname -m)"
    if [ "$s" = Darwin ] && [ "$m" = x86_64 ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then m=arm64; fi
    printf '%s:%s\n' "$s" "$m"
}

azahar_renderer_name() {
    case "${AZAHAR_RENDERER:-}" in
        "") ;;
        software|opengl|vulkan) printf '%s\n' "$AZAHAR_RENDERER"; return 0 ;;
        *) echo "azahar-renderer.sh: AZAHAR_RENDERER is vulkan, opengl or software, not '${AZAHAR_RENDERER}'" >&2; return 1 ;;
    esac
    case "$(azahar_renderer_host)" in
        Darwin:x86_64) printf 'software\n' ;;   # an Intel Mac: Vulkan stalls there, macOS has no OpenGL 4.3
        *) printf 'vulkan\n' ;;                 # everything else, as the seed always was
    esac
}

# The graphics_api number of a renderer's name (Azahar's own numbering).
azahar_renderer_api() {
    case "$1" in
        software) printf '0\n' ;; opengl) printf '1\n' ;; vulkan) printf '2\n' ;;
        *) echo "azahar-renderer.sh: no renderer named '$1'" >&2; return 1 ;;
    esac
}

# The renderer's name of a graphics_api number (the reverse of azahar_renderer_api).
azahar_renderer_name_of() {
    case "$1" in
        0) printf 'software\n' ;; 1) printf 'opengl\n' ;; 2) printf 'vulkan\n' ;;
        *) echo "azahar-renderer.sh: no graphics_api '$1' (0 software, 1 OpenGL, 2 Vulkan)" >&2; return 1 ;;
    esac
}

# What a script's dry mode (AZAHAR_RENDERER_DRY=1) says: the host the choice is made for, the choice
# and why, and the lines that would go into the qt-config.ini. The caller exits after this.
azahar_renderer_dry() {
    local name api host why
    name="$(azahar_renderer_name)" || return 1
    api="$(azahar_renderer_api "$name")" || return 1
    host="$(azahar_renderer_host)"
    if [ -n "${AZAHAR_RENDERER:-}" ]; then
        why="AZAHAR_RENDERER=$AZAHAR_RENDERER says it outright"
    elif [ "$name" = software ]; then
        why="the default for an Intel Mac (Vulkan stalls at boot there; macOS has no OpenGL 4.3)"
    else
        why="the default for this machine, as the seed always was"
    fi
    echo "host: $host"
    echo "renderer: $name (graphics_api=$api) — $why"
    echo "would write into the qt-config.ini:"
    printf '[Renderer]\ngraphics_api\\default=false\ngraphics_api=%s\n' "$api"
}

# graphics_api=<the choice> (and graphics_api\default=false) into the qt-config.ini at $1, written
# line by line in bash alone — the file's own line ends (CRLF on Windows) are kept, and no tool
# beyond bash is needed; a setting not there yet goes in as a [Renderer] section at the end (Qt
# reads a repeated group as one). The same way no_update_check writes the update check. With
# AZAHAR_RENDERER_DRY=1, says what it would write and writes nothing.
azahar_renderer_write() {
    local cfg="$1" api line cr="" seen=0 tmp="$1.new.$$"
    api="$(azahar_renderer_api "$(azahar_renderer_name)")" || return 1
    if [ "${AZAHAR_RENDERER_DRY:-}" = 1 ]; then
        echo "would write graphics_api=$api into $cfg"
        return 0
    fi
    mkdir -p "$(dirname "$cfg")"
    : > "$tmp"
    if [ -f "$cfg" ]; then
        while IFS= read -r line || [ -n "$line" ]; do
            case "$line" in *$'\r') cr=$'\r'; line="${line%"$cr"}" ;; *) cr="" ;; esac
            case "$line" in
                graphics_api=*)          line="graphics_api=$api"; seen=1 ;;
                graphics_api\\default=*) line="graphics_api\\default=false"; seen=1 ;;
            esac
            printf '%s%s\n' "$line" "$cr" >> "$tmp"
        done < "$cfg"
    fi
    if [ "$seen" = 0 ]; then
        printf '[Renderer]%s\ngraphics_api=%s%s\ngraphics_api\\default=false%s\n' "$cr" "$api" "$cr" "$cr" >> "$tmp"
    fi
    mv "$tmp" "$cfg"
}
