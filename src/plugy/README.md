# PlugY's features as this port's natives

Issue #175. PlugY, The Survival Kit (Yohann Nicolas; v14.03 from https://github.com/ChaosMarc/PlugY, in `third_party/PlugY`) is a Windows DLL of x86 code that patches the game's code while it runs. The AOT build runs no x86, so its features are written here as natives on the game's own structures, each a row of the natives' site table, and each switched while the game runs.

**Licence.** What is in this directory is derived from PlugY's source and is under the GNU General Public License, version 3 (`LICENSE` here), as PlugY is. The rest of the repository is BSD 2-Clause. A CIA built with this directory holds GPL-3.0 code; its source is this repository.

## How a PlugY patch becomes a native

| In PlugY | Here |
|---|---|
| `mem_seek` and the bytes written after it | A `SITE` row of `src/game/native_sites_table.h` in a group of its feature, compiled with the game's code |
| A naked assembly stub (`FCT_ASM`, 243 of them) | The native's own first lines: the registers and the stack read as the stub reads them |
| The C++ function the stub calls | The native's body, on guest memory (the game's structures are at guest addresses, not the host's) |
| A call of a game function (`D2Funcs.h`: an address and a calling convention a version) | `rt::guest_call` with the registers its convention takes |
| `PlugY.ini`'s `Active...=` read once at load | A row of the GAMEPLAY pages (`src/game/play_options.h`), read by the native at each call: off, the native does what the game's bytes did |
| PlugY's buttons drawn in the stash and stats panels | The bottom screen's PANEL tab |
| `<name>.d2x`, `_LOD_SharedStashSave.sss` | The same files, in PlugY's formats: a save goes between this port and a PC with PlugY |

`SITES.md` is the work list: every site PlugY's source reaches for 1.14d, checked against the game's bytes. It is made by `scripts/docker.sh plugy-sites <game-dir>` (`tools/plugy/sites`, Rust). PlugY's tools are written in Rust, as the recompiler is (the owner, 2026-11-29).

## Order of work

All of it lands on one branch (the owner's decision). The order:

1. **The ground:** the structures and the game's functions PlugY uses, as this port reads them; a player's custom data (`PlayerCustomData.cpp`); load and save with the two extra files.
2. **The stash:** pages, the shared stash, shared gold; its controls on the PANEL tab.
3. **Points:** stat and skill points unassigned, points a level.
4. **The extras:** the ladder's runewords, the item level in the popup, life and mana shown, the cow portal, Nihlathak's portal, `/players`, maps regenerated, and the rest of `ExtraOptions.cpp`.
5. **The stats pages** (`NewInterface_*.cpp`).
6. **The World Event and the Uber Quest.**
7. **Commands**, and what is left.

## What of PlugY is left out

The owner's decision (2026-11-29). Left out, as having no place on a console: the windowed mode, more than one game at once, the save path's change, the language's change, files opened by Microsoft Excel, PlugY's own update check and version text.

**Kept: Battle.net's access disabled.** A later version of the port is to play over the local network and in ad hoc mode, and the block belongs with that.
