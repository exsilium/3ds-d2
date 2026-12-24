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
| `PlugY.ini`'s `Active...=` read once at load | A row of the GAMEPLAY pages (`src/game/play_options.h`), read by the native at each call (three are read as the game reads its tables): off, the native does what the game's bytes did |
| PlugY's buttons drawn in the stash, character and skills panels | The same, with its pictures (`stash_ui.cpp`, `panel_ui.cpp`) |
| PlugY's new pages drawn over the character's page | Pages of text on the bottom screen |
| `<name>.d2x`, `_LOD_SharedStashSave.sss` | The same files, in PlugY's formats: a save goes between this port and a PC with PlugY |

`SITES.md` is the work list: every site PlugY's source reaches for 1.14d, checked against the game's bytes. It is made by `scripts/docker.sh plugy-sites <game-dir>` (`tools/plugy/sites`, Rust). PlugY's tools are written in Rust, as the recompiler is (the owner, 2026-11-29).

## What is here

Every row is off until its GAMEPLAY row is ticked (INFO, options, gameplay; `play=` in `settings.txt`, the names below). Off, a native does what the game's bytes did.

| PlugY's feature | Here | `play=` | Its controls |
|---|---|---|---|
| More stash pages (`InfinityStash.cpp`, `PlayerCustomData.cpp`, `LoadPlayerData.cpp`, `SavePlayerData.cpp`, `ExtendedSaveFile.cpp`) | `stash.cpp` | `stash` | PlugY's own buttons in the stash panel (`stash_ui.cpp`): previous and next page, previous and next index; the page's name where the game prints the gold limit (a click steps its index mark) |
| The shared stash and its gold (`SharedSaveFile.cpp`) | `stash.cpp` | `shared` | The chest button (own or shared); put and take beside the gold. A hardcore character's is a file of its own (`_LOD_HC_SharedStashSave.sss`) |
| One unique charm carried, the stash not counted; a set's items counted through the pages | `stash.cpp` | with `stash` | |
| PlugY.ini's stash settings: the most pages of a list, the shared pages first, a page named by what it holds | `stash.cpp`, `stash_ui.cpp` | `ownpages:<n>`, `sharedpages:<n>`, `openshared`, `autonames` | Rows; a number of 0 is no limit |
| The stash ten squares by ten (`BigStash.cpp`, `PlugYFiles.cpp`'s file test) | `extras.cpp` | `bigstash` | Read at the start. With items in the new squares and the row off, the character is not loaded (below) |
| Stat points taken back (`StatsPoints.cpp`) | `points.cpp` | `statpts` | On the character's page with Y (Alt) held, the four stat buttons are PlugY's (`panel_ui.cpp`): a click takes a point back, five with L (Shift) too |
| Shift gives five stat points (`StatsPoints.cpp`'s limit) | `extras.cpp` | `shiftlimit` | L held on a stat's button |
| All skill points taken back (`SkillsPoints.cpp`) | `points.cpp` | `skillpts` | PlugY's button on the skills' page, in the place of "Skill Choices Remaining"; clicked twice |
| A skill point back for each level, whatever a level cost | `points.cpp` | `skill1for1` | |
| Stat and skill points a level (`StatPerLevelUp.cpp`, `SkillPerLevelUp.cpp`) | `extras.cpp` | `statlvl:<n>`, `skilllvl:<n>` | A row with a number |
| `/players` at a game's start | `extras.cpp` | `players:<n>` | A row with a number |
| The item's level in its description | `extras.cpp` | `ilvl` | |
| Life and mana over the globes always | `extras.cpp` | `lifemana` | Also `/dlm` |
| A new map each single-player game | `extras.cpp` | `regenmap` | |
| The cow portal though the Cow King was killed | `extras.cpp` | `cowportal` | |
| Nihlathak's portal stays | `extras.cpp` | `nihlathak` | |
| The ladder's rune words | `extras.cpp` | `ladder` | Read at the start |
| No less experience past level 70 | `extras.cpp` | `fullexp` | Read at the start |
| Cain beside Harrogath's waypoint | `extras.cpp` | `cain` | Read at the start |
| Battle.net's button off | `extras.cpp` | `nobnet` | |
| More pages of the character's page (`NewInterface_*.cpp`): stats, base stats, breakpoints, rune words | `pages.cpp` | `pages` | PlugY's "next page" button on the character's page; the pages are drawn over it on PlugY's ground (`EmptyPage.dc6`) with close, previous and next under them |
| The cube's recipes listed | `pages.cpp` | with `commands` | `/listcube` writes `cube.txt` in the save folder |
| The World Event (`WorldEvent.cpp`) | `world_event.cpp` | `worldevent` | |
| The Uber Quest (`UberQuest.cpp`) | `uber_quest.cpp` | `uber` | |
| Commands in the chat (`Commands.cpp`) | `commands.cpp` | `commands` | `/save`, `/renamechar`, `/renamepage` `/rp`, `/setindex`, `/setmainindex`, `/resetindex`, `/insertpage` `/ip`, `/deletepage` `/dp`, `/swappage` `/sp`, `/togglepage` `/tp`, `/page`, `/dl` `/dm` `/dlm` `/dml`, `/listcube` |

`guest.h` is what the files share for calling the game. `d2_funcs.inc` (`scripts/docker.sh plugy-funcs`) and `strings.inc` (`scripts/docker.sh plugy-strings`) are made from PlugY's source by `tools/plugy/` (Rust).

**How an option that is other bytes is switched.** PlugY turns many options on by writing other bytes over the game's. The AOT build compiles the game's code with the sites in it, so such an option is a jump to a stub in `.text`'s last bytes (`0x6cbd40` on, after the sprite frames' map) that reads a byte of the port's (`0x6cbfe0` on) and goes the game's way or PlugY's. The server's frame writes the bytes from the GAMEPLAY rows.

**Where PlugY's code leaves a function early.** PlugY's stubs return past their caller. Compiled code cannot follow that, so such a site is a jump to a stub that leaves by the function's own way out.

**Functions that are empty in 1.14d.** The two functions that open the Pandemonium portals and the three uber AIs do nothing in this Game.exe (PlugY replaces them through tables). The natives are written in their own bytes.

## What differs from PlugY

- **Network games** (issue #178, [docs/network.md](../../docs/network.md)). A character's own pages go between a console and its host as PlugY sends them (`LoadPlayerData.cpp`'s and `SavePlayerData.cpp`'s packet sites), its commands in the game's button packet (`UpdateServer.cpp`), and the host's rows are the game's rules for every player in it. The shared stash is single player's alone, as PlugY has it unless told otherwise; `/renamechar` and the big stash are too. The World Event's count is told to the host's own player alone.
- **The x86 build has none of it.** Many of the natives call a long routine of the game's from inside one of the game's calls, and Box86 cuts such a call short where it waits: a page's items were read with five missing, a table was compiled empty. None of PlugY's sites is applied in the x86 CIA, which says so in its log when a row is on; the game there is as it was. (The Linux lane, which is Box86, does apply them, for the work on them.)
- **A character's own stash is never dropped.** PlugY drops the `.d2s`'s stash when the `.d2x` has pages. Here it is kept as a last page ("from the save") unless a page read holds the same items, so a character played with the pages off in between loses nothing.
- **A load that would lose an item is refused.** The game's loader destroys an item it has no place for and says nothing: with PlugY, a character with items in the big stash's new squares, loaded with the big stash off, loses them at its next save. Here the loader's call that destroys such an item is counted (`0x5336c5`), and the single-player load then fails: the game goes back to its menu, the save is as it was, and the bottom screen says why and what to do (turn the big stash on, restart, move the items out of its extra squares). This holds whatever the rows say, in both builds.
- **PlugY's buttons are drawn in the game's panels with PlugY's pictures** (`StashBtns.dc6`, `SharedGoldBtns.dc6`, `UnassignStatsBtns.dc6`, `UnassignSkillsBtns.dc6`, and `TradeStash.dc6` for the big stash). The pictures are carried in the program and written beside the saves in a `PlugY` folder at their first use. They are clicked with the cursor or touched on the bottom screen's 1:1 view of the panel. Alt is Y and Shift is L.
- **The rune words' pages are on the pages' ground at both resolutions** (PlugY shows them at 800x600 alone, on black), thirteen to a page. PlugY's redrawn main page, reached by `/page` alone, is not carried over.
- **The skills' button wants a second click** within three seconds (its popup says so).
- **Text is English.** PlugY's own strings (`LocalizedStrings.ini`) are taken in English; the game's own strings are the game's.
- **`/renamechar` makes no backup copy first**, and `/players`' message at a game's start is not sent.
- **The tables are changed after the game compiles them**, not at its compiler's call (Runes.txt, Experience.txt, Inventory.txt): the native is in the place of the game's store of the table.
- **PlugY.ini's numbers are fixed at its defaults** where no row gives them (the World Event's, the Uber Quest's, ten pages an index).

## What has run, and what has not

The lane without Box86 (`AOT_CPU=aot`, the console's layout) runs six scripts by name, `tests/m4/scripts/plugy-*.txt`, on the `BeforeCh1End` save: an item moved to page 2 and saved, the character loaded again, pages inserted and deleted, stat points taken back, the item level and life and mana shown, the pages of text. With every row on, 0 compiled functions differ from the image.

Also run: a command typed into the chat (`/ip`, in the stash's third script), the pages drawn over the character's page, PlugY's buttons clicked in the stash and on the character's page.

Not exercised by any run: the charm rule, the set count, a page swapped or named, shared gold, the hardcore shared file, the page limits, the skills' button's effect, points a level, `/players`' effect, the new map, the two portals, the three options read at the start (rune words, experience, Cain), a Stone of Jordan sold and the World Event in Hell, all of the Uber Quest, `/listcube` and `/renamechar`, the shift-click limit, Battle.net's button. On a console: the stash's pages and buttons have been played; the rest has not.

## What of PlugY is left out

The owner's decision (2026-11-29). Left out, as having no place on a console: the windowed mode, more than one game at once, the save path's change, the language's change, files opened by Microsoft Excel, PlugY's own update check and version text.

**Kept: Battle.net's access disabled.** A later version of the port is to play over the local network and in ad hoc mode, and the block belongs with that.
