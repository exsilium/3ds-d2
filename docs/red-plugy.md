# PlugY on the red build: every site, read and call of src/plugy, named in Redivivus

Issue #206, rows H1–H6 and G2. The port's PlugY (`src/plugy/`) attaches to Game.exe through 98 native
sites (`src/game/native_sites_table.h`'s seven `plugy_*` groups), reads and writes at Game.exe
addresses, and calls game functions by address. For the red build each becomes one of: a read or
write the table answers (`src/red/red_globals.txt`), a call `src/red/red_calls.cpp` answers, or a
hook in Redivivus' source calling the port (a line in `tools/redivivus/patches`), with PlugY's own
logic staying where it is, once, for both cores. This document is the map, made as
`docs/red-accessors.md` was for the controls and the automap. It is a separate file, not a section
of `red-accessors.md`: at this size a section would double that file.

## Single-player stash on red

Patch `0006-plugy-seams.patch` attaches S1–S25 and B1–B6. The stub rows have no
separate address on red. The network transfer at S26–S40 is attached by
`0012-plugy-network.patch` (task 59), with the client's command path beside it (below).
`src/red/red_app.cpp` installs the two shared native groups after loading settings.
`red_stash.cpp` reads the page options again at character load. The build also
links `extras.cpp`, `world_event.cpp` and `uber_quest.cpp` and installs them
(task 31, patch 0008; the next section).

`red_native.cpp` registers callbacks by name and checks their argument counts.
`game::apply_sites` succeeds without writing code. Each hook declared in `red_core.h`
builds a private `red::Frame` with scratch space for `Below`, stack arguments above
the return slot and, for S6/S7, the character at EBP−8 or EBP−4. The callback
returns through EAX. This keeps both stash files and the guest helpers unchanged.

- S3, S4 and S5 run before the original save, destruction and pool free. The
  corresponding calls back from the native are acknowledged in `red_calls.cpp`
  so the source performs each operation once with its own arguments.
- Both S8 and S9 exist. The second lookup is for a socketed item.
- S19 belongs at the inventory transfer in `sRemoveItemsFromCube`. The nearest
  symbol in the map is a halt routine. A refused transfer follows the existing
  drop path. S25 returns a valid detached item during cleanup.
- `ServerGameLoop` drains button requests through `stash_frame`. The two
  file-local functions for packet queuing and duplicate checks have C wrappers.
  Network gold pickup remains inactive. Patch 0007 adds point refunds and chat.
- The client's table at `0x7A5E70` is `ServerSideUnitHashTables` for the units
  sent by the server. With `ClientSideUnitHashTables`, autoplay could see one
  nearby unit and missed the stash. With the server-created units it found
  the bank (object class 267) on the same save.

## Testing the load refusal (G2)

Patch 0006 calls RedUnplaced (S4) before the game frees an item it cannot
place. RedLoad (S1) passes the shared failure result back to the loader.
The notices callback in `red_app.cpp` gives `plugy::take_load_notice()` to
the bottom screen, as in the AOT build. Patch 0008 supplies the big grid.
The test leaves stash pages off so that the item is in the character file.

After building the ELF, run

```sh
RED_SCREENS=68 tools/redivivus/ctr-run.sh --fixture "$GAME_DIR" g2-store g2-load g2-refuse
```

The runner prints the suite directory under `build/redivivus/ctr`. It links
the game directory into a fresh portable card, creates Tester with `world`,
then reuses that card for the scripts in order. It discards the card on
exit. The cap per run comes from the script's own last step, twice over plus a
minute (`judge_cap` in `tools/redivivus/ctr-judge.sh`: the script's clock is the
emulated one, which runs slower than the wall's under load, and the session
close after the quit takes its own time). Set `FIXTURE_SECONDS` to override it.
The same mode accepts other scripts, for example `--fixture "$GAME_DIR" pick-ctr`.

In the printed directory check the following.

- `0-world/inventory.bmp` shows the starter scrolls. In `1-g2-store` and
  `2-g2-load` look through `bigstash-*.bmp` for the Scroll of Identify in
  column nine, row five. Both scripts should pass four checks and return to menus.
- `3-g2-refuse/game.log` should report one item with no place and pass two menu
  checks. `screens-bottom.bmp` should say Tester was not loaded and explain
  how to turn on the big stash, restart and move the item.
- Run `cmp 2-g2-load/save.sha256 3-g2-refuse/save.sha256`. The two sorted
  lists of relative paths and file hashes must match. This checks file
  contents and membership, excluding timestamps.

## Panels and chat on red

Patch `0007-plugy-panels.patch` and `src/red/red_panels.cpp` attach the
shared panel and chat installers after the stash. The point and command
handlers use the same server queue as stash buttons. The adapters read
the gameplay settings again when drawing the panels and processing chat.

- P1/P2 draw at the end of `DrawStatWindowI`. P3/P4 replace the player
  lookup in the two stat mouse handlers. Both use stack word six for the
  message, with EBP set four words above ESP so EBP+8 reaches it on release.
  A zero result consumes the click. While an extra page is visible,
  its Previous button overlaps the original close button, so the two
  handlers bypass the original close test. The four packed records of
  `gaStatScreenButtons` supply the positions and stat IDs.
- P5/P6 draw immediately after the call to `SkilltreeDrawSkillTree`, so
  its early tooltip returns also reach the button. P7/P8 suppress only
  the first three header lines in `DrawSkillsWindowII` while refunds are on.
  P9 handles the unclaimed press in `InputSkillTreeLeftClick`. P10 replaces
  the handler-chain break on release without a selected skill in
  `ClickOnScreenSkillWindow`. The native performs that break once.
- C1/C2 offer the narrow line to PlugY after the /fps check in
  `ChatCommandProcessor`. A consumed command closes the chat box.
- `red_calls.cpp` forwards the calls for points, pages and saving.
  `red_rt.cpp` accepts the four panel picture paths beside the stash pictures.
  `RedCharStats` accesses the inline class lookup and `RedPrintStat`
  forwards ESI to the file-local stat formatter's last argument.

### Checking panels and chat

Use a disposable portable card with BeforeCh1End and software rendering.
The test settings select the R layer for the keyboard and Y for Alt.

```sh
RED_SCREENS=145 CTR_RUN_OUT="$PWD/build/redivivus/ctr/panels" tools/redivivus/ctr-run.sh 345 panels-ctr
```

Check the pictures as well as the nine autoplay checks. Times vary with
loading. Look for Strength 97 with the refund arrows, 96 with one point
remaining, then 97. Next should show the first extra page and Previous
should restore the character sheet. The centre of Previous is over Close.
`red_rt.cpp` posts only button transitions as the AOT runtime does. Repeating
a release every pump would close the sheet just restored by Previous.

The skills button should ask for confirmation on one click. The script
leaves it there. It then types `/page 2` on the keyboard and opens the
character sheet again. The extra page should appear directly.

### Checking the stash

Run only on a disposable portable card. Start with the same BeforeCh1End
fixture as the AOT stash lane. Keep that card between the two runs. Give
`CTR_RUN_OUT` a different directory under `build/` each time. The runner
replaces that directory. The times below are for the software renderer.

```sh
RED_SCREENS=110 CTR_RUN_OUT="$PWD/build/redivivus/ctr/move" tools/redivivus/ctr-run.sh 235 stash-move-ctr
RED_SCREENS=134 CTR_RUN_OUT="$PWD/build/redivivus/ctr/reload" tools/redivivus/ctr-run.sh 235 stash-load-ctr
```

The move run takes the ring at (147,240), puts it at (90,97) on personal
page 2, returns to page 1 and saves through the menu. Check the pictures
as well as the autoplay checks. UI 25 only establishes that the stash opened.

The optional `stash-shared-ctr` run enables both page settings and taps
(127,400) to show Shared Page 1 and again to return to the personal stash.
Use RED_SCREENS=134 for the shared view.

For `stash-reject-ctr` use a separate test copy with a synthetic 14-byte
extension, ASCII `CSTM01`, four zero bytes and a little-endian page count
of one. It has no ST record. The shared reader returns 7 before marking
the personal pages open. This is separate from the unplaced-item guard
which returns 9. In Azahar the log reported no ST at byte 14 of 14 and
the main menu returned. Check that log line as well as the menu result.

The remaining sections describe the original map and proposed division.
The source hooks above supersede the corresponding estimates.

## Extras, the World Event and the Uber Quest on red

Patch `0008-plugy-extras.patch` (on top of 0001–0006 alone; 0007 is another
task's) attaches E1–E30, W1–W4 and U1–U6. `src/red/red_extras.cpp` and
`src/red/red_events.cpp` are the adapters the hooks call; `red_app.cpp`
installs them beside the stash's after loading settings. `src/plugy`'s three
files are compiled unchanged, as the stash's are.

- The AOT build's flag bytes at 0x6cbfe0–0x6cbfe8 are the port's own array
  `red_plugy_flags[9]` here (the `006CBFE0` row in `red_globals.txt`, the
  `red_key_entry` pattern): the unchanged `extras.cpp` writes them through the
  stand-in CPU (`extras_frame`, `inventory_native`) and the hooks read them
  through `RedPlugyFlag(which)`. The install writes them at once, so no hook
  reads them unset.
- The runes count and table pointer (0x96ca98/0x96ca9c) are one record: the
  `0096CA98` row spans both fields (`D2RunesTxtTableStrc`). The experience
  table's store (0x96c8a8) has no row and is refused; the patched source
  stores the pointer itself before the hook, and the native edits the rows
  through the pointer it is given in EAX.
- Init order: the data tables compile when a game is created, after the
  install, so the table hooks (E17, E18, E22) reach their natives directly.
  The adapters still keep a table met before the install and hand it over at
  the install, and do the game's own work until then.
- E15/E16 are two calls (`RedLevelStats`, `RedLevelSkills`), one per native,
  where the map's grouping allowed one hook for both. E19 replaces the read
  call in `ParsePresetsOfDrlgFile` for every .ds1; the native filters by name
  and falls through to the game's read. E27 asks `RedModFile`/`RedModFilePath`
  before `GetFileBlockEntry`; a name that is a Game.exe address rather than a
  real pointer is refused (logged "not named in the red build yet") and the
  game opens the file its own way. U1–U5 are way-1 body replacements
  (`#if defined(__3DS__)` in the function) calling the port's natives; W3's
  native calls the game's look-up through the `0x52e860` wrapper. The
  file-local `sSpawnMonsterInternal` and `sParseInputItem` have C wrappers in
  the patch (`RedSpawnSuperUnique`, `RedCompileCubeInput`, 0006's pattern),
  reached from `red_calls.cpp`.
- Some file opens reach the E27 hook with a name that is a Game.exe address
  (seen in the runs' logs as refused 63-byte reads); which call paths hand
  those over is not isolated yet. Nothing changes behaviour: the native
  answers 0 and the game opens the file from the archives.

Checking them, as the stash's runs (same disposable card, same fixture,
`CTR_RUN_OUT` a different directory each time; the script's clock and the
autoplay's drift apart under emulation, about 1.2–1.3 to one, so the shots
span the window rather than one guessed moment):

```sh
RED_SCREENS=150 CTR_RUN_OUT="$PWD/build/redivivus/ctr/extras" tools/redivivus/ctr-run.sh 360 extras-ctr
RED_SCREENS=150 CTR_RUN_OUT="$PWD/build/redivivus/ctr/bigstash" tools/redivivus/ctr-run.sh 360 bigstash-ctr
RED_SCREENS=150 CTR_RUN_OUT="$PWD/build/redivivus/ctr/events" tools/redivivus/ctr-run.sh 360 events-ctr
```

`extras-ctr` (settings `stash,ilvl,lifemana,regenmap,cowportal,nihlathak,
ladder,fullexp,cain,shiftlimit,skillpts,nobnet`) kept frames with the life and
mana numbers over the globes and "Item Level: 6" in a ring's popup, the stash
panel open at Personal Page 1; the log carried the first-run line of each hook
that ran. `bigstash-ctr` (`stash,bigstash,ilvl,lifemana`) logged "the stash is
ten squares by ten", the panel flag read on, and "plugy\\tradestash.dc6 is
opened from beside the saves", and kept the panel ten by ten in PlugY's own
picture. `events-ctr` (`stash,worldevent,uber`) entered a normal game with
both on: the log's lines from the game look-up (W3), client join (W4) and room
init (U6) hooks, and the World Event's own line at the join ("1176 Stones of
Jordan sold, the event at 1194 (item flags 0041, id 522, unique 123)"), its
item compiled through the patched cube-input wrapper. No scripted game reached
the cow portal, Nihlathak, points-a-level, shift-limit or Battle.net hooks,
and the World Event itself and the Uber portals were not played; /players has
no row and its write is refused.

## Counts

- **98 native sites** in the seven `plugy_*` groups: **plugy_stash 40, plugy_extras 30,
  plugy_world_event 4, plugy_uber_quest 6, plugy_commands 2, plugy_stash_ui 6, plugy_panel_ui 10**.
- **34 are stubs** the port writes into `.text`'s slack (code of its own, in no function of the
  game's): they have **no red equivalent** — in a build from source there is no slack to write
  into, and each stub's work moves into the hook at the site that jumped to it.
- **64 are code sites** (a call's operand replaced, instructions replaced in place, a jump
  inserted, a constant changed, a function's own bytes): all 64 are **named in Redivivus** through
  the `.cpp.map` files and `scripts/docker.sh redivivus-bridge` (`build/redivivus/bridge.tsv`),
  which maps each address to its containing function, file and namespace.
- **Hooks needed after grouping: 63.** The 64 code sites fall in 57 Redivivus functions; 6
  functions hold 2 sites that are far enough apart in the source (or different concerns) to need
  separate hooks. 5 of the 63 are **whole-function replacements** (the two Pandemonium portal
  functions and the three uber AIs, empty in 1.14d) better served by way 3 (link-time replacement)
  or a way-1 patch than by a hook; the other 58 are way-2 hooks calling out to the port.
- **Data addresses** `src/plugy` reads or writes at a fixed Game.exe address: **30 cataloged**
  below; **12 already covered** by existing `red_globals.txt` rows, **12 new rows** proposed,
  **6 have no red equivalent by design** (the port's own flags in `.text` slack, an import slot).
- **By-address calls** `src/plugy` makes: **~60 distinct function addresses** cataloged below;
  **1 already in `red_calls.cpp`** (`FindUnitFromTable`, shared with the controls map), **5 new
  wrappers added** (guest.h's calls), the rest listed as proposed for when each file is divided.
  All named through the `.cpp.map` files; confidence per the same rules as `red-accessors.md`.

## How the mapping was made

Code addresses are named through `build/redivivus/bridge.tsv` (made by
`scripts/docker.sh redivivus-bridge`, run on this machine), which reads
`src/game/native_sites_table.h` and the `.cpp.map` files: each site's address is attributed to its
containing function by nearest preceding function start — exact, no inference. Data addresses have
no name in the `.cpp.map` files (they name function starts only); they are named by the same
three kinds of evidence as `red-accessors.md` (layout, usage, order), with confidence marked per
row. The Redivivus source line for each hook point was found by reading the function in
`third_party/redivivus/Source/` at the offset the bridge gives.

## The site-by-site map

For every site: its Game.exe address, the Redivivus function (file, namespace, function start,
offset within it), what the site replaces (the bytes' meaning), what the native there does in a
line, the registers and stack slots it reads and writes, and the source-level equivalent — the
statement or call the hook goes before, after or in place of, with named variables.

### plugy_stash (40 sites: 25 code, 15 stubs)

The stash pages and the shared stash (H1, G2). PlugY's InfinityStash.cpp, PlayerCustomData.cpp,
LoadPlayerData.cpp, SavePlayerData.cpp, ExtendedSaveFile.cpp, SharedSaveFile.cpp, UpdateClient.cpp,
UpdateServer.cpp, Interface_Stash.cpp.

#### Single-player load and save

| # | Address | Redivivus function | What the site replaces | What the native does | Registers / stack | Source-level hook |
| --- | --- | --- | --- | --- | --- | --- |
| S1 | `0x53447a` | `sReadAndLoadSaveFile`, `Source/D2Game/Player/PlayerSave.cpp:2298`, `D2Game::PLAYER::PlayerSave` (+0xda) | 6 bytes `8b f8 85 ff 75 13` (mov edi,eax; test edi,edi; jne) replaced by a jump to stub `0x6cbd40` | After the game's own load returns 0, calls `load_custom_data` (PlugY's LoadSPCustomData): reads `<name>.d2x` and the shared `.sss`, builds the pages; if items were unplaced, refuses the load (ret 9) | Stub reads `[esp+0x18]` (the char unit), calls PlugyLoadSP (1 stack dword), tests eax; on non-zero jumps back to `0x534493` (the load-failed path), else continues at `0x534480` | In `sReadAndLoadSaveFile` after `nLoadResult = LoadPlayerFromSaveFile(...)` and its `if (nLoadResult) return nLoadResult;`: a hook that calls the port's `load_custom_data(pLoadedUnit)` when `nLoadResult == 0 && pLoadedUnit`, and returns its result if non-zero |
| S2 | `0x6cbd40` | stub (no function) | 34 zero bytes → the LoadSP stub | See S1 | | No red equivalent — moves into S1's hook |
| S3 | `0x5324eb` | `SaveGameAllGameTypes`, `Source/D2Game/Player/PlayerSave.cpp:1012`, `D2Game::PLAYER::PlayerSave` (+0xeb) | 5 bytes `e8 50 fd ff ff` (call `0x532240` SaveToFile) → call PlugySaveSP | Calls `save_custom_data` (writes `<name>.d2x` and the shared `.sss`), then makes the game's own save call | PlugySaveSP (2 stack dwords): ecx=game, edx=char, stack={a, b}; the native calls SaveToFile itself with the same args | In `SaveGameAllGameTypes` at the `PlayerSave::SaveToFile(pGame, pUnit, bIsInteracting, bUnknown, szCharName)` call: a hook that calls the port's `save_custom_data(pUnit)` before the game's own save |
| S4 | `0x5336c5` | `PlrSaveLoadItemListFromStream`, `Source/D2Game/Player/PlayerSave.cpp:1708`, `D2Game::PLAYER::PlayerSave` (+0xe5) | 5 bytes `e8 36 1f 02 00` (call `0x555600` FreeServerUnit) → call PlugyItemUnplaced | Counts an item the loader could not place (the big stash's squares with the big stash off), then destroys it as the game does; the single-player load then fails (G2) | PlugyItemUnplaced (0 stack dwords): ecx=game, edx=item; the native calls FreeServerUnit itself | In `PlrSaveLoadItemListFromStream` at the call that frees an unplaceable item: a hook that increments the port's unplaced counter before the game's `FreeServerUnit` call |

#### Player data lifecycle

| # | Address | Redivivus function | What the site replaces | What the native does | Registers / stack | Source-level hook |
| --- | --- | --- | --- | --- | --- | --- |
| S5 | `0x6220dc` | `FreePlayerData`, `Source/D2Common/Units/Units.cpp`, `D2Common::Units::Units` (+0x7c) | 5 bytes `e8 9f 93 de ff` (call `0x40b480` FreeServerMemory) → call PlugyFreePlayerData | Erases the host's `Player` entry keyed by the PlayerData address, then makes the game's free call | PlugyFreePlayerData (3 stack dwords): ecx=pool, edx=data, stack={file, line, 0}; the native calls FreeServerMemory itself | In `FreePlayerData` at the `Fog::Memory::FreeServerMemory(...)` call: a hook that calls the port's `player_erase(data)` before the free |
| S6 | `0x555b33` | `FreeInventoryItems`, `Source/D2Game/Unit/SUnit.cpp`, `D2Game::UNIT::SUnit` (+0x53) | 5 bytes `e8 68 84 0e 00` (call `0x63dfa0` GetNextItem) → call PlugyNextItemServer | After the game's GetNextItem returns null, continues through the pages not shown (server side) | PlugyNextItemServer (1 stack dword): stack={item}; ch read from `[ebp-8]`; the native calls GetNextItem itself, then walks the host's page chains | In `FreeInventoryItems`' item-free loop at the `GetNextItem(item)` call: a hook that, when the game's call returns null, asks the port for the next page's first item |
| S7 | `0x466d01` | `FreeInventory`, `Source/D2Client/Unit/CUnit.cpp`, `D2Client::UNIT::CUnit` (+0x51) | 5 bytes `e8 9a 72 1d 00` (call `0x63dfa0` GetNextItem) → call PlugyNextItemClient | Same as S6, client side | PlugyNextItemClient (1 stack dword): stack={item}; ch read from `[ebp-4]` | In `FreeInventory`'s item-free loop at the `GetNextItem(item)` call: same hook shape as S6 |
| S8 | `0x5978f2` | `SendUpdatedItemsToClient`, `Source/D2Game/Unit/Item.cpp`, `D2Game::UNIT::Item` (+0x62) | 5 bytes `e8 69 b6 fb ff` (call `0x552f60` FindUnitFromTable) → call PlugyUpdateItem | Looks up the item; if it is on a page not shown, shows that page first, then returns the item | PlugyUpdateItem (1 stack dword): ecx=game, edx=type, stack={id}; ch in edi; the native calls FindUnitFromTable itself | In `SendUpdatedItemsToClient` at the first `FindUnitFromTable(game, type, id)` call: a hook that calls the port's `update_item(game, type, id, ch)` in place of the game's call |
| S9 | `0x597942` | `SendUpdatedItemsToClient` (+0xb2) | 5 bytes `e8 19 b6 fb ff` (call `0x552f60`) → call PlugyUpdateItem | Same as S8, second call site | Same as S8 | In `SendUpdatedItemsToClient` at the second `FindUnitFromTable` call: same hook |
| S10 | `0x539a20` | `LoadCharacterAndSendGameData`, `Source/D2Game/Game/Clients.cpp`, `D2Game::GAME::Clients` (+0x2c0) | 5 bytes `5f 5e 33 c0 5b` (pop edi; pop esi; xor eax,eax; pop ebx — the function's epilogue) replaced by a jump to stub `0x6cbd6c` | When the player enters: selects the page to show (shared first if asked), tells the client the page and the shared gold | Stub pushes `[esp+0x10]` (the char unit), calls PlugyOnLoading (1 stack dword), then does the epilogue and returns to `0x539a25` | In `LoadCharacterAndSendGameData` at the function's exit (after the player is sent): a hook that calls the port's `on_loading(ch)` before the return |
| S11 | `0x6cbd6c` | stub | 19 zero bytes → the OnLoading stub | See S10 | | No red equivalent — moves into S10's hook |

#### The client's page message (packet 0x9d)

| # | Address | Redivivus function | What the site replaces | What the native does | Registers / stack | Source-level hook |
| --- | --- | --- | --- | --- | --- | --- |
| S12 | `0x45ec97` | `SCmdItemAction`, `Source/D2Client/Game/SCmd.cpp`, `D2Client::GAME::SCmd` (+0x27) | 6 bytes `0f 87 ce 00 00 00` (ja — the "no such function" branch for packet 0x9d) → ja to stub `0x6cbd62` | The client's handler of PlugY's page message: swaps the client's own pages, updates the bottom screen's view | Stub pushes esp, calls PlugyClientUpdate (1 stack dword), restores; returns 1 if the message was PlugY's | In `SCmdItemAction`'s packet dispatch, at the default/"unknown packet" branch for 0x9d: a hook that offers the packet to the port's `client_update(packet)` first; if taken, skip the game's error path |
| S13 | `0x6cbd62` | stub | 10 zero bytes → the ClientUpdate stub | See S12 | | No red equivalent — moves into S12's hook |

#### The server's button packet (0x3a) — commands in a network game

| # | Address | Redivivus function | What the site replaces | What the native does | Registers / stack | Source-level hook |
| --- | --- | --- | --- | --- | --- | --- |
| S14 | `0x54bd29` | `ReceiveAllocStatPoint`, `Source/D2Game/Player/PlayerMsg.cpp:3614`, `D2Game::PLAYER::PlayerMsg` (+0x19) | 29 bytes (the packet word load and the stat dispatch) → a shorter sequence calling PlugyServerUpdate | The server's handler of a console's PlugY command in packet 0x3a: page selects, gold, points, save, rename | The code loads the packet's word into esi, calls PlugyServerUpdate (0 stack dwords) with ebx=player unit, esi=word; answers 0x100 for a PlugY command (done) or the word's low byte (the game's stat) | In `ReceiveAllocStatPoint` at the packet-word dispatch (after reading the command word from the packet): a hook that offers the word to the port's `server_update(ch, word)`; if it answers 0x100, return early |

#### The charm rule (one unique carried, the stash not counted)

| # | Address | Redivivus function | What the site replaces | What the native does | Registers / stack | Source-level hook |
| --- | --- | --- | --- | --- | --- | --- |
| S15 | `0x54ac7e` | `ReceiveItemToInventory`, `Source/D2Game/Player/PlayerMsg.cpp`, `D2Game::PLAYER::PlayerMsg` (+0xce) | 5 bytes `e8 fd d5 0d 00` (call `0x628280` D2ItemSetPage) → jump to stub `0x6cbd7f` | Before setting an item's page, checks the carry-1 rule: one of a unique charm carried, counted without the stash | Stub pushes {edi=page, 0, eax=item, esi=char}, calls PlugyCarry1 (4 stack dwords); on refusal leaves by the function's own way out (`0x54acbe`); else calls `0x628280` and returns to `0x54ac83` | In `ReceiveItemToInventory` at the `D2ItemSetPage(item, page)` call: a hook that calls the port's `carry1(ch, item, id, page)` first; on refusal, skip the page set |
| S16 | `0x6cbd7f` | stub | 34 zero bytes → the Carry1 stub (set page) | See S15 | | No red equivalent — moves into S15's hook |
| S17 | `0x54b178` | `ReceiveSwapCursorAndGridItem`, `Source/D2Game/Player/PlayerMsg.cpp`, `D2Game::PLAYER::PlayerMsg` (+0x88) | 5 bytes `e8 d3 d0 0d 00` (call `0x628250` D2ItemGetPage) → jump to stub `0x6cbda1` | At a swap, gets the item's page with the carry-1 rule applied | Stub pushes {eax=item_id, [ebp-0xc], 0, edi=char}, calls PlugyCarry1; on refusal leaves by `0x54b1ce`; else calls `0x628250` and returns to `0x54b17d` | In `ReceiveSwapCursorAndGridItem` at the `D2ItemGetPage(item)` call: same hook shape as S15 |
| S18 | `0x6cbda1` | stub | 34 zero bytes → the Carry1 stub (get page at swap) | See S17 | | No red equivalent — moves into S17's hook |
| S19 | `0x563a88` | `RemoveItemsFromCubeHaltTail`, `Source/D2Game/Items/ItemMode.cpp`, `D2Game::ITEMS::ItemMode` (+0x224) | 5 bytes `e8 c3 7e 0d 00` (call `0x63b950` D2CanPutItemInInv) → jump to stub `0x6cbdc3` | At a pick-up, checks room in the inventory with the carry-1 rule | Stub pushes {0, 0, esi=item, ebx=char}, calls PlugyCarry1; on refusal leaves by `0x563a8d`; else calls `0x63b950` and returns to `0x563a8d` | In `RemoveItemsFromCubeHaltTail` at the `D2CanPutItemInInv(...)` call: same hook shape as S15 |
| S20 | `0x6cbdc3` | stub | 35 zero bytes → the Carry1 stub (can-put) | See S19 | | No red equivalent — moves into S19's hook |
| S21 | `0x55cadd` | `sCheckDuplicateQuestItem`, `Source/D2Game/Items/ItemMode.cpp`, `D2Game::ITEMS::ItemMode` (+0x9d) | 5 bytes `8b 7d fc 85 ff` (mov edi,[ebp-4]; test edi,edi) → jump to stub `0x6cbde6` | The game's inventory check passes over an item in the stash (the charm rule's other half) | Stub pushes esi=item, calls PlugyInStash (1 stack dword); if in stash, jumps to `0x55cc5f` (skip); else does the original mov/test and returns to `0x55cae2` | In `sCheckDuplicateQuestItem` at the inventory-walk loop's item test: a hook that asks the port's `in_stash(item)` and skips stash items |
| S22 | `0x6cbde6` | stub | 24 zero bytes → the InStash stub | See S21 | | No red equivalent — moves into S21's hook |

#### The set count through the pages

| # | Address | Redivivus function | What the site replaces | What the native does | Registers / stack | Source-level hook |
| --- | --- | --- | --- | --- | --- | --- |
| S23 | `0x486773` | `sGetSetItem`, `Source/D2Client/UI/Inv.cpp`, `D2Client::UI::Inv` (+0x3) | 5 bytes `e8 48 4b 1b 00` (call `0x63b2c0` GetFirstItem) → call PlugySetFirstItem | Starts the client's walk of a set's items through the pages not shown (names in green) | PlugySetFirstItem (1 stack dword): stack={inventory}; the native calls GetFirstItem itself, then continues into the host's page chains | In `sGetSetItem` at the `GetFirstItem(inventory)` call: a hook that calls the port's `set_first_item(inventory)` in place of the game's call |
| S24 | `0x486806` | `sGetSetItem` (+0x96) | 5 bytes `e8 95 77 1b 00` (call `0x63dfa0` GetNextItem) → call PlugySetNextItem | Continues the walk through the pages | PlugySetNextItem (1 stack dword): stack={item}; the native calls GetNextItem itself, then walks the page chains | In `sGetSetItem` at the `GetNextItem(item)` call in the walk loop: a hook that calls the port's `set_next_item(item)` |

#### The inventory remove patch

| # | Address | Redivivus function | What the site replaces | What the native does | Registers / stack | Source-level hook |
| --- | --- | --- | --- | --- | --- | --- |
| S25 | `0x63adb4` | `RemoveItem`, `Source/D2Common/Inventory/Inventory.cpp`, `D2Common::INVENTORY::Inventory` (+0x24) | 2 bytes `74 0e` (je +0x0e) → `74 07` (je +0x07): a constant changed — the jump target moved | The inventory's remove of an item gives the item though it was not in the inventory (PlugY's "already removed" patch): the game stops on a remove that gives none | No registers — a branch offset constant | In `RemoveItem` at the branch that skips the "not found" error: a way-1 patch changing the condition, or a hook before the branch that answers the port's `already_removed(item)` |

#### A character's .d2x between a console and its host (network game, issue #178)

| # | Address | Redivivus function | What the site replaces | What the native does | Registers / stack | Source-level hook |
| --- | --- | --- | --- | --- | --- | --- |
| S26 | `0x47807d` | `sReadSaveFileToBuffer`, `Source/D2Client/Game/Msg.cpp`, `D2Client::GAME::Msg` (+0x3d) | 5 bytes `e8 ce ef f8 ff` (call `0x407050` GetAndCreateSavePath) → call PlugySendFiles | The client's upload of its `.d2x` beside its `.d2s`: sends the file in 0x6c packets marked with the size's top bit | PlugySendFiles (0 stack dwords): ecx=buffer, edx=size; the native calls GetAndCreateSavePath itself, then sends the .d2x pieces | In `sReadSaveFileToBuffer` at the `GetAndCreateSavePath(buf, size)` call: a hook that calls the port's `send_files(buf, size)` after the game's call, which sends the .d2x pieces |
| S27 | `0x53f114` | `ProcessClientMessageGameSetup`, `Source/D2Game/Game/CCmd.cpp:75`, `D2Game::GAME::CCmd` (+0x14) | 6 bytes `8b 1e 0f b6 46 04` (mov ebx,[esi]; movzx eax,byte [esi+4]) → jump to stub `0x4048b1` | The server's taking of a client's `.d2x` pieces (packet 0x6c marked) | Stub: mov ebx,[esi]; call PlugyReceiveFiles (0 stack dwords, esi=client+packet); jumps back to `0x53f11a` | In `ProcessClientMessageGameSetup` at the packet-type dispatch for 0x6c: a hook that offers the packet to the port's `receive_files(esi)`; if taken, skip the game's case |
| S28 | `0x4048b1` | stub | 12 int3 bytes → the ReceiveFiles stub | See S27 | | No red equivalent — moves into S27's hook |
| S29 | `0x534572` | `LoadPlayerFromNetworkSave`, `Source/D2Game/Player/PlayerSave.cpp:2342`, `D2Game::PLAYER::PlayerSave` (+0x52) | 5 bytes `83 3f 00 74 1d` (cmp dword [edi],0; je) → jump to stub `0x4013b1` | The server's load of the pages from the received `.d2x` when it builds the player | Three chained stubs (`0x4013b1` → `0x4016b1` → `0x403f51`): test the unit, call PlugyLoadMP (1 stack dword, the char), test the result, jump to the load-failed path (`0x534577`) or continue (`0x534567`) | In `LoadPlayerFromNetworkSave` after the unit is created and before the game's own item load: a hook that calls the port's `load_mp(ch)`; on non-zero, take the load-failed path |
| S30 | `0x4013b1` | stub | 14 int3 bytes → LoadMP stub part 1 | See S29 | | No red equivalent — moves into S29's hook |
| S31 | `0x4016b1` | stub | 14 int3 bytes → LoadMP stub part 2 | See S29 | | No red equivalent — moves into S29's hook |
| S32 | `0x403f51` | stub | 11 int3 bytes → LoadMP stub part 3 | See S29 | | No red equivalent — moves into S29's hook |
| S33 | `0x532398` | `sSaveToBuffer`, `Source/D2Game/Player/PlayerSave.cpp:988`, `D2Game::PLAYER::PlayerSave` (+0x58) | 6 bytes `8b bd f8 df ff ff` (mov edi,[ebp-0x2008]) → jump to stub `0x406031` | The server's save of the `.d2x` queued for the client, after the `.d2s` is written to its buffer | Stub: call PlugySaveMP (0 stack dwords, ebx=char, esi=client); mov edi,eax; jump back to `0x53239e` | In `sSaveToBuffer` after the `.d2s` is serialised: a hook that calls the port's `save_mp(ch, client)` to queue the `.d2x` for sending |
| S34 | `0x406031` | stub | 12 int3 bytes → the SaveMP stub | See S33 | | No red equivalent — moves into S33's hook |
| S35 | `0x52e13e` | `SendSendSaveFile`, `Source/D2Game/Game/Server.cpp`, `D2Game::GAME::Server` (+0x2e) | 6 bytes `8b 8e 7c 01 00 00` (mov ecx,[esi+0x17c]) → jump to stub `0x406dd1` | The server sends `.d2x` pieces (packet 0xb3 marked) before the `.d2s`'s | Stub: call PlugySendNext (0 stack dwords, esi=client); mov ecx,eax; jump back to `0x52e144` | In `SendSendSaveFile`'s piece loop at the point where the next `.d2s` piece is chosen: a hook that calls the port's `send_next(client)`; if it sent a `.d2x` piece, skip the game's `.d2s` piece |
| S36 | `0x406dd1` | stub | 12 int3 bytes → the SendNext stub | See S35 | | No red equivalent — moves into S35's hook |
| S37 | `0x44c70c` | `D2GSHandleAllNonVariableSizePackets`, `Source/D2Client/Game/Game.cpp`, `D2Client::GAME::Game` (+0x2c) | 5 bytes `e8 3f 01 01 00` (call `0x45c850` SCmdConnectionState — the client's packet reader) → call PlugyReceive | The client's taking of `.d2x` pieces (packet 0xb3 marked): kept, and the packet is the game's no more | PlugyReceive (0 stack dwords): ecx=packet, edx=size; the native checks for a marked 0xb3, else calls the game's reader itself | In `D2GSHandleAllNonVariableSizePackets` at the packet-reader call: a hook that offers the packet to the port's `receive(msg, size)` first; if taken, skip the game's reader |
| S38 | `0x45c565` | `SaveCharacter`, `Source/D2Client/Game/SCmd.cpp`, `D2Client::GAME::SCmd` (+0x45) | 6 bytes `81 f9 55 aa 55 aa` (cmp ecx,0xaa55aa55) → jump to stub `0x404751` | The client's write of the received `.d2x` beside its save when the `.d2s` that follows has arrived whole | Two chained stubs (`0x404751` → `0x404841`): call PlugySaveClient (0 stack dwords), then the original cmp, jump back to `0x45c56b` | In `SaveCharacter` at the `.d2s` checksum comparison: a hook that calls the port's `save_client()` before the game's check, which writes the received `.d2x` |
| S39 | `0x404751` | stub | 10 int3 bytes → SaveClient stub part 1 | See S38 | | No red equivalent — moves into S38's hook |
| S40 | `0x404841` | stub | 11 int3 bytes → SaveClient stub part 2 | See S38 | | No red equivalent — moves into S38's hook |

On red the sites are attached by `0012-plugy-network.patch` (task 59), and the client's command
path has two pieces beside them: `RedAutomapPass` (src/red/red_automap.cpp) calls
`stash_client_frame` at every UI pass, as the AOT build's `pass_decide` does, and `send_command`'s
`kSendToServer` (0x478350, `D2Client::GAME::Msg::sD2GSSend`) is a `stash_call` case in
src/red/red_calls.cpp calling the source's `NET_D2GS_CLIENT_Send_Extern` (Msg.h:204). Without
them the page buttons' asks queue and never reach the host in a network game.

### plugy_extras (30 sites: 17 code, 13 stubs)

PlugY's extra options and points a level (H3). ExtraOptions.cpp, StatPerLevelUp.cpp,
SkillPerLevelUp.cpp, BigStash.cpp, PlugYFiles.cpp, GlobalVariable.cpp.

| # | Address | Redivivus function | What the site replaces | What the native does | Registers / stack | Source-level hook |
| --- | --- | --- | --- | --- | --- | --- |
| E1 | `0x56a20b` | `ParseHeaderAndCreateUnit`, `Source/D2Game/Player/PlayerSave2.cpp:722`, `D2Game::PLAYER::PlayerSave2` (+0x17b) | 6 bytes `83 7d 0c 00 74 09` (cmp [ebp+0xc],0; je) → jump to stub `0x6cbdfe` | A new map at each single-player game: the seed kept from the save is not taken when the option is on | Stub: cmp [ebp+0xc],0; je `0x56a21a`; cmp byte [0x6cbfe0],0 (the port's flag); jne `0x56a21a`; jump `0x56a211` | In `ParseHeaderAndCreateUnit` at the map-seed check: a hook that asks the port's `regen_map()` flag and skips the seed reuse when on |
| E2 | `0x6cbdfe` | stub | 28 zero bytes → the RegenMap stub | See E1 | | No red equivalent — moves into E1's hook |
| E3 | `0x594179` | `CubeSpecialOutputCowPortal`, `Source/D2Game/Quests/A1Q4.cpp:1648`, `D2Game::Quests::QUESTS::A1Q4` (+0x39) | 8 bytes `85 c0 0f 85 ca 00 00 00` (test eax,eax; jne) → jump to stub `0x6cbe1a` | The cow level's portal though the Cow King was killed: the quest's flag read as 0 | Stub: cmp byte [0x6cbfe1],0 (flag); je over; xor eax,eax; test eax,eax; jne `0x59424b`; jump `0x594181` | In `CubeSpecialOutputCowPortal` at the quest-flag test: a hook that answers 0 (flag clear) when the port's `cow_portal()` is on |
| E4 | `0x6cbe1a` | stub | 24 zero bytes → the CowPortal stub | See E3 | | No red equivalent — moves into E3's hook |
| E5 | `0x58b9d5` | `PlayerStartedGameCallback`, `Source/D2Game/Quests/A5Q4.cpp:628`, `D2Game::Quests::QUESTS::A5Q4` (+0x45) | 8 bytes `85 c0 0f 85 c5 00 00 00` (test eax,eax; jne) → jump to stub `0x6cbe32` | Nihlathak's portal stays open: the branch that closes it not taken | Stub: cmp byte [0x6cbfe2],0 (flag); jne over; test eax,eax; jne `0x58baa2`; jump `0x58b9dd` | In `PlayerStartedGameCallback` at the portal-close branch: a hook that skips the close when the port's `nihlathak()` is on |
| E6 | `0x6cbe32` | stub | 22 zero bytes → the Nihlathak stub | See E5 | | No red equivalent — moves into E5's hook |
| E7 | `0x498183` | `DrawPanelLayout`, `Source/D2Client/UI/Panel.cpp:1165`, `D2Client::UI::Panel` (+0x63) | 5 bytes `75 27 8d 46 e2` (jne; lea eax,[esi-0x1e]) → jump to stub `0x6cbe48` | Life written over its globe always, not under the cursor alone | Stub: jne `0x4981ac`; cmp byte [0x6cbfe3],0 (flag); jne `0x4981ac`; lea eax,[esi-0x1e]; jump `0x498188` | In `DrawPanelLayout` at the life-globe text condition: a hook that forces the show when the port's `life_mana()` is on |
| E8 | `0x6cbe48` | stub | 27 zero bytes → the LifeMana-life stub | See E7 | | No red equivalent — moves into E7's hook |
| E9 | `0x49825d` | `DrawPanelLayout` (+0x13d) | 5 bytes `8d 79 91 3b f7` (lea edi,[ecx-0x6f]; cmp esi,edi) → jump to stub `0x6cbe63` | Mana written over its globe always | Stub: cmp byte [0x6cbfe3],0 (flag); jne `0x498285`; lea edi,[ecx-0x6f]; cmp esi,edi; jump `0x498262` | In `DrawPanelLayout` at the mana-globe text condition: same hook as E7 |
| E10 | `0x6cbe63` | stub | 23 zero bytes → the LifeMana-mana stub | See E9 | | No red equivalent — moves into E9's hook |
| E11 | `0x48e983` | `LoadItemDesc`, `Source/D2Client/UI/Inv.cpp`, `D2Client::UI::Inv` (+0xbf3) | 5 bytes `68 00 01 00 00` (push 0x100) → jump to stub `0x6cbe7a` | An item's level in its popup: the text added before the game's push of 0x100 | Stub: pushes {ecx, eax, ecx, lea eax,[ebp-0x2434], eax}, calls PlugyItemLevel (2 stack dwords: popup, item), pops, push 0x100, jump `0x48e988` | In `LoadItemDesc` at the `push 0x100` before the popup text call: a hook that calls the port's `item_level(popup, item)` to append "Item Level: n" |
| E12 | `0x6cbe7a` | stub | 27 zero bytes → the ItemLevel stub | See E11 | | No red equivalent — moves into E11's hook |
| E13 | `0x48d774` | `ItemBuildSetItemTooltip`, `Source/D2Client/UI/Inv.cpp`, `D2Client::UI::Inv` (+0x5a4) | 5 bytes `68 00 01 00 00` (push 0x100) → jump to stub `0x6cbe95` | An item's level in a set item's popup | Stub: same shape as E12, different frame offset; calls PlugyItemLevel; jump `0x48d779` | In `ItemBuildSetItemTooltip` at the `push 0x100`: same hook as E11 |
| E14 | `0x6cbe95` | stub | 27 zero bytes → the ItemLevel-set stub | See E13 | | No red equivalent — moves into E13's hook |
| E15 | `0x5709c5` | `PlayerStatsLevelUp`, `Source/D2Game/Unit/SUnitMsg.cpp:229`, `D2Game::UNIT::SUnitMsg` (+0x145) | 5 bytes `e8 e6 68 0b 00` (call `0x6272b0` AddUnitStat) → call PlugyLevelStats | Stat points a level: the game's call with PlugY's number in place of the game's amount | PlugyLevelStats (4 stack dwords): stack={unit, stat, amount, index}; levels in edi; the native calls AddUnitStat itself with `mine * levels` | In `PlayerStatsLevelUp` at the first `AddUnitStat(unit, stat, amount, index)` call for stat points: a hook that calls the port's `per_level_stats(unit, stat, amount, index, levels)` |
| E16 | `0x5709d0` | `PlayerStatsLevelUp` (+0x150) | 5 bytes `e8 db 68 0b 00` (call `0x6272b0`) → call PlugyLevelSkills | Skill points a level | PlugyLevelSkills (4 stack dwords): same shape; the native calls AddUnitStat with `mine * levels` | In `PlayerStatsLevelUp` at the second `AddUnitStat` call (skill points, immediately after E15): same hook, adjacent — one hook can serve both |
| E17 | `0x639c44` | `AllocTxtRunes`, `Source/D2Common/DataTbls/ItemTbls.cpp:1830`, `D2Common::DATATBLS::ItemTbls` (+0x7a4) | 11 bytes `39 3d 98 ca 96 00 a3 9c ca 96 00` (cmp [0x96ca98],edi; mov [0x96ca9c],eax — the game's store of the table) → call PlugyRunesTxt then the cmp | No rune word is the ladder's alone: the native does the game's store of the table pointer, then clears the server-only byte of each row | PlugyRunesTxt (0 stack dwords): eax=table; the native writes `0x96ca9c` itself and edits the rows | In `AllocTxtRunes` after `CompileTxt` returns and the table pointer is stored: a hook that calls the port's `runes_txt(table)` after the store |
| E18 | `0x613e46` | `AllocTxtExperience`, `Source/D2Common/DataTbls/DataTbls.cpp:1152`, `D2Common::DATATBLS::DataTbls` (+0x116) | 5 bytes `a3 a8 c8 96 00` (mov [0x96c8a8],eax — the game's store) → call PlugyExperienceTxt | No less experience from level 70 on: the native does the store, then sets the ratio to 1024 for levels 71–100 | PlugyExperienceTxt (0 stack dwords): eax=table; the native writes `0x96c8a8` itself and edits the rows | In `AllocTxtExperience` after `CompileTxt` returns and the pointer is stored: a hook that calls the port's `experience_txt(table)` after the store |
| E19 | `0x665971` | `ParsePresetsOfDrlgFile`, `Source/D2Common/Drlg/Preset.cpp:635`, `D2Common::Drlg::Preset` (+0x21) | 5 bytes `e8 03 17 eb ff` (call `0x517079` D2FileAllocAndLoadD2File) → call PlugyTownFile | Harrogath's map file as it is read: townWest.ds1's last objects changed (Cain beside the waypoint) | PlugyTownFile (3 stack dwords): ecx=mempool, edx=file name, stack={&size, file, line}; the native calls the game's read itself, then edits the words | In `ParsePresetsOfDrlgFile` at the file-read call for townWest.ds1: a hook that calls the port's `town_file(ecx, name, size_at, file, line)` in place of the game's read |
| E20 | `0x43533b` | `UIMenuMainMenuAgain`, `Source/D2Launch/Src/MainMenus.cpp:8270`, `D2Launch::MainMenus` (+0xb) | 6 bytes `81 ec 00 04 00 00` (sub esp,0x400 — the function's prologue) → jump to stub `0x6cbeb0` | Battle.net's button on the main menu does nothing: the handler leaves before its frame is made | Stub: cmp byte [0x6cbfe4],0 (flag); je over; pop ebp; ret; else do the prologue and jump `0x435341` | In `UIMenuMainMenuAgain` at the function's top: a hook that returns immediately when the port's `no_battle_net()` is on |
| E21 | `0x6cbeb0` | stub | 22 zero bytes → the NoBattleNet stub | See E20 | | No red equivalent — moves into E20's hook |
| E22 | `0x65c0fc` | `AllocTxtInventory`, `Source/D2Common/DataTbls/InvTbls.cpp:28`, `D2Common::DATATBLS::TokTbls` (+0xa9c) | 12 bytes `83 3d f0 d4 96 00 20 a3 f4 d4 96 00` (cmp [0x96d4f0],0x20; mov [0x96d4f4],eax) → call PlugyInventoryTxt then the cmp | The stash ten squares by ten: the native does the game's store of the table pointer, then edits the two stash rows' grid | PlugyInventoryTxt (0 stack dwords): eax=table; the native writes `0x96d4f4` itself, writes the big-stash flag byte, and edits rows 12 and 28 | In `AllocTxtInventory` after `CompileTxt` returns and the pointer is stored: a hook that calls the port's `inventory_txt(table)` after the store |
| E23 | `0x489eb5` | `LoadStashImages`, `Source/D2Client/UI/Inv.cpp`, `D2Client::UI::Inv` (+0x65) | 5 bytes `68 04 01 00 00` (push 0x104) → jump to stub `0x6cbee4` | The stash panel's picture asked for as `PlugY\TradeStash` when the big stash is on | Stub: cmp byte [0x6cbfe8],0 (big-stash flag); je over; mov [esp+4],`0x6cbf80` ("PlugY"); mov [esp],`0x6cbf90` ("%s\TradeStash"); push 0x104; jump `0x489eba` | In `LoadStashImages` at the stash panel's image load: a hook that substitutes the path `PlugY\TradeStash.dc6` when the port's big-stash flag is on |
| E24 | `0x6cbee4` | stub | 34 zero bytes → the TradeStash stub | See E23 | | No red equivalent — moves into E23's hook |
| E25 | `0x6cbf80` | stub (data) | 6 zero bytes → the string "PlugY\0" | See E23 | | No red equivalent — the path is built in the port's own code |
| E26 | `0x6cbf90` | stub (data) | 14 zero bytes → the string "%s\TradeStash\0" | See E23 | | No red equivalent — the path is built in the port's own code |
| E27 | `0x419369` | `SFileOpenFileEx`, `Source/Storm/Source/SFile.cpp:3647`, `Storm::Source::SFile` (+0x79) | 6 bytes `8d 85 f8 fe ff ff` (lea eax,[ebp-0x108]) → jump to stub `0x6cbf06` | A file of PlugY's folder opened from the disk, not the archives (Storm's own "direct" way) | Stub: push edx; push ebx; call PlugyModFile (1 stack dword: the file name); pop edx; test eax,eax; je over; mov edx,1; lea eax,[ebp-0x108]; jump `0x41936f` | In `SFileOpenFileEx` at the point where the file name is checked: a hook that asks the port's `mod_file(name)`; if it answers 1, open from disk |
| E28 | `0x6cbf06` | stub | 28 zero bytes → the ModFile stub | See E27 | | No red equivalent — moves into E27's hook |
| E29 | `0x4a79ec` | `InputStatScreenMouseUp`, `Source/D2Client/UI/char.cpp:702`, `D2Client::UI::ui` (+0x12c) | 6 bytes `ff 15 5c c4 6c 00` (call dword [0x6cc45c] — GetKeyState) → jump to stub `0x6cbf22` | Shift on a stat's button gives five points at most: edi (the points to give) capped before the game's GetKeyState call | Stub: cmp byte [0x6cbfe5],0 (flag); je over; cmp edi,5; jle over; mov edi,5; over: call [0x6cc45c]; jump `0x4a79f2` | In `InputStatScreenMouseUp` at the GetKeyState call for the shift check: a hook that caps the points-to-give at 5 when the port's `shift_limit()` is on |
| E30 | `0x6cbf22` | stub | 30 zero bytes → the ShiftLimit stub | See E29 | | No red equivalent — moves into E29's hook |

### plugy_world_event (4 sites, all code)

The World Event (H4). WorldEvent.cpp.

| # | Address | Redivivus function | What the site replaces | What the native does | Registers / stack | Source-level hook |
| --- | --- | --- | --- | --- | --- | --- |
| W1 | `0x5a4a4e` | `SpawnUniqueMonster`, `Source/D2Game/Monster/Monsters.cpp:3553`, `D2Game::Monsters::Monsters` (+0x9e) | 5 bytes `e8 8d bf ff ff` (call `0x5a09e0` sSpawnMonsterInternal) → call PlugySpawnClone | With the event on in a Hell game, the next super unique spawned is the event's (the Diablo Clone), once | PlugySpawnClone (6 stack dwords): edi=game, ebx=which, stack={room, 0, x, y, -1, 0}; the native may set ebx to the clone's id, then calls the game's spawn itself | In `SpawnUniqueMonster` at the super-unique spawn call: a hook that calls the port's `spawn_clone(game, room, x, y, which)` in place of the game's call |
| W2 | `0x579666` | `SellItem`, `Source/D2Game/Unit/SUNITNPC.cpp`, `D2Game::UNIT::SUNITNPC` (+0x156) | 5 bytes `e8 35 ea 0a 00` (call `0x6280a0` CheckItemFlag) → call PlugyItemSold | An item sold to a merchant that is the event's (a Stone of Jordan) counts, and cannot be bought back | PlugyItemSold (4 stack dwords): stack={item, flags, line, file}; the native checks the item against the event's, counts it, else calls CheckItemFlag itself | In `SellItem` at the item-flag test call: a hook that calls the port's `item_sold(item, flags, line, file)` in place of the game's call |
| W3 | `0x52feec` | `FindGameByClientId`, `Source/D2Game/Game/Server.cpp:2986`, `D2Game::GAME::Server` (+0xc) | 5 bytes `e8 6f e9 ff ff` (call `0x52e860` QServerFindAndLockGame) → call PlugyWorldEvent | The game's look-up of a client's game, each time a client's messages are read: the World Event's count advances as time passes and is told to the client | PlugyWorldEvent (0 stack dwords): ecx=client id; the native calls the game's look-up itself, then does the event's timing and broadcast | In `FindGameByClientId` at the game look-up call: a hook that calls the port's `world_event_manage(client_id)` after the game's look-up |
| W4 | `0x53f2d1` | `ProcessClientMessageGameSetup`, `Source/D2Game/Game/CCmd.cpp:75`, `D2Game::GAME::CCmd` (+0x1d1) | 5 bytes `e8 7a d2 fe ff` (call `0x52c550` IsClientAllowedToJoin) → call PlugyAddClient | A client joins a game: the event's item compiled, the number of Stones the event needs set | PlugyAddClient (0 stack dwords): ecx=client id; the native does the event's init, then calls the game's AddClient itself | In `ProcessClientMessageGameSetup` at the client-join call: a hook that calls the port's `add_client_for_we(client_id)` before the game's call |

### plugy_uber_quest (6 sites, all code)

The Uber Quest (H4). UberQuest.cpp. Five of the six are **whole-function replacements** — the
function does nothing in 1.14d and PlugY replaces it through a table; in the red build these are
way-3 (link-time replacement) or way-1 (a patch replacing the body), not way-2 hooks.

| # | Address | Redivivus function | What the site replaces | What the native does | Registers / stack | Source-level equivalent |
| --- | --- | --- | --- | --- | --- | --- |
| U1 | `0x594270` | `CubeSpecialOutputQuest`, `Source/D2Game/Quests/A1Q4.cpp:1705`, `D2Game::Quests::QUESTS::A1Q4` (+0x0) | 6 bytes `33 c0 c3 cc cc cc` (xor eax,eax; ret — the whole function) → call PlugyPandPortal; ret | Opens one of the three Pandemonium portals in Harrogath (the game's function returns 0 off Battle.net) | PlugyPandPortal (0 stack dwords): ecx=game, edx=char; the native does the portal opening itself | **Way 3 / way 1**: replace `CubeSpecialOutputQuest`'s body with a call to the port's `pand_portal(game, ch)` |
| U2 | `0x594280` | `CubeSpecialOutputQuest2`, `Source/D2Game/Quests/A1Q4.cpp:1713`, `D2Game::Quests::QUESTS::A1Q4` (+0x0) | 6 bytes `33 c0 c3 cc cc cc` → call PlugyPandFinalPortal; ret | Opens the final Pandemonium portal | PlugyPandFinalPortal (0 stack dwords): ecx=game, edx=char | **Way 3 / way 1**: replace `CubeSpecialOutputQuest2`'s body |
| U3 | `0x5fd200` | `ThinkUberBaal`, `Source/D2Game/Monster/Ai/Baal.cpp`, `D2Game::Monster::AI::Baal` (+0x0) | 12 bytes `c2 04 00` + int3s (ret 4 — the whole function) → push [esp+4]; call PlugyUberBaal; ret 4 | The uber Baal's AI: minions, Chilling Armor, teleport | PlugyUberBaal (1 stack dword): ecx=game, edx=monster, stack={args}; the native may act, else calls the game's own Baal AI | **Way 3 / way 1**: replace `ThinkUberBaal`'s body with a call to the port's `uber_baal(game, monster, args)` |
| U4 | `0x5f81c0` | `ThinkUberMephisto`, `Source/D2Game/Monster/Ai/AI.cpp`, `D2Game::Monster::AI` (+0x0) | 12 bytes `c2 04 00` + int3s → push [esp+4]; call PlugyUberMeph; ret 4 | The uber Mephisto's AI: minions | PlugyUberMeph (1 stack dword): ecx=game, edx=monster, stack={args} | **Way 3 / way 1**: replace `ThinkUberMephisto`'s body |
| U5 | `0x5e9df0` | `ThinkUberDiablo`, `Source/D2Game/Monster/Ai/AiThink4.cpp`, `D2Game::Monster::AI` (+0x0) | 12 bytes `c2 04 00` + int3s → push [esp+4]; call PlugyUberDiablo; ret 4 | The uber Diablo's AI: minions, rush | PlugyUberDiablo (1 stack dword): ecx=game, edx=monster, stack={args} | **Way 3 / way 1**: replace `ThinkUberDiablo`'s body |
| U6 | `0x52d1db` | `sInitNewRooms`, `Source/D2Game/Game/Server.cpp`, `D2Game::GAME::Server` (+0x7b) | 5 bytes `e8 60 59 01 00` (call `0x542b40` RoomInit) → call PlugySpawnUber | The game's call for a room spawns the uber bosses first (in the Pandemonium levels) | PlugySpawnUber (0 stack dwords): ecx=game, edx=room; the native spawns the bosses, then calls RoomInit itself | In `sInitNewRooms` at the `RoomInit(game, room)` call: a hook that calls the port's `spawn_uber(game, room)` before the game's call |

### plugy_commands (2 sites: 1 code, 1 stub)

Chat commands (H5). Commands.cpp.

| # | Address | Redivivus function | What the site replaces | What the native does | Registers / stack | Source-level hook |
| --- | --- | --- | --- | --- | --- | --- |
| C1 | `0x47c548` | `ChatCommandProcessor`, `Source/D2Client/UI/Chat.cpp:1259`, `D2Client::UI::Chat` (+0x128) | 5 bytes `83 c4 08 85 c0` (add esp,8; test eax,eax — after the game's own command compare) → jump to stub `0x6cbec6` | A line typed into the chat that is not the game's own first command is offered to the port; taken (0), the game goes on as if the line were done with | Stub: add esp,8; test eax,eax; je `0x47c54f`; push edi (the text); call PlugyCommand (1 stack dword); test eax,eax; jne `0x47c559`; jump `0x47c554` | In `ChatCommandProcessor` after the game's own command compare fails: a hook that offers the line to the port's `command(text)`; if taken, skip the game's further processing |
| C2 | `0x6cbec6` | stub | 30 zero bytes → the Command stub | See C1 | | No red equivalent — moves into C1's hook |

### plugy_stash_ui (6 sites: 4 code, 2 stubs)

PlugY's buttons in the stash panel (H1). Interface_Stash.cpp.

| # | Address | Redivivus function | What the site replaces | What the native does | Registers / stack | Source-level hook |
| --- | --- | --- | --- | --- | --- | --- |
| B1 | `0x48f307` | `DrawInventory`, `Source/D2Client/UI/Inv.cpp:7426`, `D2Client::UI::Inv` (+0x517) | 5 bytes `e8 f4 52 fc ff` (call `0x454600` GetBuySellBtnDC6) → call PlugyStashButtons | PlugY's buttons drawn at the game's call while it draws the stash | PlugyStashButtons (0 stack dwords): the native draws the buttons, then calls GetBuySellBtnDC6 itself and returns its result | In `DrawInventory` at the `GetBuySellBtnDC6()` call in the stash panel's drawing: a hook that calls the port's `stash_buttons()` before the game's call |
| B2 | `0x48f2e4` | `DrawInventory` (+0x4f4) | 5 bytes `e8 37 30 07 00` (call `0x502320` D2WinFontDrawText) → call PlugyStashPageName | The page's name printed where the game prints the gold limit | PlugyStashPageName (3 stack dwords): ecx=wide text, edx=x, stack={y, colour, flag}; the native prints the page's name in place of the gold limit, or makes the game's call | In `DrawInventory` at the `D2WinFontDrawText(gold_limit_text, x, y, colour, flag)` call: a hook that calls the port's `stash_page_name(text, x, y, colour, flag)` in place of the game's call |
| B3 | `0x4925b7` | `InputStashLeftClick`, `Source/D2Client/UI/Inv.cpp:8964`, `D2Client::UI::Inv` (+0xa7) | 5 bytes `e8 c4 73 ff ff` (call `0x489980` — the stash button handler) → jump to stub `0x6cbf40` | The stash's handler of the left button down asked first: a click on one of PlugY's buttons leaves the handler by its own way out | Stub: push ebx (the message); call PlugyStashDown (1 stack dword); test eax,eax; je over; jump `0x4925ef` (the handler's exit); over: call `0x489980`; jump `0x4925bc` | In `InputStashLeftClick` at the stash-button handler call: a hook that calls the port's `stash_down(msg)` first; if it answers 1, return early |
| B4 | `0x6cbf40` | stub | 25 zero bytes → the StashDown stub | See B3 | | No red equivalent — moves into B3's hook |
| B5 | `0x489b62` | `HandleStashLeftClick`, `Source/D2Client/UI/Inv.cpp:4552`, `D2Client::UI::Inv` (+0xa2) | 5 bytes `e8 19 fe ff ff` (call `0x489980`) → jump to stub `0x6cbf59` | The stash's handler of the left button up asked first | Stub: push ebx; call PlugyStashUp (1 stack dword); test eax,eax; je over; jump `0x489b59`; over: call `0x489980`; jump `0x489b67` | In `HandleStashLeftClick` at the stash-button handler call: a hook that calls the port's `stash_up(msg)` first; if it answers 1, return early |
| B6 | `0x6cbf59` | stub | 25 zero bytes → the StashUp stub | See B5 | | No red equivalent — moves into B5's hook |

### plugy_panel_ui (10 sites: 7 code, 3 stubs)

PlugY's buttons on the character's and the skills' pages (H2). StatsPoints.cpp, Interface_Stats.cpp,
Interface_Skills.cpp.

| # | Address | Redivivus function | What the site replaces | What the native does | Registers / stack | Source-level hook |
| --- | --- | --- | --- | --- | --- | --- |
| P1 | `0x4a8949` | `DrawStatWindowI`, `Source/D2Client/UI/char.cpp`, `D2Client::UI::ui` (+0xc49) | 5 bytes `5f 5e 5b 8b e5` (pop edi; pop esi; pop ebx; mov esp,ebp — the epilogue) → jump to stub `0x6cbfb5` | The character's page's drawing ends through a stub that asks a native first: PlugY's stat buttons and the next-page button drawn | Stub: call PlugyStatsDraw (0 stack dwords); pop edi; pop esi; pop ebx; mov esp,ebp; jump `0x4a894e` | In `DrawStatWindowI` at the function's exit: a hook that calls the port's `stats_draw()` before the return |
| P2 | `0x6cbfb5` | stub | 15 zero bytes → the StatsDraw stub | See P1 | | No red equivalent — moves into P1's hook |
| P3 | `0x4a77d3` | `InputStatScreenMouseDown`, `Source/D2Client/UI/char.cpp:664`, `D2Client::UI::ui` (+0xb3) | 5 bytes `e8 f8 c5 fb ff` (call `0x463dd0` GetPlayerUnitUI) → call PlugyStatsDown | The character's page's handler of the left button down asks a native where it asks for the client's player (0 from it: the click was PlugY's) | PlugyStatsDown (0 stack dwords): the message read from `[esp+0x18]`; the native returns 0 if the click was PlugY's, else calls GetPlayerUnitUI itself | In `InputStatScreenMouseDown` at the `GetPlayerUnitUI()` call: a hook that calls the port's `stats_down(msg)`; if it answers 0, return early |
| P4 | `0x4a7962` | `InputStatScreenMouseUp`, `Source/D2Client/UI/char.cpp:702`, `D2Client::UI::ui` (+0xa2) | 5 bytes `e8 69 c4 fb ff` (call `0x463dd0`) → call PlugyStatsUp | The character's page's handler of the left button up | PlugyStatsUp (0 stack dwords): the message read from `[ebp+8]`; same shape as P3 | In `InputStatScreenMouseUp` at the `GetPlayerUnitUI()` call: a hook that calls the port's `stats_up(msg)`; if it answers 0, return early |
| P5 | `0x4ab7a5` | `SkilltreeDrawSkillTree`, `Source/D2Client/UI/SpellSel.cpp:1516`, `D2Client::UI::SpellSel` (+0x175) | 5 bytes `5f 5e 5b c3 cc` (pop edi; pop esi; pop ebx; ret — the epilogue) → jump to stub `0x6cbf72` | The skills' page's drawing ends through a stub that asks a native first: PlugY's unassign-skills button drawn | Stub: call PlugySkillsDraw (0 stack dwords); pop edi; pop esi; pop ebx; ret | In `SkilltreeDrawSkillTree` at the function's exit: a hook that calls the port's `skills_draw()` before the return |
| P6 | `0x6cbf72` | stub | 9 zero bytes → the SkillsDraw stub | See P5 | | No red equivalent — moves into P5's hook |
| P7 | `0x4aace0` | `DrawSkillsWindowII`, `Source/D2Client/UI/SpellSel.cpp:1316`, `D2Client::UI::SpellSel` (+0x0) | 5 bytes `b9 83 10 00 00` (mov ecx,0x1083 — the "Skill Choices Remaining" string id) → jump to stub `0x6cbf9e` | The skills' page's "Skill Choices Remaining" label is not drawn while PlugY's button has its place | Stub: cmp byte [0x6cbfe6],0 (flag); jne `0x4aad7c` (skip the label); mov ecx,0x1083; jump `0x4aace5` | In `DrawSkillsWindowII` at the "Skill Choices Remaining" label's draw: a hook that skips the label when the port's `skill_button()` is on |
| P8 | `0x6cbf9e` | stub | 23 zero bytes → the SkillButton-label stub | See P7 | | No red equivalent — moves into P7's hook |
| P9 | `0x4abc1a` | `InputSkillTreeLeftClick`, `Source/D2Client/UI/SpellSel.cpp:1572`, `D2Client::UI::SpellSel` (+0x43a) | 7 bytes `c7 46 18 00 00 00 00` (mov [esi+0x18],0 — a click on no skill) → push esi; call PlugySkillsDown; nop | The skills' page's handler of a click on no skill asks a native first | PlugySkillsDown (1 stack dword): stack={msg}; the native checks for PlugY's button, else does the game's own mov | In `InputSkillTreeLeftClick` at the `msg->managed = 0` store (a click on no skill): a hook that calls the port's `skills_down(msg)` in place of the store |
| P10 | `0x4abc95` | `ClickOnScreenSkillWindow`, `Source/D2Client/UI/SpellSel.cpp:1725`, `D2Client::UI::SpellSel` (+0x65) | 5 bytes `e8 f6 45 f7 ff` (call `0x420290` SMsgBreakHandlerChain — free the message) → call PlugySkillsUp | The skills' page's handler of the button's release asks a native first | PlugySkillsUp (1 stack dword): stack={msg}; the native checks for PlugY's button, then calls the game's free itself | In `ClickOnScreenSkillWindow` at the message-free call: a hook that calls the port's `skills_up(msg)` in place of the game's call |

## Grouping: the hooks needed

The 64 code sites fall in 57 Redivivus functions. Grouped by what one hook in the source serves:

| Group | Sites | Functions | Hooks | Notes |
| --- | --- | --- | --- | --- |
| Stash: single-player load/save | S1–S4 | 4 | 4 | LoadSP, SaveSP, ItemUnplaced |
| Stash: player data lifecycle | S5–S11 | 6 | 6 | FreePlayerData, NextItemServer, NextItemClient, UpdateItem ×2, OnLoading |
| Stash: client page message | S12–S13 | 1 | 1 | ClientUpdate (packet 0x9d) |
| Stash: server button packet | S14 | 1 | 1 | ServerUpdate (packet 0x3a) |
| Stash: charm rule | S15–S22 | 4 | 4 | Carry1 ×3 (set page, get page, can-put), InStash |
| Stash: set count | S23–S24 | 1 | 2 | SetFirstItem, SetNextItem — two call sites in `sGetSetItem`, far apart |
| Stash: inventory remove | S25 | 1 | 1 | A constant change in `RemoveItem` |
| Stash: network .d2x | S26–S40 | 8 | 8 | SendFiles, ReceiveFiles, LoadMP, SaveMP, SendNext, Receive, SaveClient |
| Extras: map and portals | E1–E6 | 3 | 3 | RegenMap, CowPortal, Nihlathak |
| Extras: life/mana | E7–E10 | 1 | 2 | Two sites in `DrawPanelLayout`, far apart (+0x63, +0x13d) |
| Extras: item level | E11–E14 | 2 | 2 | LoadItemDesc, ItemBuildSetItemTooltip |
| Extras: points a level | E15–E16 | 1 | 1 | Two adjacent calls in `PlayerStatsLevelUp` — one hook serves both |
| Extras: tables | E17–E19, E22 | 4 | 4 | RunesTxt, ExperienceTxt, TownFile, InventoryTxt |
| Extras: Battle.net off | E20–E21 | 1 | 1 | NoBattleNet |
| Extras: big stash panel | E23–E26 | 1 | 1 | TradeStash path substitution |
| Extras: mod files | E27–E28 | 1 | 1 | ModFile |
| Extras: shift limit | E29–E30 | 1 | 1 | ShiftLimit (in `InputStatScreenMouseUp`, separate from P4) |
| World event | W1–W4 | 4 | 4 | SpawnClone, ItemSold, Manage, AddClient |
| Uber quest: whole functions | U1–U5 | 5 | 5 | Way 3 / way 1, not way-2 hooks |
| Uber quest: spawn | U6 | 1 | 1 | SpawnUber |
| Commands | C1–C2 | 1 | 1 | Command |
| Stash UI | B1–B6 | 4 | 4 | StashButtons, StashPageName (both in `DrawInventory`), StashDown, StashUp |
| Panel UI | P1–P10 | 7 | 7 | StatsDraw, StatsDown, StatsUp, SkillsDraw, SkillButton label, SkillsDown, SkillsUp |
| **Total** | **64 code sites** | **57** | **63** | 58 way-2 hooks + 5 way-3/way-1 whole-function replacements |

The 34 stubs have no red equivalent: each stub's work moves into the hook at the site that jumped
to it. The two data stubs (E25, E26 — the "PlugY" and "%s\TradeStash" strings) become string
literals in the port's own code.

## The data addresses src/plugy reads and writes

Every fixed Game.exe data address in `src/plugy`, with its Redivivus name and the row proposed for
`src/red/red_globals.txt`. Addresses already covered by existing rows are marked; those with no red
equivalent by design are marked.

### Already covered by existing rows (no new row needed)

| Address | Used by | Existing row |
| --- | --- | --- |
| `0x007A6A70` | guest.h `kClientPlayerVa`, stash.cpp, stash_ui.cpp, world_event.cpp | `D2Client::UNIT::CUnit::pPlayerUnit` |
| `0x00744304` | guest.h `kDataTablesVa`, stash.cpp, stash_ui.cpp, pages.cpp | `D2Common::ITEMS::Items::sgptDataTable` |
| `0x0096D4F4` | extras.cpp `kInventoryTable` | `pTxtInventory` (round 2 row) |

### New rows added to src/red/red_globals.txt

The rows below are added in this task. Name spellings follow the round-2 rules (a namespace-scope
variable carries its namespaces; a static at file scope outside any namespace keeps its bare name).

| Address | Bytes | Used by | Redivivus name | Confidence |
| --- | --- | --- | --- | --- |
| `0x005531C0` | — | guest.h `kGetClient` | call wrapper, not a data row (see red_calls.cpp) | confirmed (.map) |
| `0x00622E70` | — | guest.h `kGetMaxGold` | call wrapper | confirmed (.map) |
| `0x006272B0` | — | guest.h `kAddPlayerStat` | call wrapper | confirmed (.map) |
| `0x00625480` | — | guest.h `kGetPlayerStat` | call wrapper | confirmed (.map) |
| `0x006253B0` | — | guest.h `kGetPlayerBaseStat` | call wrapper | confirmed (.map) |

guest.h's two data addresses (`kClientPlayerVa` `0x7A6A70`, `kDataTablesVa` `0x744304`) are already
rows. Its struct offsets (`kUnitType` etc.) are offsets inside structures, not roots — they stay
valid on 32-bit ARM and need no row.

### Data addresses used across src/plugy, proposed for when each file is divided

These are not added as rows in this task (the files that use them are not in the red build yet);
they are listed here as the boundary's work list. Confidence marks per the round-2 rules.

| Address | Used by | Proposed Redivivus name | Confidence |
| --- | --- | --- | --- |
| `0x007A6AAC` | ui.h `kMouseY` | `D2Client::UI::Path` mouse-Y global | probable (usage) |
| `0x007A6AB0` | ui.h `kMouseX` | `D2Client::UI::Path` mouse-X global | probable (usage) |
| `0x007A2858` | ui.h `kWindowStartX` | `D2Client::UI::ui::gnPanelOffsetX` | probable (usage) |
| `0x007A285C` | ui.h `kNegWindowStartY` | `D2Client::UI::ui` panel-Y-offset global | probable (usage) |
| `0x007C8CB8` | ui.h `kResolutionVa` | `D2Client::UI::ui` resolution-flag global | probable (usage) |
| `0x007BB638` | stash_ui.cpp `kInputCommand` | `D2Client::UI::Chat::gwszChatInputText` | probable (usage) |
| `0x007BB5E8` | stash_ui.cpp `kInputCommandLen` | `D2Client::UI::Chat` chat-input-length global | probable (usage) |
| `0x007BCE3C` | stash_ui.cpp `kStashDown` | stash-button-held mark (D2Client UI static) | uncertain (no name isolated) |
| `0x007BCE34` | stash_ui.cpp `kStashMarks[1]` | same family | uncertain |
| `0x007BCE38` | stash_ui.cpp `kStashMarks[2]` | same family | uncertain |
| `0x007BCE9C` | stash_ui.cpp `kStashMarks[3]` | same family | uncertain |
| `0x00724A48` | panel_ui.cpp `kStatButtons` | the character page's stat-button array (4×14 bytes) | probable (layout+usage) |
| `0x0096CA98` | extras.cpp `kRunesCount` | `D2Common::DATATBLS::ItemTbls::nTxtRunesSize.nSize` | probable (usage) |
| `0x0096CA9C` | extras.cpp `kRunesTable` | `D2Common::DATATBLS::ItemTbls::nTxtRunesSize.pTable` | probable (usage) |
| `0x0096C8A8` | extras.cpp `kExperienceTable` | `D2Common::DATATBLS::MonsterTbls::sgtDataTable.pTxtExperience` | probable (usage) |
| `0x00883D70` | extras.cpp `kPlayersVa` | the /players number global | confirmed — `PlayerCountOverride`, a file-scope static (Player.cpp:53); row in red_globals.txt (task 59, proposal 73) |
| `0x007A05C4` | stash.cpp `kClientCharName` | the client's character-name global | confirmed — `D2Game::Save::szSaveCharacterName` (Game.cpp:182 labels the definition `lpBuffer_007a05c4`); row in red_globals.txt (task 59) |

### No red equivalent by design

| Address | Used by | Why |
| --- | --- | --- |
| `0x006CBFE0`–`0x006CBFE8` | extras.cpp `kFlags`, `kFlagBigStash` | The port's own flag bytes in `.text` slack; in the red build they are variables in the port's own code, read by the hooks |
| `0x006CBF80`, `0x006CBF90` | extras.cpp (the TradeStash path strings) | Data the port wrote into `.text` slack; in the red build they are string literals in the port's own code |
| `0x006CC45C` | ui.h `kGetKeyStateAt` | An import slot for GetKeyState; in the red build the port calls the layer's own key-state through the boundary |

## The by-address calls src/plugy makes

Every game function `src/plugy` calls by its Game.exe address, with its Redivivus name (from the
`.cpp.map` files via `build/redivivus/bridge.md`'s ledger). The five guest.h calls are added as
wrappers in `src/red/red_calls.cpp` in this task; the rest are listed here as proposed for when
each file is divided. All are confirmed through the `.cpp.map` files (the bridge's ledger names
each at its exact address).

### Added to src/red/red_calls.cpp in this task (guest.h's calls)

| Address | Port name | Redivivus name, file | Convention |
| --- | --- | --- | --- |
| `0x005531C0` | `kGetClient` | `D2Game::UNIT::SUnit::UnitGetClient`, SUnit.cpp | FAST (ecx=unit, edx=file, stack={line}) |
| `0x00622E70` | `kGetMaxGold` | `D2Common::Units::Units::GetInventoryGoldLimit`, Units.cpp | STD (unit) |
| `0x006272B0` | `kAddPlayerStat` | `D2Common::Stats::StatsEx::AddUnitStat`, StatsEx.cpp | STD (unit, stat, amount, index) |
| `0x00625480` | `kGetPlayerStat` | `D2Common::Stats::StatsEx::StatsGetCurrentStat`, StatsEx.cpp | STD (unit, stat, index) |
| `0x006253B0` | `kGetPlayerBaseStat` | `D2Common::Stats::StatsEx::GetUnitStat`, StatsEx.cpp | STD (unit, stat, index) |

(`0x00552F60` `kGameGetObject` → `FindUnitFromTable` is already a wrapper.)

### Proposed for when each file is divided (not added in this task)

| Address | Port name | Redivivus name, file | Convention | Used by |
| --- | --- | --- | --- | --- |
| `0x00407050` | `kFogGetSavePath` | `Fog::Source::SFile::GetAndCreateSavePath`, SFile.cpp | FAST (ecx=buffer, edx=size) | commands.cpp, pages.cpp, stash.cpp |
| `0x0040B380` | `kFogMemAlloc` | `Fog::Memory::AllocClientMemory`, Memory.cpp | FAST (ecx=size, edx=file, stack={line, 0}) | stash.cpp |
| `0x0040B3C0` | `kFogMemDeAlloc` | `Fog::Memory::FreeClientMemory`, Memory.cpp | FAST (ecx=block, edx=file, stack={line, 0}) | stash.cpp |
| `0x0040B480` | `kFreeMem` | `Fog::Memory::FreeServerMemory`, Memory.cpp | FAST (ecx=pool, edx=block, stack={file, line, 0}) | stash.cpp |
| `0x00555600` | `kDestroyItem` | `D2Game::UNIT::SUnit::FreeServerUnit`, SUnit.cpp | FAST (ecx=game, edx=item) | stash.cpp |
| `0x00532240` | `kSaveSPChar` | `D2Game::PLAYER::PlayerSave::SaveToFile`, PlayerSave.cpp | FAST (ecx=game, edx=char, stack={a, b}) | stash.cpp |
| `0x00627E70` | `kItemQuality` | `D2Common::Items::Items::GetItemQuality`, Items.cpp | STD (item) | stash.cpp |
| `0x00629DA0` | `kItemUniqueId` | `D2Common::Items::Items::GetItemDataFileIndex`, Items.cpp | STD (item) | stash.cpp, stash_ui.cpp, world_event.cpp |
| `0x006335F0` | `kItemsBin` | `D2Common::DATATBLS::ItemTbls::ItemsGetLine`, ItemTbls.cpp | STD (class) | stash.cpp, stash_ui.cpp, pages.cpp, world_event.cpp |
| `0x0055CA40` | `kVerifyCarry1` | `D2Game::ITEMS::ItemMode::sCheckDuplicateQuestItem`, ItemMode.cpp | FAST (stack={item}; ebx=ItemsBIN, eax=first item) | stash.cpp |
| `0x0063B2C0` | `kInventoryFirstItem` | `D2Common::INVENTORY::Inventory::GetFirstItem`, Inventory.cpp | STD (inventory) | stash.cpp, stash_ui.cpp |
| `0x0063DFA0` | `kUnitNextItem` | `D2Common::INVENTORY::Inventory::GetNextItem`, Inventory.cpp | STD (item) | stash.cpp, stash_ui.cpp |
| `0x00628250` | `kItemGetPage` | `D2Common::Items::Items::GetContainingInventoryPage`, Items.cpp | STD (item) | stash.cpp, stash_ui.cpp |
| `0x0063AD90` | `kInvRemoveItem` | `D2Common::INVENTORY::Inventory::RemoveItem`, Inventory.cpp | STD (inventory, item) | stash.cpp |
| `0x0063BCC0` | `kInvAddItem` | `D2Common::INVENTORY::Inventory::PlaceItemAtCoords`, Inventory.cpp | STD (inventory, item, x, y, 0xc, client, page) | stash.cpp |
| `0x005335E0` | `kLoadInventory` | `D2Game::PLAYER::PlayerSave::PlrSaveLoadItemListFromStream`, PlayerSave.cpp | FAST (ecx=game, edx=char, stack={data, 0x60, max, 0, &read}) | stash.cpp |
| `0x006313E0` | `kSaveItem` | `D2Common::Items::Items::SerializeItem`, Items.cpp | STD (item, data, max, 1, 1, 0) | stash.cpp |
| `0x0053B280` | `kSendPacket` | `D2Game::GAME::SCmd::sQueuePacketForClient`, SCmd.cpp | FAST (edi=client, stack={data, size}) | stash.cpp, world_event.cpp |
| `0x0052CA10` | `kSaveGameFn` | `D2Game::GAME::Server::SaveAllPlayers`, Server.cpp | FAST (ecx=game) | commands.cpp |
| `0x004833E0` | `kGetCharStatsBin` | `D2Common::DATATBLS::DataTbls::InvGetCharStatsTxtLine`, DataTbls.cpp | FAST (ecx=class) | points.cpp, panel_ui.cpp, pages.cpp |
| `0x00647280` | `kSetSkillBaseLevel` | `D2Common::Skills::Skills::AddSkill`, Skills.cpp | STD (unit, skill, level, remove, file, line) | points.cpp |
| `0x006442A0` | `kGetSkillLevel` | `D2Common::Skills::Skills::GetSkillLevel`, Skills.cpp | STD (unit, skill data, with bonus) | points.cpp |
| `0x00646CA0` | `kGetSkillCost` | `D2Common::Skills::Skills::D2GetSkillCalc`, Skills.cpp | STD (unit, skpoints, skill, level) | points.cpp |
| `0x0053C4A0` | `kSetSkillOnClient` | `D2Game::GAME::SCmd::SendSetSkillLevel`, SCmd.cpp | FAST (ecx=client, edx=unit, stack={skill, level, remove}) | points.cpp |
| `0x005A09E0` | `kSpawnSuperUnique` | `D2Game::Monsters::Monsters::sSpawnMonsterInternal`, Monsters.cpp | FAST (edi=game, ebx=which, stack={room, 0, x, y, -1, 0}) | world_event.cpp, uber_quest.cpp |
| `0x006280A0` | `kTestFlags` | `D2Common::Items::Items::CheckItemFlag`, Items.cpp | STD (unit, flags, line, file) | world_event.cpp |
| `0x0052E860` | `kGetGameByClient` | `D2Game::GAME::Server::QServerFindAndLockGame`, Server.cpp | FAST (ecx=client id) | world_event.cpp |
| `0x0052C550` | `kAddClient` | `D2Game::GAME::Server::IsClientAllowedToJoin`, Server.cpp | FAST (ecx=client id) | world_event.cpp |
| `0x00668600` | `kCompileCubeInput` | `D2Common::Txt::Cube::sParseInputItem`, Cube.cpp | FAST (eax=text, stack={cubeinput}) | world_event.cpp |
| `0x00629BB0` | `kCheckItemType` | `D2Common::Items::Items::ITEMSIsA`, Items.cpp | STD (item, type) | world_event.cpp |
| `0x00620BB0` | `kGetRoom` | `D2Common::Units::Units::UnitGetRoom`, Units.cpp | STD (unit) | uber_quest.cpp |
| `0x0061A1B0` | `kGetLevelId` | `D2Common::Dungeon::Dungeon::DrlgRoomGetLevelIdFromRoom`, Dungeon.cpp | STD (room) | uber_quest.cpp |
| `0x00620870` | `kGetPosition` | `D2Common::Units::Units::GetCoords`, Units.cpp | STD (unit, &position) | uber_quest.cpp |
| `0x0064E810` | `kGetDropRoom` | `D2Common::Collisn::Collisn::GetFreeCoordinatesWithFieldCoords`, Collisn.cpp | STD (room, &in, &out, 3, 0x3e01, 0xc01, 0) | uber_quest.cpp |
| `0x00463740` | `kTestPositionInRoom` | `D2Common::Collision::DungeonFindRoomGame`, Collision.cpp | FAST (ecx=room, edx=x, stack={y}) | uber_quest.cpp |
| `0x00555230` | `kCreateUnit` | `D2Game::UNIT::SUnit::CreateUnit`, SUnit.cpp | FAST (ecx=type, edx=id, stack={x, y, game, room, 1, 1, 0}) | uber_quest.cpp |
| `0x00624690` | `kCommon10572` | `D2Common::Units::Units::ChangeAnimMode`, Units.cpp | STD (object, 1) | uber_quest.cpp |
| `0x0056CF40` | `kLinkPortal` | `D2Game::Skills::SkillsServer::LinkPortal`, SkillsServer.cpp | FAST (ecx=game, stack={object, to level, from level}) | uber_quest.cpp |
| `0x006222C0` | `kGetObjectFlags` | `D2Common::Units::Units::GetObjectPortalFlags`, Units.cpp | STD (object) | uber_quest.cpp |
| `0x00622300` | `kSetObjectFlags` | `D2Common::Units::Units::SetObjectPortalFlags`, Units.cpp | STD (object, flags) | uber_quest.cpp |
| `0x0061AED0` | `kCommon11084` | `D2Common::Dungeon::Dungeon::ToggleHasPortalFlagRoom`, Dungeon.cpp | STD (room, 0) | uber_quest.cpp |
| `0x005B2F20` | `kSpawnMonster` | `D2Game::Monster::Create::SpawnMonsterAtRoomPos`, Create.cpp | FAST (ecx=game, edx=room, stack={x, y, id, mode, 1, 0}) | uber_quest.cpp |
| `0x00542B40` | `kRoomSpawns` | `D2Game::Unit::SUnitInactive::RoomInit`, SUnitInactive.cpp | FAST (ecx=game, edx=room) | uber_quest.cpp |
| `0x005DEAD0` | `kMonsterUseSkill` | `D2Game::Monster::Ai::AiTactics::UnitCastSkill`, AiTactics.cpp | FAST (ecx=game, edx=monster, stack={arg, skill, target, x, y}) | uber_quest.cpp |
| `0x005DEB60` | `kMonsterMove` | `D2Game::Monster::Ai::AiTactics::StartMonsterMove`, AiTactics.cpp | FAST (ecx=game, edx=monster, stack={target, 2, x, y, 1, 0}) | uber_quest.cpp |
| `0x005F78B0` | `kMephAI` | `D2Game::Monster::AI::ThinkMephisto`, AI.cpp | FAST (ecx=game, edx=monster, stack={args}) | uber_quest.cpp |
| `0x005E9170` | `kDiabloAI` | `D2Game::Monster::AI::ThinkDiablo`, AiThink4.cpp | FAST (ecx=game, edx=monster, stack={args}) | uber_quest.cpp |
| `0x005FCFE0` | `kBaalAI` | `D2Game::Monster::AI::Baal::ThinkBaalCrab`, Baal.cpp | FAST (ecx=game, edx=monster, stack={args}) | uber_quest.cpp |
| `0x006281E0` | `kGetItemLevel` | `D2Common::Items::Items::GetItemDataItemLevel`, Items.cpp | STD (item) | extras.cpp |
| `0x004521C0` | `kSetColorPopup` | `D2Client::UI::ui::AppendAsWideChar`, ui.cpp | FAST (ecx=wide text, edx=colour) | extras.cpp |
| `0x00517079` | `kReadFile` | `D2Hell::D2HellRoot::D2FileAllocAndLoadD2File`, D2HellRoot.cpp | FAST (ecx, edx=file name, stack={&size, file, line}) | extras.cpp |
| `0x004E4D80` | `kPrintStat` | `D2Client::UI::mods::sItemStatCostDescFuncDGrpFunc`, mods.cpp | FAST (esi=wide text out, stack={unit, stats, stat, index, value}) | pages.cpp |
| `0x00524E20` | `kStringFromString` | `D2Lang::StrTable::strtable::GetStringByKey`, strtable.cpp | FAST (ecx=key) | pages.cpp |
| `0x00524A30` | `kStringFromIndex` | `D2Lang::StrTable::strtable::GetLocaleString`, strtable.cpp | FAST (ecx=index) | pages.cpp, stash_ui.cpp |
| `0x00639CB0` | `kGetNbRunes` | `D2Common::DATATBLS::ItemTbls::GetRuneTableSize`, ItemTbls.cpp | STD () | pages.cpp |
| `0x00639D60` | `kGetRunesBin` | `D2Common::DATATBLS::ItemTbls::GetRunewordTxtRecord`, ItemTbls.cpp | STD (id from 1) | pages.cpp |
| `0x00555C90` | `kGetItemTypesBin` | `D2Common::Items::Items::GetLine`, Items.cpp | FAST (ecx=type) | pages.cpp |
| `0x006372C0` | `kGetGemsBin` | `D2Common::DATATBLS::ItemTbls::GemsGetLine`, ItemTbls.cpp | STD (gem) | pages.cpp |
| `0x004F6300` | `kFillArea` | `D2gfx::Src::D2GFX::DrawSolidRectEx`, D2GFX.cpp | STD (x1, y1, x2, y2, colour, translucency) | pages.cpp |
| `0x00455F20` | `kTogglePage` | `D2Client::UI::ui::SetUIFlag`, ui.cpp | FAST (ecx=page, edx, stack={0}) | pages.cpp, stash_ui.cpp |
| `0x0066A1B0` | `kGetCubeMain` | `D2Common::Txt::Cube::GetRecipeByIndex`, Cube.cpp | STD (row) | pages.cpp |
| `0x0066A200` | `kGetNbCubeMain` | `D2Common::Txt::Cube::GetRecipeCount`, Cube.cpp | STD () | pages.cpp |
| `0x004788B0` | `kLoadImage` | `D2Client::Core::Archive::ImageLoadDC6Ex`, Archive.cpp | FAST (ecx=file name, edx=0) | ui.h |
| `0x004F6480` | `kPrintImage` | `D2gfx::Src::D2GFX::DrawImage`, D2GFX.cpp | STD (draw info, x, y, -1, 5, 0) | ui.h |
| `0x00502320` | `kPrintString` | `D2Win::Src::D2WinFont::D2WinFontDrawText`, D2WinFont.cpp | FAST (ecx=wide text, edx=x, stack={y, colour, 0}) | ui.h, stash_ui.cpp, pages.cpp |
| `0x00502280` | `kPrintPopup` | `D2Win::Src::D2WinFont::TextTooltipSetAttributes`, D2WinFont.cpp | FAST (ecx=wide text, edx=x, stack={y, colour, centred}) | ui.h, pages.cpp |
| `0x00501820` | `kGetPixelLen` | `D2Win::Src::D2WinFont::DrawText0`, D2WinFont.cpp | FAST (ecx=wide text) | ui.h, stash_ui.cpp, pages.cpp |
| `0x00502EF0` | `kSetFont` | `D2Win::Src::D2WinFont::SetAndReturnLastFont`, D2WinFont.cpp | FAST (ecx=font) | ui.h, pages.cpp, panel_ui.cpp |
| `0x00454600` | `kLoadBuySelBtn` | `D2Client::UI::ui::GetBuySellBtnDC6`, ui.cpp | STD () | ui.h, stash_ui.cpp, panel_ui.cpp, pages.cpp |
| `0x004B9A00` | `kPlaySound` | `D2Client::Sound::SoundInst::SoundPlaySound`, SoundInst.cpp | FAST (ecx=sound, edx=0, stack={0, 0, 0}) | ui.h |
| `0x00420290` | `kFreeWinMessage` | `Storm::StormRoot::SMsgBreakHandlerChain`, StormRoot.cpp | STD (message) | ui.h, panel_ui.cpp |
| `0x00463DD0` | `kGetClientPlayer` | `D2Client::UNIT::CUnit::GetPlayerUnitUI`, CUnit.cpp | STD () | ui.h, stash_ui.cpp, panel_ui.cpp, pages.cpp |
| `0x0052AE50` | `kSendToServerData` | `D2Net::Src::Client::SendPacketAfterChecks`, Client.cpp | STD (size, 0, data) | stash.cpp |
| `0x0052B330` | `kSendToClientData` | `D2Net::Src::Server::SendPacketToClient`, Server.cpp | STD (0, client id, data, size) | stash.cpp |
| `0x0045C850` | `kReceivePacket` | `D2Client::GAME::SCmd::SCmdConnectionState`, SCmd.cpp | FAST (ecx=packet, edx=size) | stash.cpp |
| `0x00478350` | `kSendToServer` | `D2Client::GAME::Msg::sD2GSSend`, Msg.cpp | FAST (edi=size, stack={data}) | stash.cpp |

## Per-file division: what stays shared and what is AOT glue

The pattern is `src/game/automap.cpp` with `automap_mem.h`, `automap_aot.cpp`,
`src/red/include/game/automap_mem.h` and `src/red/red_automap.cpp`: the logic stays once, the AOT
glue (registers, `native_entry`, `apply_sites`, guest memory by offset) moves to the AOT side, and
the red side gets a thin file that answers the same entry points through the boundary.

| File | Lines | PlugY logic (shared, stays) | AOT glue (moves) | Size |
| --- | --- | --- | --- | --- |
| `stash.cpp` | 1–1697 | Lines 24–1554: the `Stash`/`Player` structures, `player_of`, all the InfinityStash.cpp functions (`first_stash_item` through `swap_stash`), `server_command`, the file format code (`load_custom_data`, `save_custom_data`, `extended_bytes`, `Buffer`, `Loaded`), the network .d2x code, `server_packet`, `send_command` | Lines 1556–1697: `install_stash` (22 `native_entry` + `apply_sites` calls), `set_stash`, `take_load_notice`, `set_stash_limits`, `stash_ask`, `stash_frame`, `stash_client_frame`, `stash_view`, `stash_lines`; also the `Cpu &` parameter on every function and `guest.h`'s `std_call`/`fast_call`/`rd8`/`wr8`/`Below`/`Saved` | large (~1550 lines logic, ~150 lines glue) |
| `stash_ui.cpp` | 1–326 | Lines 20–300: `rect_of`, `button_at`, `load_pictures`, `name_by_content`, `page_name`, the four natives' bodies | Lines 302–326: `install_stash_ui` (4 `native_entry` + `apply_sites`); the `Cpu &` parameter and `guest.h` helpers throughout | medium (~280 lines logic, ~46 lines glue) |
| `panel_ui.cpp` | 1–228 | Lines 18–200: `stat_button`, `page_button`, `skill_button`, the six natives' bodies | Lines 202–228: `install_panel_ui` (6 `native_entry` + `apply_sites`); the `Cpu &` parameter and `guest.h` helpers | medium (~180 lines logic, ~48 lines glue) |
| `pages.cpp` | 1–605 | Lines 20–560: the `kTypes`/`kStatLines`/`kBreakpoints` tables, `narrow`, `type_name`, `page_rect`, `print`, `stat_line`, `breakpoints`, `rune_words`, the cube-listing code, `pages_go`, `pages_list_cube`, `pages_draw`, `pages_down`, `pages_up` | The `Cpu &` parameter and `guest.h` helpers throughout; no `install_*` (pages has no sites of its own) | large (~540 lines logic, ~65 lines glue) |
| `points.cpp` | 1–108 | Lines 14–90: `unassign`, `unassign_skills`, `points_command` | Lines 92–108: `set_points`, `stat_points_on`, `skill_points_on`; the `Cpu &` parameter and `guest.h` helpers | small (~76 lines logic, ~32 lines glue) |
| `extras.cpp` | 1–370 | Lines 20–340: the seven natives' bodies, the `.incbin` picture data, `write_file`, `panel_file`, `plugy_picture`, `toggle_life_mana`, `extras_of`, `extras_frame` | Lines 342–370: `install_extras` (8 `native_entry` + `apply_sites`), `set_extras`; the `Cpu &` parameter and `guest.h` helpers; the flag-byte writes at `0x6cbfe0` | medium (~320 lines logic, ~50 lines glue) |
| `world_event.cpp` | 1–212 | Lines 20–190: `start`, `broadcast`, the four natives' bodies, the event's state | Lines 192–212: `install_world_event` (4 `native_entry` + `apply_sites`), `set_world_event`; the `Cpu &` parameter and `guest.h` helpers | medium (~170 lines logic, ~42 lines glue) |
| `uber_quest.cpp` | 1–369 | Lines 20–340: `for_game`, `hell`, `position_of`, `spawn_super_unique`, `in_room`, `open_portal`, the six natives' bodies, `count_monsters`, `spawn_monster`, `summon`, `in_circle`, `ai_of`, `use_skill`, `move_to`, the quest's state | Lines 342–369: `install_uber_quest` (6 `native_entry` + `apply_sites`), `set_uber_quest`; the `Cpu &` parameter and `guest.h` helpers | large (~320 lines logic, ~49 lines glue) |
| `commands.cpp` | 1–204 | Lines 20–170: `starts`, `save_path`, `rename_character`, `command`, `command_native`'s body, `commands_server` | Lines 172–204: `install_commands` (1 `native_entry` + `apply_sites`), `set_commands`; the `Cpu &` parameter and `guest.h` helpers | small (~150 lines logic, ~54 lines glue) |
| `guest.h` | 1–78 | Lines 16–30: the game's addresses and struct offsets as **named constants** (these become the boundary's rows and calls) | Lines 32–78: `std_call`, `fast_call`, `rd8`, `wr8`, `Saved`, `Below` — all AOT glue (registers, guest stack) | small (the constants stay as names; the helpers move) |
| `ui.h` | 1–120 | Lines 14–30: the game's drawing-call addresses as **named constants** | Lines 32–120: `rx`, `ry`, `big`, `on`, `mouse_on`, `wide`, `popup`, `load_picture`, `draw`, `key_held`, `click_of`, `take_click` — all call the game through `Cpu &` | small (the constants stay; the helpers move to the boundary) |
| `d2_funcs.inc` | 1–144 | The name→address table (PlugY's D2Funcs.h) | All of it — in the red build the names are called directly, no address table needed | generated; not carried |
| `strings.inc` | 1–222 | PlugY's own strings (data) | None — pure data, carries as it is | generated; carries |

### What stops each file compiling in the red build as it is

| What | Where | Why it stops |
| --- | --- | --- |
| `"runtime/cpu.h"` — `d2rt::Cpu` | every `.cpp`, every function signature | The AOT build's CPU emulation; the red build has no guest CPU — `src/red/include/runtime/cpu.h` provides a stand-in |
| `"runtime/rt_host.h"` — `rt::native_entry`, `rt::logf`, `rt::net_role`, `rt::host_path`, `rt::host_path_changed` | every `install_*`; `rt::logf` throughout | `rt::native_entry` registers a native the AOT recompiler calls; the red build has no natives — the hooks replace them. `rt::logf`/`rt::host_path` are the port's own services and carry over |
| `"game/native_sites.h"` — `game::apply_sites` | every `install_*` | Patches Game.exe's code at fixed addresses; the red build has no Game.exe to patch |
| `guest.h`'s `std_call`/`fast_call`/`rd8`/`wr8`/`Below`/`Saved` | throughout | Register manipulation and guest-stack allocation; the red build calls through `red::calls[]` and reads through `red::globals[]` |
| Direct `c.read_u32(va)` / `c.write_u32(va, v)` at fixed addresses | throughout | Guest-memory access by address; the red build reads through the boundary |
| The flag bytes at `0x6cbfe0`–`0x6cbfe8` | extras.cpp | The port's own bytes in `.text` slack; in the red build they are the port's own variables, read by the hooks |

## The order to attach

H1 and G2 first: a character with stash pages must not load without them (docs/red-parity.md).

1. **The boundary first** (K3): the `red_globals.txt` rows and `red_calls.cpp` wrappers — every
   PlugY file depends on them. Small.
2. **H1 + G2: the stash** (`stash.cpp`, `stash_ui.cpp`). The stash hooks (S1–S40 grouped), the
   file formats (`.d2x`, `.sss` — they carry over unchanged), the load-refusal (G2). Large.
   Without this, a character with pages loads and loses items.
3. **H2: the panel buttons and points** (`panel_ui.cpp`, `points.cpp`, `pages.cpp`). The panel-ui
   hooks (P1–P10), the points logic, the pages. Medium–large. Depends on H1's boundary work.
4. **H3: the extras** (`extras.cpp`). The extras hooks (E1–E30 grouped), each feature small–medium
   alone. Large in all. Depends on the boundary; some features read at the start (rune words,
   experience, Cain, big stash).
5. **H4: the World Event and the Uber Quest** (`world_event.cpp`, `uber_quest.cpp`). 4 + 6 hooks.
   Medium each. Depends on H3's boundary work.
6. **H5: the chat commands** (`commands.cpp`). 1 hook plus the keyboard (B6). Medium. Depends on
   B6, H1.
7. **H6: PlugY in a network game** (the .d2x transfer sites S26–S40, `PORTING.md`'s network rows).
   Medium. Depends on I1, H1.

## The ten things I am least sure of

1. **The mouse and window globals** (`0x7A6AAC`, `0x7A6AB0`, `0x7A2858`, `0x7A285C`, `0x7C8CB8`).
   Named by usage alone — the UI code reads them for exactly what the port reads them for — but the
   address pairing is not provable from source alone. If wrong, every button rectangle lands in the
   wrong place.
2. **The stash-button mark globals** (`0x7BCE34`–`0x7BCE9C`). No Redivivus name isolated; the port
   writes them to leave the game's handler as PlugY's stub does. In the red build the hooks return
   early instead, so these may not be needed at all — but if they are, they are unnamed.
3. **The stat-button array** (`0x724A48`). Named by layout (4 entries of 14 bytes) and usage (the
   character page's stat buttons), but the base address is not provable from source alone.
4. **The /players global** (`0x883D70`). No Redivivus name isolated; the port writes it directly.
   In the red build this should become a call of the named `CommandPlayersX` (`0x535780`) instead of
   a write — but that changes the port's code, not just the boundary.
5. **The chat input buffer** (`0x7BB638`, `0x7BB5E8`). Named by usage (the chat's input text and
   length), but the exact pairing is not provable; the buffer's size is assumed.
6. **The runes and experience table globals** (`0x96CA98`, `0x96CA9C`, `0x96C8A8`). Named by usage
   (the tables `AllocTxtRunes` and `AllocTxtExperience` compile and store), but the address pairing
   rests on the table-record region, not on a source comment.
7. **The two `UpdateItem` sites in `SendUpdatedItemsToClient`** (S8, S9). Both are calls of
   `FindUnitFromTable` in the same function; whether the source has them as two separate calls (two
   hooks) or one inlined path (one hook) was not verified against the source line by line.
8. **The `ProcessClientMessageGameSetup` sites** (S27 at +0x14, W4 at +0x1d1). Very far apart in the
   function; assumed to be two separate hooks, but the source was not read closely enough to confirm
   there is no single choke point.
9. **The five whole-function replacements** (U1–U5). Whether way 3 (link-time replacement) or way 1
   (a patch replacing the body) is the right mechanism for the red build is #206's open measurement
   (J4), not settled here.
10. **The calling conventions of the proposed wrappers.** Each is declared as the port's call site
    uses it (STD/FAST from `d2_funcs.inc` and the port's own comments), but the Redivivus source's
    own declaration may differ in argument order or type; each wrapper needs checking against the
    source when it is first compiled — the same caveat `red-accessors.md` gives for the controls'
    wrappers.
