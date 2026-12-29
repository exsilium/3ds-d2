# What the port reads of the game, named in Redivivus' source: the accessors for the controls

Issue #206, row C7 and the rows that depend on it (C3–C6, B1, B5, B6, J1). Every address the port's
controls layer reads or writes at a fixed Game.exe 1.14d address, and every game function it calls by
address, with its name in Redivivus' source (`third_party/redivivus`, MIT). The red build has no
Game.exe, so each of these becomes a read of a named variable or a struct field, and each call a call
of a named function. The first accessor drafted from this map is `src/red/red_state.cpp`.

Files cataloged (the task's list): `src/game/d2_state.cpp`, `d2_units.cpp`, `d2_menus.cpp`,
`menu_nav.cpp`, `d2_walk.cpp`, `item_pick.cpp`, `gold_pickup.cpp`, `auto_target.cpp`, `osk.cpp`,
`second_screen.cpp`, `autoplay.cpp`. Of these, **menu_nav.cpp, auto_target.cpp, osk.cpp,
second_screen.cpp and autoplay.cpp read no Game.exe address directly**: they are pure geometry or
consume `GameState` / `AimWorld` / `MenuWorld` produced by the files above (`autoplay.cpp` also calls
`player_act()`/`player_level()`/`find_unit()`/`find_preset()` from `d2_units.cpp`). The task's
parenthetical attributions sit one layer up: the item-name rectangles `0x7C54A0` are read in
`d2_units.cpp` (`GameAimWorld::view`) and consumed by `auto_target.cpp` through `AimWorld`; the UI
table and panel rectangles are read in `d2_state.cpp`/`d2_menus.cpp` and consumed by
`second_screen.cpp` through `GameState`/`MenuWorld`; `osk.cpp` takes `edit_focus` from `GameState`.
`d2_state.cpp` also calls `cinematic_playing()` (`cinematics.cpp`), which is a host-side atomic flag,
not a game address.

## Counts

- **59 fixed addresses** cataloged in the named files: **16 code addresses** (13 by-address calls,
  1 function address compared as a value, 1 native site the file installs, 1 layout-check code read)
  and **43 data roots** (a global the port reads or writes; struct-field offsets inside them are
  listed separately below).
- **Found in Redivivus by name: 45 of 59.** All 13 calls, the compared function, the site's
  containing function and the check's containing function (16 code addresses, all named through the
  `.cpp.map` files); 29 data roots named with high or probable confidence.
- **Not found by name: 14** — listed at the end with what was tried. Two of them (`0x6DA7CC`,
  `0x6DA72C`, the gold dialog's vtable pointers; `0x6CB5A8`, the pickup's scratch word) have **no
  Redivivus equivalent by design**, not by gap: in a build from source a vtable is the compiler's and
  a scratch word is a local variable.
- **Round 2 (task 20) update:** 18 rows added to src/red/red_globals.txt (35 data rows total),
  naming 11 of the 14 not-found roots and settling the gold mode's which-of-two; the calls are
  written in src/red/red_calls.cpp (11 wrappers in the table, 2 static listed). See the round-2
  addendum at the end; the counts above are round 1's.
- **Layout differs or could not be compared: 6 rows** (marked in the table): the UI table's length
  (40 dwords read vs 38 declared) and its id `0x0E` (port: "add-socket"; Redivivus: `Cash`), the
  dynamic path's `+0x08` (port: world pixel; Redivivus: `ScreenPos`), the animated-image form type
  (port checks type 2; Redivivus' enum says `FORM_AnimImage = 3`), the D2Win focus global's exact
  address pairing, and the client-vs-server unit hash tables.

## How the mapping was made, and how much to trust it

Redivivus does not record its data globals' 1.14d addresses in a parseable form (task 14 found the
same for its ledger: the `.cpp.map` files name function starts only). So:

- **Code addresses** are named through Redivivus' `.cpp.map` files (address → function, file,
  namespace) — exact, no inference. Mid-function addresses (the check at `0x45B44E`, the site at
  `0x52D96C`, the comment-only addresses) are attributed to their containing function by nearest
  preceding start.
- **Data roots** are named by three kinds of evidence, marked per row: **layout** (the port's offsets
  match a declared struct field-for-field), **usage** (Redivivus' own code uses the global for exactly
  what the port reads it for), **order** (declaration order in `Source/globals/*.cpp` or the module's
  `.cpp` reproduces the port's addresses exactly). d2spec's `re/symbols.csv` (4,609 rows) was
  consulted for every address; it names 12 of them with its own names (quoted where useful) and was
  the hint for several searches. Redivivus' source comments carrying 1.14d addresses (385 of them)
  cover none of these addresses.
- Confidence marks: **confirmed** (layout+usage+order agree), **probable** (semantics and one other
  evidence agree; the exact address pairing is not provable from source alone), **uncertain** (best
  candidate, could not be verified).

## The table: code addresses

| Address | Port file:line | What the port calls it / does | Redivivus name, file, declared type | Confidence |
| --- | --- | --- | --- | --- |
| `0x00462D00` | d2_walk.cpp:11 `kClickMap` | call, fastcall: ecx=0 (left down), edx=x, stack y, run flag; the walk routine | `ClickMap`, `Source/D2Client/Unit/Player.cpp`, `D2Client::UNIT::Player` | confirmed (.map) |
| `0x00466FE0` | d2_walk.cpp:11 `kClearSelectedUnit` | call before and after the walk click | `ClearSelectedUnit`, `Source/D2Client/Game/Select.cpp`, `D2Client::GAME::Select` | confirmed (.map) |
| `0x00462920` | d2_walk.cpp:11 `kClearRecursionClick` | call around the walk click | `ClearRecursionClick`, `Source/D2Client/Unit/Player.cpp` | confirmed (.map) |
| `0x00487A10` | d2_walk.cpp:41 `kSetShopPage` | call with the tab number; the shop-tab routine | `SetShopPageFromNpc`, `Source/D2Client/UI/Inv.cpp`, `D2Client::UI::Inv` | confirmed (.map) |
| `0x0049C760` | d2_walk.cpp:66 `kSetArea` | call with eax=act; the waypoint-act routine | `sSetWaypointArea`, `Source/D2Client/UI/Waypoint.cpp`, `D2Client::UI::Waypoint` | confirmed (.map) |
| `0x0049C7F0` | d2_walk.cpp:66 `kPopulate` | call after the act is chosen | `PopulateList`, `Source/D2Client/UI/Waypoint.cpp` | confirmed (.map) |
| `0x0048C060` | item_pick.cpp:16 `kNameBuild` | call: ecx=item, edx=wide buffer, stack=length; the client's name of an item | `GetItemName`, `Source/D2Client/UI/Inv.cpp`, `D2Client::UI::Inv` | confirmed (.map) |
| `0x0062B400` | item_pick.cpp:17, gold_pickup.cpp:24 `kItemType` | call (item): 4 is gold | `GetItemDataType`, `Source/D2Common/Items/Items.cpp`, `D2Common::ITEMS::Items` | confirmed (.map) |
| `0x00552F60` | item_pick.cpp:18, gold_pickup.cpp:23 `kFindUnit` | call: ecx=game, edx=type, stack=id; the server's unit | `FindUnitFromTable`, `Source/D2Game/Unit/SUnit.cpp`, `D2Game::UNIT::SUnit` | confirmed (.map) |
| `0x0052D310` | gold_pickup.cpp:22 `kSweep` | call, the game in edi; the frame's expiry sweep | `sFreeUnusedItemsPeriodic`, `Source/D2Game/Game/Server.cpp`, `D2Game::GAME::Server` | confirmed (.map) |
| `0x00641530` | gold_pickup.cpp:25 `kDistance` | call (unit, unit); a pickup's reach | `GetDistanceBetweenUnits`, `Source/D2Common/Collision.cpp` | confirmed (.map) |
| `0x00622B50` | gold_pickup.cpp:26 `kLineBlocked` | call (unit, unit, mask 0x804); the pickup's line test | `TestCollisionBetweenInteractingUnits`, `Source/D2Common/Units/Units.cpp` | confirmed (.map) |
| `0x00563560` | gold_pickup.cpp:27 `kPickup` | call: ecx=game, edx=player, stack id, out; into the inventory | `PickToInventory`, `Source/D2Game/Items/ItemMode.cpp`, `D2Game::ITEMS::ItemMode` | confirmed (.map) |
| `0x005005B0` | d2_menus.cpp:240 `kAnimatedDrawFn` | compared as a value against a control's `+0x1C` draw function (not called) | `Draw`, `Source/D2Win/D2WinAnimImage.cpp`, `D2Win::D2WinAnimImage` | confirmed (.map); see layout note on form types |
| `0x0052D96C` | gold_pickup.cpp `install_gold_pickup` (site `gold_pickup` in native_sites_table.h:429) | the native site: ServerGameLoop+0xFC, where the sweep call is replaced | containing function `ServerGameLoop`, `Source/D2Game/Game/Server.cpp` (+0xFC) | confirmed (.map, nearest start) |
| `0x0045B450` | d2_state.cpp:17 `kCheckVa` | reads 4 bytes of code (the operand of the `mov` at `0x45B44E`) and wants `0x007A5204`: a cheap 1.14d layout check | containing function `DrawUpdateMouseWorldOffsets`, `Source/D2Client/UI/Path.cpp` (start `0x45B440`); **no red equivalent** — in a build from source the layout is the compiler's, the check becomes unnecessary | confirmed (.map); check itself not applicable |

Comment-only addresses in the named files, resolved for completeness: `0x4C0860` fills the item-label
table inside `DrawAltItems` and `0x4C06B0` reads the rectangles inside `DrawGroundItemTooltip`
(both `Source/D2Client/UI/ShowItems.cpp`); `0x49CBAA` (acts reached) is inside `DrawWaypoint`
(`Source/D2Client/UI/Waypoint.cpp`); `0x620B11` (static path) inside `InitStaticPath`
(`Source/D2Common/Units/Units.cpp`); `0x466870` (the cursor's search tests) is `HitTestScreen`
(`Source/D2Client/Unit/CUnit.cpp`); `0x6E10E0` (the Game struct's unit-table offsets) is a data
address d2spec names `g_UnitHashOffsets` — not resolved in Redivivus.

## The table: data roots

| Address | Port file:line | What the port reads/writes (size, type) | Redivivus name, file:line, declared type | Confidence |
| --- | --- | --- | --- | --- |
| `0x007A5204` | d2_state.cpp:18 `kCheckWant` | the value the check wants; a dword written by `DrawUpdateMouseWorldOffsets` | probable `gnMouseWorldXBorder`, static local in `DrawUpdateMouseWorldOffsets`, `Source/D2Client/UI/Path.cpp:207` (the function's first store) | probable; **round 2: no table row** — the port never reads this address as data (red_globals.cpp's `layout_check` answers the check); the nm -C name would be `D2Client::UI::Path::DrawUpdateMouseWorldOffsets()::gnMouseWorldXBorder` (addendum) |
| `0x007A6A70` | d2_state.cpp:19, d2_units.cpp:15, item_pick.cpp:20, gold_pickup.cpp:30 `kPlayerUnitVa` | dword: the player unit pointer; non-null while a game runs | `pPlayerUnit`, `D2UnitStrc*`, `D2Client::UNIT::CUnit` — `Source/globals/D2Client.cpp:1630`, extern `Source/D2Client/D2Client.globals.h:132` (d2spec: `g_ClientPlayer`) | confirmed (usage+order) |
| `0x007A27C0` | d2_state.cpp:20, d2_menus.cpp:32 `kUiTableVa` | 0x28 dwords: UI state table, one per panel id, non-zero = open | `GFX_bShowUIFlag`, `D2UIFlagStrc` (38 `BOOL`s), `D2Client::UI::Draw` — `Source/globals/D2Client.cpp:112`, extern `D2Client.globals.h:262`; used indexed as `(&GFX_bShowUIFlag.Game)[eUI]` in `Source/D2Client/UI/ui.cpp:3940` | confirmed (layout+usage); **layout differs**: port reads 40 dwords, struct declares 38; port's id `0x0E` "add-socket" vs Redivivus field `Cash` at `+0x38` |
| `0x007A27F4` | d2_units.cpp:385 `kItemsShownVa` | dword: UI flag `0x0D`, item names shown (Alt) | `GFX_bShowUIFlag.AltShowItems` — the same root `+0x34`; gates the item labels in `ui.cpp:4867,6370` | confirmed (it is the table row above, not a separate root) |
| `0x007D55C8` | d2_state.cpp:21 `kFocusVa` | dword: D2Win's focused control; then the control's `+0x00` type dword, 1 = edit box | `pFormSecond`, `D2ControlStrc*`, `D2Win::Src::D2WinMain` — `Source/globals/D2Win.cpp:613`; `SetFocusedControl` sets it (`Source/D2Win/Src/D2WinMain.cpp:298`) | probable; **pairing not address-verified** (declaration order would put it 4 bytes off) |
| `0x007A5E70` | d2_units.cpp:16, item_pick.cpp:20, gold_pickup.cpp:30 `kUnitTablesVa` | 6×128 dwords: the unit hash tables, index `type*128+bucket`; types 1,2,4,5 used | `ClientSideUnitHashTables[6][128]`, `D2UnitStrc*`, `D2Client::UNIT::CUnit` — `Source/globals/D2Client.cpp` (CUnit block) | probable; **client vs `ServerSideUnitHashTables` not provable from source** — paired by the port's own comment ("the client's table") |
| `0x007A5208` | d2_units.cpp:376 `kCameraYVa` | dword: camera Y (world pixel of the view) | `MouseYOffset`, `uint32_t`, `D2Client::UI::Path` — `Source/D2Client/UI/Path.cpp:21`; set by `DrawUpdateMouseWorldOffsets` to playerScreenY − ScreenSizeY/2 + 0x10 | confirmed (usage+order) |
| `0x007A520C` | d2_units.cpp:376 `kCameraXVa` | dword: camera X | `MouseXOffset`, `uint32_t`, `D2Client::UI::Path` — `Path.cpp:22` | confirmed (usage+order) |
| `0x007A5214` | d2_units.cpp:376 `kCameraXShiftVa` | dword: an extra X shift the port subtracts | a `Path.cpp` file-static: `gnBorderType` (`Path.cpp:24`) or `MouseYRelatedB` (`Path.cpp:25`) | uncertain (which of the two) |
| `0x0071146C` | d2_units.cpp:377 `kFrameWidthVa` | dword: the frame's width (640/800) | `UI::ui::ScreenSizeX` — set 640/800 in `Source/D2Client/ClientModeInGame.cpp:109-116` | probable (usage) |
| `0x00711470` | d2_units.cpp:377 `kFrameHeightVa` | dword: the frame's height (480/600) | `UI::Inv::ScreenSizeY` — set 480/600 in `ClientModeInGame.cpp:110-117` | probable (usage) |
| `0x007A6A78` | d2_units.cpp:378 `kHoverIdVa` | dword: the hovered unit's id | `nSelectedUnitGUID`, `int`, `D2Client::_Selection` — `Source/D2Client/Game/Select.cpp:190`, extern `Select.data.h:21` | confirmed (order: declaration order reproduces 0x7A6A78/8C/94 exactly; usage: `GetSelectedUnit` is what the cursor shows) |
| `0x007A6A8C` | d2_units.cpp:378 `kHoverTypeVa` | dword: the hovered unit's type | `eSelectedUnitType`, `eD2UnitType` — `Select.cpp:197` | confirmed (order+usage) |
| `0x007A6A94` | d2_units.cpp:378 `kHoverFlagVa` | dword: non-zero while something is hovered | `bHasSelectedUnit`, `BOOL` — `Select.cpp:203` | confirmed (order+usage) |
| `0x007BB5BC` | d2_units.cpp:379 `kPetListVa` | dword: head of the client's pet list; node `+0x08` unit id, `+0x30` next | `pRosterPet`, `D2RosterPetStrc*` — `Source/D2Client/Game/RosterPets.cpp:34`, namespace `D2Client::GAME::RosterPets`; node `D2RosterPetStrc` (`Roster.h`, packed): `nRosterGUID` +0x08, `pNext` +0x30, 0x34 bytes | probable (round 2: node layout and usage exact; address pairing not provable from source) |
| `0x007C54A0` | d2_units.cpp:385 `kLabelCountVa` | dword: how many item-name rectangles were drawn last (≤32) | `gItemDrawFlags`, `int` — `Source/D2Client/UI/ShowItems.cpp:145` (file-scope static): the `gaGroundItemLabels` index, bound 0x20, reset per `DrawAltItems`, loop bound in `DrawGroundItemTooltip` | probable (round 2: usage exact; a 4-byte gap at 0x7C54A4 unexplained) |
| `0x007C54A8` | d2_units.cpp:385 `kLabelsVa` | 0x120-byte entries: left, top, right, bottom (screen px), `+0x10` the item unit | `gaGroundItemLabels[32]`, `D2GroundItemLabelStrc`, `D2Client::UI::ShowItems` — `Source/D2Client/UI/ShowItems.cpp:146`; struct `ShowItems.h:23`: `+0x00 nLeft, +0x04 nTop, +0x08 nRight, +0x0C nBottom, +0x10 pItem, +0x14 wszName[128], +0x114 nColorKey, +0x118 nDrawPosition, +0x11C nTextColor` (0x120 total) | confirmed (layout+usage) |
| `0x00744304` | d2_units.cpp:387 `kDataTablesVa` | dword: pointer to the loaded .txt tables; port reads `+0xA78` monstats rows, `+0xA80` count, `+0xA90` monstats2 rows, `+0xA98` count | `sgptDataTable`, `D2DataTableTxtStrc*` — `Source/D2Common/Logging/ProfCore.cpp:2579`, namespace `D2Common::ITEMS::Items`; `D2DataTableTxtStrc` (`D2Common.h:650-658`) has `pTxtMonStats` +0xA78, `nTxtMonStatsSize` +0xA80, `pTxtMonStatsEx` +0xA90, `nTxtMonStatsExSize` +0xA98 | confirmed (round 2: all four offsets exact; declaration order in ProfCore.cpp reproduces 0x744304/08/0C with the source's own `1.14d: 0074430c` comment; d2spec: `g_pDataTables`) |
| `0x0096CA58` | d2_units.cpp:393 `kItemCountVa` | dword: items.txt row count | `gsItemsTable.nSize` — the record `gsItemsTable`, `D2ItemsTableStrc`, `Source/D2Common/DataTbls/ItemTbls.cpp:46` (file-scope static); the source's own comment (ItemTbls.cpp:387) places the record at 0096ca58 | confirmed (round 2); one table row at 0x96CA58 answers this and 0x96CA5C |
| `0x0096CA5C` | d2_units.cpp:393 `kItemRowsVa` | dword: items.txt rows pointer (0x1A8 a row, code at `+0x80`) | `gsItemsTable.pItems` — the same record, `+0x04`; row `D2ItemsTxt` with `dwCode` at `+0x80` (`D2Common.h:1798`) | confirmed (round 2); answered by the 0x96CA58 row |
| `0x0096CA00` | d2_units.cpp:397 `kLvlWarpRowsVa` | dword: LvlWarp.txt rows (0x30 a row) | `pTxtLvlWarp`, `D2LvlWarpTxt*` — `Source/D2Common/DataTbls/LvlTbls.cpp:78`, namespace `D2Common::DATATBLS::LvlTbls`; row `D2LvlWarpTxt` `D2Common.h:2315`: `+0x00` Id, `+0x04` SelectX, `+0x08` SelectY, `+0x0C` SelectDX, `+0x10` SelectDY — matches the port's reads exactly | probable (round 2; d2spec: `g_pLvlWarp`, its confidence inferred) |
| `0x0096CA04` | d2_units.cpp:397 `kLvlWarpCountVa` | dword: LvlWarp.txt row count (88) | `nTxtLvlWarpSize`, `int` — `LvlTbls.cpp:79`, declared immediately after `pTxtLvlWarp` (the port reads count at rows+4) | probable (round 2) |
| `0x0096D4F4` | d2_menus.cpp:22 `kInventoryTxtVa` | dword: inventory.txt rows (0xF0 a row) | `pTxtInventory`, `D2InventoryTxt*` — `Source/D2Common/DataTbls/InvTbls.cpp:21` (file-scope static); `D2InventoryTxt` (packed) matches the port's reads field-for-field: panel rect +0x00..0x0C, `sGrid` +0x10 (cols/rows bytes, pixel rect +0x14), `pBody` +0x28 (ten 0x14 entries) | probable (round 2: row layout exact; address pairing by elimination in the 0x96Dxxx table-record region) |
| `0x0096D4F8` | d2_menus.cpp:24 `kBeltsTxtVa` | dword: belts.txt rows (0x108 a row) | `pTxtBelts`, `D2BeltsTxt*` — `Source/D2Common/DataTbls/BeltTbls.cpp:13`, namespace `D2Common::DATATBLS::BeltsTbls`; `D2BeltsTxt` (Panel.h, packed): `nBoxes` +0x04, `beltBoxes[16]` +0x08 step 0x10 — matches the port's reads | probable (round 2: row layout exact) |
| `0x00722354` | d2_menus.cpp:29 `kWornBeltVa` | dword: the worn belt's belts.txt row (0–6) | `gnBeltPanelState`, `int` = 2 — `Source/D2Client/UI/Panel.cpp:45` (file-scope static); the row index every belt read goes through (`GetBeltsLine(gnBeltPanelState, ...)`), set from the worn belt item (Panel.cpp:1714), 2 when none (1721) | probable (round 2: usage exact, init 2 matches "none") |
| `0x007BEFA0` | d2_menus.cpp:30 `kBeltOpenVa` | dword: non-zero while the belt's upper rows are shown | `gnPanelBeltRowsExpanded`, `uint32_t` — `Panel.cpp:79` (file-scope static); gates the upper rows' hit-testing and drawing (Panel.cpp:868, 1610, 1733, 1970, 2071), set 1 (1631, 2092), cleared when `UI_BELTROWS` is off (1725) or Escape opens (1729) | probable (round 2) |
| `0x007C0E54` | d2_menus.cpp:31 `kNpcMenuVa` | dword: pointer to the NPC menu record while its box is shown; `+0x2C` left, `+0x30` top, `+0x34` width, `+0x38` height, `+0x4C` options | **still not found** (round 2): the record matches `D2DialogStrc` exactly (`pCoords2` +0x2C, `nBackgroundWidth` +0x34, `nBackgroundHeight` +0x38, `nClickableCount` +0x4C — Dialog.cpp's own hit-testing reads the same fields), and the menu dialog is `gNpcMenuState.pMainMenuDialog` (`ShowMainMenuDialog`, npcmenu.cpp:5771) — but that field sits at 0x7C0C68+0x113 = 0x7C0D7B, not 0x7C0E54, which lies past the struct's end (0x7C0DC7). See the round-2 addendum | — |
| `0x007A279C` | d2_menus.cpp:35 `kGoldModeVa` | dword: the gold dialog's mode (drop…withdraw) | `gnGoldDialogTransactionType`, `int` — `Source/D2Client/UI/ui.cpp:2819`, namespace `D2Client::UI::ui`. Round 2 settles the open question: `gnGoldDialogTransactionMode` holds the gold AMOUNT (ui.cpp:4259, 4313), while the Type is the drop/trade/deposit/withdraw selector (confirm switch ui.cpp:4356; type 2 = trade, matching the port's kTrade = 2) | probable (round 2: usage decisive between the two candidates) |
| `0x007A27A0` | d2_menus.cpp:36 `kGoldPartsVa` | five dwords: the gold dialog's parts (field, OK, Cancel…) | **no table row** (round 2): Redivivus keeps the five pointers as separate globals — `D2Client::UI::Dialog::gpDialog` (D2Client.cpp:1589), `D2Client::UI::ui::gpCurrentDialog`, `gpDialogDefaultActionCallback` (the field), `gpUiGoldTransactionDialog` (OK), `gpUiGoldDialogCancelButton` (Cancel) (D2Client.cpp:581-584) — and the port's one 20-byte read has no single source object to map. The red build needs the reader changed or the globals gathered (a patch); see the addendum | — |
| `0x007A27B4` | d2_menus.cpp:37 `kGoldOpenVa` | dword: 1 while the gold dialog is open | `gbKeyConfigModeActiveInDialog`, `uint32_t` — `Source/globals/D2Client.cpp:585`, namespace `D2Client::UI::ui`: set to 1 when the dialog opens (ui.cpp:4418), cleared at every close (CloseCurrentDialog 4256, ClearDialogState 4505, reset 5957) — the value behavior matches exactly, the name does not | uncertain (round 2: best candidate, behavior exact, semantics loose) |
| `0x006DA7CC` | d2_menus.cpp:38 `kGoldFieldVtable` | dword compared against a part's first dword (the field's vtable) | **no red equivalent by design** — a C++ vtable in a build from source is the compiler's, at no fixed address; compare by type instead | n/a (by design) |
| `0x006DA72C` | d2_menus.cpp:38 `kGoldButtonVtable` | dword compared against a button part's first dword | **no red equivalent by design** (as above) | n/a (by design) |
| `0x007D55BC` | d2_menus.cpp:239 `kD2WinFirstVa` | dword: the screen's first control; walked by `+0x3C` next | `pFormsList`, `D2ControlStrc*`, `D2Win::Src::D2WinMain` — `Source/globals/D2Win.cpp:611` | probable (usage: the forms list head; `D2ControlStrc.pNext` is at `+0x3C`) |
| `0x007BC938` | d2_menus.cpp:329 `kGameMenuLitVa` | dword: the open game menu's lit row | `gnEscMenuSelectedIndex`, `static int`, `Source/D2Client/UI/EscMenu.cpp` (statics block at ~58627) | confirmed (order: the three statics are declared in exactly the port's address order 938/93C/940) |
| `0x007BC93C` | d2_menus.cpp:330 `kGameMenuHeadVa` | dword: pointer to the open menu's header (count `+0`, step `+4`) | `gpEscMenuItemCount`, `static D2EscMenuHeaderStrc*`, `EscMenu.cpp` (same block) | confirmed (order) |
| `0x007BC940` | d2_menus.cpp:331 `kGameMenuRowsVa` | dword: pointer to the menu's rows (0x550 each; kind `+0`, name `+0x0C`) | `gpEscMenuCurrentTable`, `static D2EscMenuItemStrc*`, `EscMenu.cpp:58635` | confirmed (order) |
| `0x007C0D43` | d2_menus.cpp:374 `kQuestRecordVa` | dword: pointer to the client's quest record; its `+0` dword the quest flags (a bit a flag, 16 a quest) | `gNpcMenuState.pBitBuffer` — the field at +0xDB of `gNpcMenuState` (`Source/D2Client/UI/npcmenu.cpp:3604`, namespace `D2Client::UI::npcmenu`); the source's own comment (npcmenu.data.h:63) places the struct at 0x007C0C68, and 0x7C0C68+0xDB = 0x7C0D43 exactly. `GetQuestInfo` (npcmenu.cpp:4805) returns it, "the NPC menu's quest record"; `D2BitBufferStrc.pBuffer` at +0x00 (D2BitBufferStrc.h:21) is the flags pointer; `GetQuestState` (QuestRecord.cpp:36) tests bit quest*0x10+state — 16 bits a quest, the port's byte at flags+quest*2 bit 0 | confirmed (round 2: base from the source's comment, field offset, record layout and bit mechanics all exact; one table row at the struct's base answers it) |
| `0x007BCC04` | d2_walk.cpp:41 `kShopPage` | byte: the shop's current tab (0–3) | probable `gnNpcShopActiveTab`, `uint32_t`, `D2Client::UI::ui` — `Source/globals/D2Client.cpp:588` | probable (usage); round 2: row added, the port reads 1 byte of the uint32_t |
| `0x007BCC08` | d2_walk.cpp:41 `kShopPageHeld` | dword written 0 before choosing a tab ("held" page) | probable `gnNpcShopSecondActiveTab`, `int`, **`D2Client`** — `Source/globals/D2Client.cpp:533` (round 2 corrects the namespace: the guard string and the namespace close at line 534 both say `D2Client`, not `D2Client::UI::ui`) | probable (usage); round 2: row added, namespace corrected |
| `0x0072211E` | d2_walk.cpp:42 `kTabHasItems` | dwords at `+tab*18`: whether each of the 4 shop tabs has items | probable `gaNpcShopTabs[4]`, `D2NpcShopTabStrc` — `Source/D2Client/UI/Inv.cpp:82` (file-scope static). Round 2 verifies the stride: the struct (globals.h:845, packed) is exactly 18 bytes with `nHasItems` at +0x0E — the dword the port reads (Inv.cpp:3328 sets it, 3764 tests it) — so the table row starts at the inferred array base 0x72211E−0x0E = 0x722110 and spans the 72-byte array | probable (round 2: stride and field verified against the declaration; base inferred) |
| `0x007BF086` | d2_walk.cpp:66 `kActShown` | dword: the waypoint panel's shown act | probable `WaypointCurrentSelectedAct`, `static uint32_t`, `Source/D2Client/UI/Waypoint.cpp:72` (file-scope static) | probable (usage; BSS-range address matches a zero-init static); round 2: row added |
| `0x007224E4` | d2_walk.cpp:66 `kActCount` | dword: how many acts are shown (2–5) | probable `gnWaypointActCount`, `static int = 5`, `Waypoint.cpp:45` (file-scope static) | probable (usage; initialized 5 matches a .data-range address); round 2: row added |
| `0x006CB5A8` | gold_pickup.cpp:33 `kOutVa` | dword written 0, passed to the pickup call as its out word; a scratch dword in .text slack | **no red equivalent by design** — in a build from source it is a local variable | n/a (by design) |
| Game `+0x1120` / `+0x1720` | gold_pickup.cpp:121 `kGamePlayers`/`kGameItems` | offsets in the server's Game struct: the players' and items' 128-bucket unit lists (from `0x6E10E0`'s offsets) | **not found** — the Game struct's layout in `Source/D2Game` not compared in this pass (d2spec names the offsets' source `g_UnitHashOffsets`) | — |

## Struct layouts: the port's offsets against Redivivus' declared fields

The 32-bit ARM red build keeps 1.14d's packed layouts (docs/red-parity.md, task 12), so the port's
offsets inside structures stay valid and only the roots above must be re-pointed. Compared field by
field:

| Struct (Redivivus file) | Port offset → Redivivus field | Match |
| --- | --- | --- |
| `D2UnitStrc` (`Source/D2Common/D2UnitStrc.h:130`) | `+0x00` type → `eUnitType` (1=MONSTER, 2=OBJECT, 4=ITEM, 5=WARP — the port's kMonster/kObject/kItem/kWarp); `+0x04` class → `nClassId`; `+0x0C` id → `nUnitGUID`; `+0x10` mode → `eAnimMode`; `+0x14` data → `pUnitData`; `+0x18` act → `nAct`; `+0x2C` path → `pPath`; `+0x5C` stat list → `pStatsEx`; `+0x60` inventory → `pInventory`; `+0xA8` skills → `pSkillsList`; `+0xC4`/`+0xC8` flags → `eUnitFlags`/`eUnitFlagsEx`; `+0xE4` next → `pListNext` | exact, every offset the port uses |
| `D2DynamicPathStrc` (`Source/D2Common/D2Common.h:1377`) | `+0x00..0x07` place → `Coords` (16.16 fixed-point world pos; port reads four uint16s, x = hi + lo/65536); `+0x08`/`+0x0C` feet pixel → `ScreenPos` (POINT); `+0x1C` room → `pRoom` | offsets exact; **interpretation differs**: the port calls `+0x08` the world pixel and subtracts the camera, Redivivus declares it `ScreenPos` ("screen X/Y derived from world coords") — one of the two comments is loose; the port's reading is the one verified on the lane |
| `D2StaticPathStrc` (`Source/D2Common/Unit.h`) | `+0x0C`/`+0x10` object place → `nPosX`/`nPosY` | exact (Redivivus' comment says "world tile"; the port reads subtiles — comment imprecision, not layout) |
| `D2InventoryStrc` (`Source/D2Common/D2InventoryStrc.h`) | `+0x00` signature `0x01020304` → `nSignatureMagic` ("Always 0x01020304"); `+0x20` cursor item → `pCursorItem` | exact |
| `D2SkillListStrc` / `D2SkillStrc` (`Source/D2Common/D2Common.h`, `D2SkillStrc.h`) | skills `+0x0C` right skill → `pRightSkill`; skill node `+0x00` row → `pRecord` (`D2SkillsTxt*`) | exact; the row's `+0x00` id / `+0x04` flags (TargetCorpse bit 24) not compared against `D2SkillsTxt` in this pass |
| `D2StatListExStrc` (`Source/D2Common/D2StatListExStrc.h`) | list `+0x24` entries → `sBaseStats` (a `D2StatInfoStrc`: pointer `+0x24`, `wCount` `+0x28` — the port reads the pointer at `+0x24` and the count as `[+0x28] & 0xFFFF`); entries 8 bytes {packed id, value} | consistent |
| `D2ControlStrc` (`Source/D2Client/D2ControlStrc.h`, packed) | `+0x00` type → `neD2FormType`; `+0x08` state → `dwState`; `+0x0C`/`+0x10` x/y → `dwPosX`/`dwPosY`; `+0x14`/`+0x18` w/h → `dwSizeX`/`dwSizeY`; `+0x1C` draw fn → `fpDraw`; `+0x34` click → `fpOnPress`; `+0x3C` next → `pNext` | exact. Form types (`Source/D2Headers/d2_enums.h:2960`): EditBox=1, Image=2, AnimImage=3, TextBox=4, Scrollbar=5, Button=6, List=7, AccountList=12. **Differs**: the port checks type 2 with `D2WinAnimImage::Draw` for "animated image" (enum says AnimImage=3) and reads a type-4 control's `+0x54` lines as "a character's slot" (enum: TextBox); the port's `+0x40` animations, `+0x48`/`+0x4C` scroll rows and `+0x54` lines are fields of the derived control structs (`D2WinAnimImage`, `D2WinScrollbar`, `D2WinTextBox`), not of `D2ControlStrc` (0x40 bytes) — read through the base pointer in the port, declared on the derived structs in Redivivus |
| `D2GroundItemLabelStrc` (`Source/D2Client/UI/ShowItems.h:23`) | entry `+0x00..+0x0C` left/top/right/bottom → `nLeft/nTop/nRight/nBottom`; `+0x10` unit → `pItem`; stride 0x120 | exact |
| `D2UIFlagStrc` (`Source/D2Client/D2Client.globals.h:77`) | table dword *i* → field *i* (`Game, Inventory, CharStat, QuickSkill, Skill, ChatInput, EquipmentPane, NewSkill, NpcMenu, EscMenu, Automap, ConfigControls, NpcShop, AltShowItems, Cash, Quest, PartyPane, QuestLogButton, StatusArea, PartyIcons, WaypointMenu, MiniPanel, PartyMenu, TradePrompt, MessageLog, StashMenu, CubeMenu, SteegStone, GuildVault, _x1D, _x1E, FullBelt, _x20, HelpMenu, HelpScreenRedButton, HireIcons, MercMenu, UnusedScroll`) | 15 of the port's 16 panel ids match field-for-field; **differs**: id `0x0E` (port "add-socket") is `Cash`, and the port reads 40 dwords against 38 declared |
| `D2ObjectsTxt` (`Source/D2Game/Objects/Objects.h`) | record `+0x1B3` OperateFn (a byte) → `char OperateFn` at `/* 0x1B3 */` | exact (packed struct, odd offset) |
| `D2LvlWarpTxt` (`Source/D2Common/D2Common.h:2315`) | row `+0x00` Id, `+0x04..+0x10` SelectX/SelectY/SelectDX/SelectDY | exact |
| `D2ItemsTxt` (`Source/D2Common/D2Common.h`) | row size 0x1A8 (last field `0x1A6`); code at `+0x80` | row size consistent; the `+0x80` code field not isolated in this pass |
| Room / level / preset chain (port: path `+0x1C` → room, room `+0x10` → room2, room2 `+0x58` → level, level `+0x10` first room / `+0x24` next / `+0x1D0` id, room `+0x30` loaded / `+0x34`,`+0x38` place / `+0x3C`,`+0x40` size / `+0x5C` presets, preset `+0x04` class / `+0x08` x / `+0x0C` next / `+0x14` type / `+0x18` y) | `D2RoomStrc` (`Source/D2Common/D2RoomStrc.h:41`, `D2Common.h:3197`), `D2DrlgLevelStrc` (`D2Common.h:1035`) exist; the port's chain offsets **not compared field-by-field in this pass** — the largest single gap left in this map | not compared |
| DC6 (port: file `+0x00` == 6, `+0x18` first frame; frame `+0x04` w, `+0x08` h, `+0x0C` x off, `+0x10` y off) | `struct DC6` declared in `Source/D2Win/D2Win.h`; fields not compared in this pass | not compared |
| Gold dialog parts (port: field `+0x40` text, `+0x48` max, `+0x50` length; button `+0x20` x, `+0x24` bottom, `+0x30` w, `+0x34` h; both behind vtable checks) | Redivivus wraps these as `EditBoxWrapper`/`ButtonWrapper` classes (`Source/D2Client/D2Client.globals.h` forward declarations); layouts not compared in this pass | not compared |

## Not found by name, and what was tried

14 data roots could not be named in Redivivus' source in this pass. For each: what was tried.

(**Round 2, task 20, superseded most of this list** — the re-look by the port's struct offsets
against Redivivus' globals named the pet list, the quest record, the data tables, the items.txt
record, the LvlWarp/inventory/belts roots, the worn belt, the belt-open flag, the label count and
the gold dialog's mode and open flag; see the round-2 addendum at the end of this file. What
follows is round 1's record, kept as history.)

- **`0x7BB5BC` the pet list** (node `+0x08` id, `+0x30` next). Tried: `pet`/`PetList` across
  `Source/globals/*.cpp`, all D2Client headers and sources; found only the server-side
  `D2PetListStrc` (`Source/D2Game/D2UnitDataPlayerPetsStrc.h:23`: `pPets`/`nPets2`/`nMax` — a
  different shape) and `PlayerPets::SendPetListToClient`. The client-side list node shape was not
  matched to any declared struct.
- **`0x7C0E54` the NPC menu record pointer** (box `+0x2C..+0x38`, options `+0x4C`). Tried: the
  `npcmenu` namespace globals (`Source/globals/D2Client.cpp:1087+`), `npcmenu.data.h`, `NpcMenu.cpp`
  file-scope globals — speech banks and option tables only; the record pointer not isolated.
- **`0x7C0D43` the quest record pointer** (flags at `+0`). Tried: `QuestLog.cpp`/`QuestLog.data.h`
  (description arrays only), `questrecord`/`gnQuest` patterns across D2Client.
- **`0x7A27A0` the gold dialog's five parts, `0x7A27B4` its open flag** (and which of
  `gnGoldDialogTransactionType`/`gnGoldDialogTransactionMode` is `0x7A279C`). Tried: `gold` globals
  in `Source/globals/D2Client.cpp` and `ui.cpp` — found `gpUiGoldTransactionDialog`,
  `gpUiGoldDialogCancelButton`, `gnGoldDialogTransactionType`, `gnGoldDialogTransactionMode`,
  `gUIFlagDrawGoldInit`, but no five-pointer array and no open flag.
- **`0x722354` the worn belt's row, `0x7BEFA0` the belt-open flag.** Tried: `belt` across
  `Source/globals/D2Client.cpp`, `Inv.cpp`, `ui.cpp`; found `UI::ToggleBeltRows()`
  (`Source/D2Client/UI/ui.h:209`) and belt slot math, not the two state globals.
- **`0x96D4F4` inventory.txt rows, `0x96D4F8` belts.txt rows.** Tried: the DataTbls headers
  (`D2InventoryTxt` in `Source/D2Common/D2Common.h`, `D2BeltsTxt` in `Source/D2Client/UI/Panel.h`)
  and the `1.14d:` address comments (385 across the tree — none at these addresses). The table
  pointer globals were not isolated; their row structs' fields were not compared in this pass.
- **`0x96CA00`/`0x96CA04` LvlWarp.txt rows/count.** Tried: as above; d2spec names `0x96CA00`
  `g_pLvlWarp`; the row struct `D2LvlWarpTxt` matches the port's reads exactly, but the root global's
  Redivivus name was not isolated.
- **`0x744304` the data-tables pointer** (monstats at `+0xA78` etc.). Tried: `gpDataTables`/
  `pDataTables`/`D2DataTablesStrc` across D2Common; d2spec names it `g_pDataTables`
  (subsystem data/excel). The struct holding the port's `+0xA78/+0xA80/+0xA90/+0xA98` offsets was not
  located in this pass.
- **The Game struct's `+0x1120`/`+0x1720` unit lists** (gold_pickup.cpp's network scan). Tried: the
  offsets' source `0x6E10E0` (d2spec: `g_UnitHashOffsets`) and D2Game headers; the Game struct's
  layout not compared in this pass.
- **By design, not gaps:** `0x6DA7CC`/`0x6DA72C` (vtable pointers — a build from source has the
  compiler's vtables at no fixed address; the port's comparisons become type checks) and `0x6CB5A8`
  (the pickup's scratch out-word — a local variable in red). The layout check at `0x45B450` likewise
  has no red equivalent: it exists to detect a wrong Game.exe, and a red build has no Game.exe.

## What this means for the accessors

- Every **call** becomes a direct call of the named Redivivus function (they are all declared in the
  module headers the `.map` files name); the calling conventions the port fakes with registers
  (fastcall ecx/edx, eax for the waypoint act) are the functions' own declared conventions in the
  source — to be confirmed when the first accessor that calls one is compiled.
- Every **data root** becomes a read of the named global through a small `extern` shim (the
  "boundary" of docs/red-parity.md); the **struct offsets stay valid** on 32-bit ARM except where
  marked above.
- The first accessor drafted from this map is `src/red/red_state.cpp` (game::read_game_state), using
  `pPlayerUnit`, `GFX_bShowUIFlag` and `pFormSecond`; its header notes mark every line not yet
  verified against a compile.

## Round-2 addendum (task 20): the re-look by the port's offsets, and the calls

Round 1 named roots by layout, usage and order; round 2 re-looked the not-found rows by what the
port reads at each (the struct offsets in its file) against Redivivus' globals of the matching
type, and wrote the results into src/red/red_globals.txt (18 new rows, 35 data rows total) and
src/red/red_calls.cpp. The table cells above are updated; this section records the derivations
and what is still open. Name spellings are as `nm -C` prints them for the red ELF, derived from
the source's declarations (nm cannot be run here): a namespace-scope variable carries its
namespaces — also when it is `static` in its file, because Redivivus declares those inside the
namespace block and the Itanium mangling keeps the namespaces — a static at file scope outside
any namespace keeps its bare name, and a function's static local is
`<namespace>::<function>(<args>)::<name>`. The rules were checked against the tree's own
`D2_*_GUARD` strings and a compiler probe.

**Named this round** (confidence in the table above; the reasoning is in red_globals.txt's
comments): the pet list `0x7BB5BC` → `D2Client::GAME::RosterPets::pRosterPet` (node layout
exact); the label count `0x7C54A0` → `gItemDrawFlags`; the data tables `0x744304` →
`D2Common::ITEMS::Items::sgptDataTable` (all four struct offsets exact, plus declaration order
reproducing 0x744304/08/0C against the source's own `1.14d: 0074430c` comment); the items.txt
record `0x96CA58`/`0x96CA5C` → `gsItemsTable` (one row answers both addresses; the source's
comment places the record at 0096ca58); LvlWarp `0x96CA00`/`0x96CA04` →
`D2Common::DATATBLS::LvlTbls::pTxtLvlWarp`/`nTxtLvlWarpSize`; inventory.txt `0x96D4F4` →
`pTxtInventory`; belts.txt `0x96D4F8` → `D2Common::DATATBLS::BeltsTbls::pTxtBelts`; the worn belt
`0x722354` → `gnBeltPanelState`; the belt-open flag `0x7BEFA0` → `gnPanelBeltRowsExpanded`; the
quest record `0x7C0D43` → `gNpcMenuState.pBitBuffer` (the source's comment gives the struct's
base 0x007C0C68; +0xDB is the port's address exactly); the gold mode `0x7A279C` →
`D2Client::UI::ui::gnGoldDialogTransactionType` (round 1's open question settled: Mode holds the
gold amount, Type is the selector); the gold open flag `0x7A27B4` →
`D2Client::UI::ui::gbKeyConfigModeActiveInDialog` (uncertain: value behavior exact, name loose);
the shop/waypoint state `0x7BCC04`, `0x7BCC08` (namespace corrected to `D2Client`), `0x72211E`
(row at the inferred array base 0x722110; the 18-byte stride verified against the packed struct),
`0x7BF086`, `0x7224E4`.

**Still without a row**:

- `0x7C0E54` the NPC menu record pointer. The record's shape matches `D2DialogStrc` exactly
  (`pCoords2` +0x2C, `nBackgroundWidth` +0x34, `nBackgroundHeight` +0x38, `nClickableCount`
  +0x4C — Dialog.cpp's own hit-testing reads the same fields), and the menu dialog is
  `gNpcMenuState.pMainMenuDialog` (`ShowMainMenuDialog`, npcmenu.cpp:5771) — but that field sits
  at 0x7C0C68+0x113 = 0x7C0D7B, not 0x7C0E54, which lies past the struct's end (0x7C0DC7).
  Either the port's address pairs with a global Redivivus did not isolate, or the address wants
  re-measuring on the lane. No row was written; a wrong row would silently answer zeros.
- `0x7A27A0` the gold dialog's five parts. The port reads 20 contiguous bytes in one call;
  Redivivus keeps the five pointers as separate globals (`D2Client::UI::Dialog::gpDialog`,
  `D2Client::UI::ui::gpCurrentDialog`, `gpDialogDefaultActionCallback`, `gpUiGoldTransactionDialog`,
  `gpUiGoldDialogCancelButton`), which no link order makes contiguous. No single source object
  answers the read, so no row; the red build needs the port's reader changed or the globals
  gathered into one object (a patch) — and the port's vtable comparisons against 0x6DA7CC /
  0x6DA72C have no red equivalent by design anyway.
- `0x7A5204` (kCheckWant) needs no row: the port never reads it as data — it is the value the
  code check at 0x45B450 wants, and red_globals.cpp answers that check with its `layout_check`
  constant. Redivivus' name for the dword is the function-local static
  `D2Client::UI::Path::DrawUpdateMouseWorldOffsets()::gnMouseWorldXBorder` (Path.cpp:207).
- The Game struct's `+0x1120`/`+0x1720` unit lists (gold_pickup.cpp's network scan): the Game
  struct's layout in `Source/D2Game` was not compared this round either; gold_pickup.cpp is not
  among the red build's units yet (ctr-project.cmake's list).

**The calls** (src/red/red_calls.cpp): eleven wrappers in `red::calls[]`, each declaring the
Redivivus function exactly as its source declares it, in its namespace, structs only declared, no
Redivivus header included; `__fastcall`/`__stdcall` are empty macros on this build
(Source/D2Headers/d2_platform.h:44-48 — GCC off Windows, not i386; the red build is devkitARM
GCC), so plain declarations mangle the same. The argument mapping per wrapper is commented in the
file and confirmed against the port's call sites. Two of the thirteen are `static` in their files
and are listed in comments instead of the table, not worked around: `sSetWaypointArea`
(Waypoint.cpp:218) and `sFreeUnusedItemsPeriodic` (Server.cpp:1246). Each needs a line in
tools/redivivus/patches, and both also need the port's call site to pass its argument in a
register the Call signature carries — the port puts the waypoint act in EAX and the sweep's game
pointer in EDI, neither of which guest_call passes. That change is above this task.

---

# Round 3 (task 22): the automap — what automap.cpp reads and calls of the game, named in Redivivus

Issue #206, row B4. The port's automap (`src/game/automap.cpp`) draws the bottom screen's map
two ways: the tiles it draws itself from the game's map data (the layer's cell trees and the
DC6 cell files), and the units it captures by letting the game draw them alone into its own
frame, now and then, at a call site taken over in the UI pass. This section names every
Game.exe address and function that automap.cpp touches, and says how each is answered in the
red build. `dcc_decode.cpp` and `mpq.cpp` read no Game.exe address for the automap — they are
pure file-format code (D9: reusable as they are).

## Counts

- **10 data addresses** cataloged in automap.cpp: **8 named** in Redivivus (2 already covered
  by existing table rows — `kAutomapOn` by the `GFX_bShowUIFlag` row at `0x7A27C0`,
  `kPlayerUnit` by the `pPlayerUnit` row at `0x7A6A70`), **6 new rows** added to
  src/red/red_globals.txt; **1 not found** (`kMapAvailable` `0x7A0634`); **1 no red equivalent
  by design** (`kCapturing` `0x6CB640`, the port's own flag in .text slack).
- **6 code addresses**: **4 called by the stub** (all named through `.cpp.map`), **1 call site
  replaced** (inside `DrawUI`), **1 function filtered** (`sDrawUnitMarker`). All 6 named.
- **4 native sites** (native_sites_table.h's automap group): the stub at `0x6CB5B0`, the
  filter at `0x6CB600`, the jump at `0x45A860`, the call site at `0x456F93`. All four are
  patches to Game.exe's code — in a build from source they have no address to patch and each
  becomes a hook in Redivivus' source (below).
- **Struct layouts compared: 6** — `D2AutomapCellStrc`, `D2AutomapLayerStrc`, `DC6`,
  `DC6Block`, `D2UnitStrc` (the path pointer), `D2DynamicPathStrc` (position and room). All
  exact, field for field.

## The table: code addresses

| Address | Port file:line | What the port calls it / does | Redivivus name, file, declared type | Confidence |
| --- | --- | --- | --- | --- |
| `0x00457520` | automap.cpp stub `S+26` | call, the map setup before the units pass | `InitPosition`, `Source/D2Client/UI/Automap.cpp:360`, `void __stdcall InitPosition()`, `D2Client::UI::Automap` | confirmed (.map) |
| `0x0045AC90` | automap.cpp stub `S+26` | call, the units pass (between capture_begin and capture_end) | `DrawPlayersAndParty`, `Source/D2Client/UI/Automap.cpp:2705`, `void __stdcall DrawPlayersAndParty()`, `D2Client::UI::Automap` | confirmed (.map) |
| `0x0045AD60` | automap.cpp stub `S+52` | call, draws the game's own map (Tab) | `Draw`, `Source/D2Client/UI/Automap.cpp:2749`, `void __stdcall Draw()`, `D2Client::UI::Automap` | confirmed (.map) |
| `0x0045AE90` | automap.cpp stub `S+10` | call, return compared to 3 (border type) | `DrawGetTypeOfBorder`, `Source/D2Client/UI/Path.cpp:38`, `uint32_t __stdcall DrawGetTypeOfBorder()`, `D2Client::UI::Path` | confirmed (.map) |
| `0x0045A860` | automap.cpp `kDrawUnit`; native_sites_table.h:135 | one unit's cross and name (eax = unit); the filter goes in front | `sDrawUnitMarker`, `Source/D2Client/UI/Automap.cpp:2577`, `static void sDrawUnitMarker(D2UnitStrc *pUnit)`, `D2Client::UI::Automap` | confirmed (.map); **static** — needs a patch line to be callable |
| `0x00456F93` | automap.cpp `kCallSite`; native_sites_table.h:136 | the UI pass's automap call (23 bytes replaced by a call to the stub) | inside `DrawUI`, `Source/D2Client/UI/ui.cpp:6174`, `void __fastcall DrawUI(D2GameViewStrc *pGameView)`, `D2Client::UI::Draw` (+0xB3); the source at ui.cpp:6238-6242: `if (GFX_bShowUIFlag.Automap) { eBorderType = Path::DrawGetTypeOfBorder(); if (eBorderType != 3) { Automap::Draw(); } }` | confirmed (.map, nearest start) |
| `0x0045A866` | automap.cpp filter `F+18` | jump target past `sDrawUnitMarker`'s prologue | `sDrawUnitMarker` +0x06 (past `push ebp; mov ebp,esp; sub esp,0x14`) | confirmed (.map) |
| `0x00459908` | automap.cpp comment (extras' cell file by layer's kind) | mid-function address in the extras DC6 selection | inside `DrawMap`, `Source/D2Client/UI/Automap.cpp:1796` (+0x208); the source's `switch (sgpAutomapLayerEx->fSaved)` selecting `pAutoMapDC6[1..3]` | confirmed (.map, nearest start) |

## The table: data roots

| Address | Port file:line | What the port reads/writes (size, type) | Redivivus name, file:line, declared type | Confidence |
| --- | --- | --- | --- | --- |
| `0x007A27E8` | automap.cpp:48 `kAutomapOn` | dword: ui[0x0A], the map toggle (Tab); read in `pass_decide` | `GFX_bShowUIFlag.Automap` — the field at +0x28 of `D2UIFlagStrc` (`Source/D2Client/D2Client.globals.h:88`); the root `GFX_bShowUIFlag` is already a table row at `0x7A27C0` (160 bytes read covers +0x28) | confirmed (offset exact); **no new row needed** |
| `0x007A6A70` | automap.cpp:50 `kPlayerUnit` | dword: the player unit pointer; read in `player_point`, `map_ready`, `capture_due`, and the filter's compare | `pPlayerUnit` — already a table row at `0x7A6A70` (`D2Client::UNIT::CUnit::pPlayerUnit`) | confirmed; **no new row needed** |
| `0x007A5164` | automap.cpp:53 `kLayer` | dword: pointer to the level's map layer (`D2AutomapLayerStrc`); read in `map_ready`, `automap_draw`, `automap_state`; port reads `+0x04` kind, `+0x08/+0x0C/+0x10/+0x14` tree roots | `sgpAutomapLayerEx`, `D2AutomapLayerStrc*`, `Source/D2Client/UI/Automap.cpp:301` (file-static inside `namespace D2Client::UI::Automap`, so the nm name carries the namespaces); the current layer `DrawMap` and `DrawCellTree` work from | confirmed (usage: the only current-layer pointer; struct offsets match field-for-field) |
| `0x007A5168` | automap.cpp:54 `kCellFile` | dword: pointer to the map's cell file (`DC6`); read in `map_ready`, `automap_draw`; port reads `+0x10` directions, `+0x14` frames, `+0x18` frame pointers | `pAutoMapDC6[0]` — the first element of `DC6 *pAutoMapDC6[4]`, `Source/D2Client/UI/Automap.cpp:302`; the base MaxiMap.dc6 `DrawMap` draws floors/walls/objects with | confirmed (usage+order: array element 0 at the array's base) |
| `0x007A516C` | automap.cpp:55 `kExtraCellFiles` | three dwords: the extras' cell files, selected by the layer's kind (1..3 → index kind−1); read in `automap_draw` | `pAutoMapDC6[1]`, `[2]`, `[3]` — elements 1..3 of the same array at `+0x04`, `+0x08`, `+0x0C`; the act-specific DC6 files `DrawMap` selects by `sgpAutomapLayerEx->fSaved` | confirmed (usage+order: contiguous array elements) |
| `0x007A5198` | automap.cpp:56 `kOffsetX` | dword written before the units pass, restored after: the map pixel x at the view's left edge | `nAutoMapScrollX`, `int`, `Source/D2Client/UI/Automap.cpp:306`, `D2Client::UI::Automap`; `sDrawUnitMarker` computes `nX = nScreenX / nAutoMapZoomDivisor - nAutoMapScrollX + 8` (Automap.cpp:2603) | probable (usage exact: the scroll offset the units pass positions from; address pairing not provable from source alone) |
| `0x007A519C` | automap.cpp:56 `kOffsetY` | dword written before the units pass, restored after: the map pixel y at the view's top edge | `nAutoMapScrollY`, `int`, `Source/D2Client/UI/Automap.cpp:308` (file-static at file scope outside the namespace block, so the bare name); `sDrawUnitMarker` computes `nY = nScreenY / nAutoMapZoomDivisor - nAutoMapScrollY - 8` (Automap.cpp:2604) | probable (usage exact; same caveat) |
| `0x007A51B0` | automap.cpp:57 `kPlayerColour` | byte: the player's cross colour; read in `automap_draw` | `nAutoMapColorSelf`, `uint8_t`, `Source/D2Client/UI/Automap.cpp:316` (file-static at file scope, bare name); `sGetUnitColor` sets it for the player unit (Automap.cpp:1990) | probable (usage: the self colour among the eight `nAutoMapColor*` bytes; address pairing not provable) |
| `0x007A51C8` | automap.cpp:58 `kUnitBounds` | four dwords written before the units pass, restored after: x0, y0, x1, y1 — the clip bounds units are drawn inside | `gnAutomapClipLeft`, `gnAutomapClipTop`, `gnAutomapClipRight`, `gnAutomapClipBottom`, `int`, `Source/D2Client/UI/Automap.cpp:326-329`, `D2Client::UI::Automap`; `sDrawUnitMarker` tests `nX < gnAutomapClipLeft \|\| nX > gnAutomapClipRight \|\| nY < gnAutomapClipTop \|\| nY > gnAutomapClipBottom` (Automap.cpp:2605-2606) | probable (usage exact: the four clip bounds the units pass tests; declaration order left/top/right/bottom matches the port's x0/y0/x1/y1; address pairing not provable) |
| `0x007A0634` | automap.cpp:49 `kMapAvailable` | dword: non-zero when a map is available (the game's own check); read in `map_ready` | **not found** — no Redivivus global isolated for this. The game's own `Draw()` guards on `GAME::Game::sgpDrlgAct` (Automap.cpp:2751) and the player unit and room; `sgpDrlgAct` (`Source/globals/D2Client.cpp:511`) is the closest semantic match but its address pairing is unverified | — |
| `0x006CB640` | automap.cpp:62 `kCapturing` | byte written 1 during the units capture, 0 after; read by the unit filter | **no red equivalent by design** — the port's own flag in Game.exe's .text slack (after `0x6CB5A1`); in a build from source it is the port's own variable | n/a (by design) |

## Struct layouts: the port's offsets against Redivivus' declared fields

All compared field by field; the 32-bit ARM red build keeps 1.14d's packed layouts, so the
port's offsets stay valid and only the roots above must be re-pointed.

| Struct (Redivivus file) | Port offset → Redivivus field | Match |
| --- | --- | --- |
| `D2AutomapCellStrc` (`Source/D2Client/D2AutomapCellStrc.h:20`) | node `+0x04` frame no (uint16) → `nCellNo` (short); `+0x06` x (int16) → `xPixel`; `+0x08` y (int16) → `yPixel`; `+0x0C` smaller-y child → `pLess`; `+0x10` larger-y child → `pMore` | **exact**, every offset the port uses; struct is 0x14 bytes |
| `D2AutomapLayerStrc` (`Source/D2Client/D2AutomapLayerStrc.h:20`) | layer `+0x04` kind → `fSaved` (the port calls it "kind"; Redivivus calls it `fSaved` — `DrawMap` switches on it to pick `pAutoMapDC6[1..3]`, values 1..3, matching the port's `kind >= 1 && kind <= 3`); `+0x08` floors root → `pFloors`; `+0x0C` walls root → `pWalls`; `+0x10` objects root → `pObjects`; `+0x14` extras root → `pExtras` | **exact**; struct is 0x1C bytes (static_assert at Automap.cpp:220) |
| `DC6` (`Source/D2Win/DC6.h:24`) | file `+0x10` directions → `nDirections`; `+0x14` frames → `nFrames`; `+0x18` frame pointers → `pBlocks[0]` | **exact** |
| `DC6Block` (`Source/D2Win/DC6Block.h:20`) | cell `+0x04` width → `nWidth`; `+0x08` height → `nHeight`; `+0x0C` x offset → `nOffsetX`; `+0x10` y offset → `nOffsetY`; `+0x1C` data length → `nLength`; `+0x20` run-length data → `data[0]` | **exact** |
| `D2UnitStrc` (`Source/D2Common/D2UnitStrc.h:130`) | unit `+0x2C` path → `pPath` (`D2PathUnion`, `pDynamicPath` for a player) | **exact** (already verified in round 1) |
| `D2DynamicPathStrc` (`Source/D2Common/D2Common.h:1377`) | path `+0x00`/`+0x04` position (two dwords, 16.16 fixed-point subtiles) → `Coords` (`D2DynamicPathCoordsUnion`); `+0x1C` room → `pRoom` | **exact** (already verified in round 1) |

## How automap.cpp runs in the red build with the least change

### Reads the table answers as it is (rows added to src/red/red_globals.txt)

Six new rows, in the file's format:

```
007A5164 4 4 D2Client::UI::Automap::sgpAutomapLayerEx
007A5168 16 16 D2Client::UI::Automap::pAutoMapDC6
007A5198 4 4 D2Client::UI::Automap::nAutoMapScrollX
007A519C 4 4 nAutoMapScrollY
007A51B0 1 1 nAutoMapColorSelf
007A51C8 16 16 D2Client::UI::Automap::gnAutomapClipLeft
```

Notes on each:

- `0x7A5164` (kLayer): one row for the `sgpAutomapLayerEx` pointer. The port follows it and
  reads the `D2AutomapLayerStrc` at the pointer — those reads go through `guest_read`'s
  pointer path (a pointer the game holds is a pointer of this program), not through the table.
- `0x7A5168` (kCellFile + kExtraCellFiles): one row spanning the whole `pAutoMapDC6[4]`
  array (16 bytes), because the port reads element 0 at the array's base and elements 1..3 at
  +4/+8/+0xC. The row's span covers all four reads.
- `0x7A5198`/`0x7A519C` (kOffsetX/Y): two rows, one per scroll global. The port writes these
  in `capture_begin` and restores them in `capture_end`; `red_cpu_write` answers writes to
  table rows the same way as reads.
- `0x7A51B0` (kPlayerColour): one row, 1 byte (the port reads a single byte).
- `0x7A51C8` (kUnitBounds): one row spanning all four clip globals (16 bytes), because the
  port writes four contiguous dwords in one loop. The row starts at `gnAutomapClipLeft` —
  but see the caveat below: the four `gnAutomapClip*` globals are separate declarations, and
  no link order guarantees they are contiguous. If they are not contiguous in the red ELF,
  this row needs splitting into four one-dword rows (or the port's writer changed to write
  each by name).
- `0x7A27E8` (kAutomapOn) and `0x7A6A70` (kPlayerUnit): already covered by existing rows; no
  new row.
- `0x7A0634` (kMapAvailable): **no row** — not found. The port's `map_ready()` treats a
  failed read as "not in a game", which is the safe default; the red build's `automap_draw`
  will simply return false until this root is named. The likely candidate is
  `D2Client::GAME::Game::sgpDrlgAct` (`Source/globals/D2Client.cpp:511`), which `Draw()`
  guards on — but the address pairing is unverified, and a wrong row would silently answer
  zeros or wrong data.
- `0x6CB640` (kCapturing): **no row, no red equivalent** — the port's own flag. In the red
  build the capture flag lives in the port's own code (see the hooks below).

### Calls src/red/red_calls.cpp can answer (added)

Two of the stub's four calls are ordinary function calls the table can answer:

- `0x00457520` `InitPosition` — `void __stdcall InitPosition()`, no arguments. Wrapper:
  `call_InitPosition` calls `D2Client::UI::Automap::InitPosition()` and returns 0.
- `0x0045AC90` `DrawPlayersAndParty` — `void __stdcall DrawPlayersAndParty()`, no arguments.
  Wrapper: `call_DrawPlayersAndParty` calls it and returns 0.
- `0x0045AD60` `Draw` — `void __stdcall Draw()`, no arguments. Wrapper: `call_Draw` calls it
  and returns 0.
- `0x0045AE90` `DrawGetTypeOfBorder` — `uint32_t __stdcall DrawGetTypeOfBorder()`, no
  arguments. Wrapper: `call_DrawGetTypeOfBorder` calls it and returns the result (the stub
  compares it to 3).

All four are `__stdcall` with no parameters, so the wrappers are trivial — nothing is passed
in ECX/EDX or on the stack. They are added to `red::calls[]` in src/red/red_calls.cpp.

### What needs a hook in Redivivus' source instead (a small patch; not written here)

The four native sites are patches to Game.exe's code. In a build from source there is no
fixed address to patch; each becomes a hook at a named place in the source:

1. **The UI pass call site** (`0x456F93`, inside `DrawUI`). The port replaces 23 bytes of
   `DrawUI` — the `if (GFX_bShowUIFlag.Automap) { ... Automap::Draw(); }` block at
   ui.cpp:6238-6242 — with a call to its stub. In the red build the hook goes at the top of
   `D2Client::UI::Draw::DrawUI` (`Source/D2Client/UI/ui.cpp:6174`): a small patch that calls
   out to the port's `pass_decide` (returning bit 0 = draw the game's map, bit 1 = capture
   the units), and then either lets the original `Automap::Draw()` run (bit 0) or skips it,
   and runs the capture sequence (bit 1): `InitPosition()`, then the port's `capture_begin`,
   then `DrawPlayersAndParty()`, then the port's `capture_end`. The hook passes nothing —
   `pass_decide` reads the game state through the accessors.

2. **The unit filter** (`0x45A860`, in front of `sDrawUnitMarker`). The port's filter skips
   the player's own unit while capturing. In the red build the hook goes at the top of
   `D2Client::UI::Automap::sDrawUnitMarker` (`Source/D2Client/UI/Automap.cpp:2577`): a small
   patch that checks the port's capturing flag and, if set and the unit is the player's,
   returns early. The hook passes the `D2UnitStrc *pUnit` argument. Note: `sDrawUnitMarker`
   is `static` in its file — the patch edits it in place, no un-static needed.

3. **The stub** (`0x6CB5B0`) and **the filter trampoline** (`0x6CB600`): these are guest-code
   stubs in .text slack that exist only because the AOT build patches Game.exe's code. In the
   red build they have no place — the hooks above replace them entirely. The `kCapturing`
   flag (`0x6CB640`) becomes a variable in the port's own code, read by the `sDrawUnitMarker`
   hook.

The tiles need no hook at all: `automap_draw` reads the layer and DC6 data through the
accessor rows above and draws into the bottom screen's buffer itself, exactly as it does in
the AOT build.

### What stops automap.cpp compiling in the red build as it is

| What | File:line | Why it stops |
| --- | --- | --- |
| `"runtime/cpu.h"` — `d2rt::Cpu` | automap.cpp:24, used at :172 (`pass_decide(Cpu &c)`), :197 (`capture_begin(Cpu &)`), :225 (`capture_end(Cpu &)`), :394 (`install_automap_capture(Cpu &c)`) | The AOT build's CPU emulation; the red build has no guest CPU — `src/red/include/runtime/cpu.h` provides a stand-in with `reg()`/`set_reg()` over the stand-in's own state |
| `"runtime/rt_host.h"` — `rt::native_entry`, `rt::logf`, `rt::now_ms`, `rt::net_role` | automap.cpp:25, used at :157, :198, :288, :296, :403-405 | `rt::native_entry` registers a native the AOT recompiler calls; the red build has no natives — the hooks above replace them |
| `"runtime/rt_layout.h"` — `rt::layout()` | automap.cpp:26, used at :397 | The AOT build's memory layout (guest span); the red build has no guest arena — `aot_guest_base()` returns nullptr (red_rt.cpp:136) |
| `"runtime/guest_region.h"` — `rt::va_region()` | automap.cpp:28, used at :145-146 (`ensure_buffer`) | Guest virtual-memory allocation; the red build allocates with `new`/`malloc` |
| `"game/native_sites.h"` — `apply_sites` | automap.cpp:22, used at :411 | Patches Game.exe's code at fixed addresses; the red build has no Game.exe to patch |
| `"game/item_pick.h"` — `item_scan` | automap.cpp:23, used at :183 | The item helper's scan; pulls in the item_pick.cpp dependency chain |
| `"plugy/stash.h"` — `plugy::stash_client_frame` | automap.cpp:23, used at :173 | PlugY integration; not in the red build yet (row H1) |
| `g_base`/`g_span`/`U32`/`I16`/`W32`/`readable` | automap.cpp:65-71 | Direct guest-memory access via `host = guest + base`; the red build reads through `rt::guest_read`/`guest_write` (the accessor boundary) |
| `rt::native_entry("AutomapDecide"/"AutomapBegin"/"AutomapEnd", ...)` | automap.cpp:403-405 | Native registration; replaced by the source hooks above |

The drawing code itself (`sprite`, `draw_layer`, `draw_sprite`, `draw_cross`, `fill_dots`,
`automap_draw`'s tile loop) is pure computation over the data the accessors provide — it
compiles as it is once the reads go through `guest_read` instead of `U32(g_base + va)`.

## The five things I am least sure of

1. **`kOffsetX`/`kOffsetY` → `nAutoMapScrollX`/`nAutoMapScrollY`** (probable, not confirmed).
   The usage match is exact — `sDrawUnitMarker` positions units from these scroll offsets and
   the port writes them before the units pass — but the address pairing (0x7A5198/0x7A519C)
   is not provable from source alone. If wrong, the capture region lands in the wrong place.
2. **`kUnitBounds` → the four `gnAutomapClip*` globals as one contiguous row.** The usage
   match is exact (the clip bounds `sDrawUnitMarker` tests), but they are four separate
   declarations and no link order guarantees contiguity. If they are not contiguous in the
   red ELF, the single 16-byte row at 0x7A51C8 answers the wrong addresses.
3. **`kPlayerColour` → `nAutoMapColorSelf`** (probable). The usage match is strong (the self
   colour among eight `nAutoMapColor*` bytes, used for the player's cross), but which of the
   eight bytes sits at 0x7A51B0 is not provable from source alone.
4. **`kMapAvailable` (0x7A0634) — not found.** The best candidate is `sgpDrlgAct` (the act
   pointer `Draw()` guards on), but the address is far from the automap globals and the
   pairing is unverified. No row was written; a wrong row would silently answer zeros.
5. **`kLayer` → `sgpAutomapLayerEx` vs `sgpAutomapLayer`.** Both are `D2AutomapLayerStrc*`
   globals; `sgpAutomapLayerEx` is the current layer `DrawMap` works from (file-static),
   `sgpAutomapLayer` is the list head. The port reads tree roots at +8/+0xC/+0x10/+0x14,
   which both structs have — but only `sgpAutomapLayerEx` is "the current layer" the drawing
   code uses. The pairing is probable by usage, not confirmed by address.
