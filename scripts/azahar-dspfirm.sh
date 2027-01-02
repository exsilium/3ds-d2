# The DSP firmware on the emulated SD card (#206, task 96, proposal 148): the one rule, named in
# one place, that every script which prepares a card for a run honours — scripts/run-game-azahar.sh
# (the AOT build's card) and tools/redivivus/ctr-run.sh (the red build's card, a fixture's fresh
# card and the default one). Sourced, not run:
#   . "$(dirname "${BASH_SOURCE[0]}")/azahar-dspfirm.sh"     (from scripts/)
#   . "$ROOT/scripts/azahar-dspfirm.sh"                         (from tools/redivivus/)
#
# The rule:
#   Sound in Azahar needs the DSP firmware at <sdmc>/3ds/dspfirm.cdc, dumped from a console. The
#   firmware is a game-side file: it stays in dist/dspfirm.cdc on the machine, is never committed,
#   and is never printed. Where the firmware file is there and the card does not carry it yet, it
#   is copied over. Where the card has no firmware after that, one line says the emulated console
#   has no sound — a run that asks for sound (a fixture script with the sound mark, ctr-judge.sh)
#   reads zero counters there, and the line says why.
#
#   azahar_dspfirm <sdmc-dir> [firmware-source]
#       <sdmc-dir>        the emulated SD card folder (the sdmc directory itself, not its parent)
#       <firmware-source> where dspfirm.cdc is read from; default $DSPFIRM, then
#                         <root>/dist/dspfirm.cdc with <root> the checkout root derived from this
#                         file's own path. A lane that runs in a clone sets DSPFIRM to the main
#                         checkout's dist/dspfirm.cdc, where the game-side files are.
#
#   Prints one line: what was copied, the firmware already there, or that the console has no sound.

azahar_dspfirm() {
    local sdmc="$1" src="${2:-${DSPFIRM:-}}" dest="$1/3ds/dspfirm.cdc"
    if [ -z "$src" ]; then
        src="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/dist/dspfirm.cdc"
    fi
    if [ ! -f "$dest" ] && [ -f "$src" ]; then
        mkdir -p "$(dirname "$dest")"
        cp "$src" "$dest"
        echo "dspfirm: copied to the card's 3ds/dspfirm.cdc"
    elif [ -f "$dest" ]; then
        echo "dspfirm: already on the card"
    else
        echo "dspfirm: no firmware file: the emulated console has no sound"
    fi
}
