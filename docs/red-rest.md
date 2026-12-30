# What the red build still lacks after the speed measures: the bot port, gold pickup, sound diagnostics, the crash handler — mapped

Issue #206, task 62, round 1, on `task/red-rest-map` (from `feature/red-parity-4-206`). A map to work from, by reading the code: every claim carries its file and line, in the way [red-network.md](red-network.md) and [red-3d.md](red-3d.md) were written. The rows are J2, C6, F3 (with F1) and A9 of [red-parity.md](red-parity.md). Read-only everywhere but this file; no builds were run. For section 1 the `third_party/d2bs` and `third_party/kolbot` submodules were fetched read-only at their pins (an ordinary clone leaves them out; [bot-lab.md](bot-lab.md)'s "Running" gives the command) — nothing of them is copied here, and the addresses below are read where they stand, as the lab reads them.

## 1. J2, the bot port: a controller on the network reads the game's memory and plays

### 1.1 What the AOT build does

The port is `src/game/bot_port.cpp` behind `src/game/bot_port.h`. Off unless a port number is given — the lane's `D2_BOT_PORT`, `settings.txt`'s `botport=`, or the OPTIONS page's row "test: bot port, this session only" (bot_port.h:2-4; the row read at ctr_game.cpp:569, the setting at :1855-1857). One controller at a time, over TCP, little-endian: a request is u32 length, u8 op, the op's words; an answer is u32 length, u8 status, the op's words (bot_port.h:11-12). The ops (bot_port.h:13-51): 1 info (version, the game's clock, the scratch's address and size, the exe base), 2 read, 3 write, 4 call (an address, a register mask, stack args → eax, edx), 5 wait on the game's clock, 6 release, 7 batch, 8 input (key down/up, char, mouse move, mouse button), 9 read many, 10 mode (held or free), 11 hold, 12 unhold, 13 packets received, 14 the frame last shown, 15 the log, 16 read many with sums, 17 read runs by reader, 18 a picture held, 19 a picture's part, 20 read runs by changed quarters, 21 wait then read.

The game is held while the controller has the word: from its connecting, and after each answered wait, the pump serves requests and nothing else until the next wait or release (bot_port.h:53-56); a controller silent for 30 s of host time is dropped (bot_port.cpp:31 `kSilentMs`, :172 `drop`). In the free mode (op 10) a thread of the port's own answers reads beside the running game and only calls, writes and input wait for the pump (bot_port.h:85-91; free_main bot_port.cpp:813).

Every memory access goes through the guest CPU and the runtime, never through a raw pointer: `c.read`/`c.write` (serve's cases 2 and 3, bot_port.cpp:339-357), `c.hostptr` (read_parts :608, read_runs :687, read_many :734), `c.mapped` (op 4, :361), `rt::guest_call_regs` (call_game :291-303, which saves and restores the six registers around the call). The scratch the controller writes call arguments into comes from `rt::va_alloc` (op 1, :327; the pump, :1011); op 1 also answers `rt::exe_base()` (:332); the clock is `rt::now_ms()`; the time the game was held is taken out of its clock through `rt::real_clock()`/`rt::hold_guest_clock()` (:1042-1043, :1163-1164).

The wiring lives in the AOT shell, `src/app/ctr_game.cpp`: `bot_port_follow` (:999-1024) gives the free mode its thread (`threadCreate` on core 2 or 1, :1013-1021), brings the console's sockets up (`tls::console_sockets_acquire()`, :1024) and listens (:1023-1024, port 4777 or the setting); `bot_port_pump_hook` (:683-687) is wired into the shared input unit's hooks at :786 and runs `game::bot_port_pump(*g_guest_cpu)` from its poll; `bot_port_frame` is called at each present (:518); the log reaches the port through `h.bot_port_log` (:987), which `ctr_session.cpp`'s `logline` calls (:330, :340). The packets come from `install_bot_packets` (bot_port.cpp:914-933): the native "BotPacket" and the site "bot_packets" (native_sites_table.h:92-94) — the client's receive call at `0x45F802` redirected to a stub at `0x45F111` that calls the native and jumps on to `0x52B920`, where D2BS has its own hook.

### 1.2 What the controller reads and writes of the game by Game.exe address

The controller is `tools/lab` (TypeScript). The game's structures and addresses are D2BS's own headers, read at run time and not copied (tools/lab/src/d2bs/headers.ts:1-4): `third_party/d2bs/D2Structs.h` and `D2Ptrs.h`, whose offsets are from Game.exe's base — 1.14d's, base `0x400000` (D2Ptrs.h's own comments, e.g. `0xB32D0 //004B32D0-BASE`). The lab computes every address as `exeBase + offset` (api/10-game.ts:15, :24; `exeBase` is op 1's answer, tools/lab/src/port.ts:157 ← bot_port.cpp:332).

I extracted every D2Ptrs name the lab's interface files use (tools/lab/src/d2bs/*.ts and api/*.ts, with headers.ts's own parse rules): **130 names — 66 function calls (FUNCPTR), 11 mid-function stubs (ASMPTR), 53 data roots (VARPTR)**. The tables below list every one, grouped, with what the red build already answers for it (section 1.3). The last column names the interface file that uses it (10-game, 20-unit, 30-game, 40-map, 90-probe, headers).

Writes, beyond reads — the controller does not only look (all in the api files): `setVar32` to `AlwaysRun` `0x7A0660`, `AutomapOn` `0x7A27E8`, `NoPickUp` `0x7A6A90` (20-unit.ts:669-671, :779), `MouseX`/`MouseY` `0x7A6AB0`/`0x7A6AAC` (30-game.ts:170-197), `bTradeAccepted` `0x7BCE18` (:232-236), `CursorHoverX`/`Y` `0x721E4C`/`0x721E50` (:337-338, :376-377, :412-413), `GoldDialogAmount` `0x7A2A68` and `GoldDialogAction` `0x7A279C` (:555-556), `CursorItemMode` `0x7C5474` (:857); the selection globals written directly at `0x7A6A78`/`0x7A6A8C`/`0x7A6A94` (30-game.ts:176-194); a byte at `0x7BCBE8` and the `SelectedInvItem` pointer `0x7BCBF4` (20-unit.ts:625-626); a unit's `pOMsg` field at +0xA4 (20-unit.ts:1173); automap cells the lab allocated itself through `NewAutomapCell` (40-map.ts:442, :1734) — its own memory, not the game's; and the scratch (10-game.ts:340-341 `tmpCstr`/`tmpWstr`), which is the port's own `va_alloc` memory.

The struct fields are read through D2BS's layouts (D2Structs.h), not the port's. I compared `UnitAny` against Redivivus' `D2UnitStrc` (Source/D2Common/D2UnitStrc.h:130-172): **every offset the lab reads agrees** — `dwType` 0x00 = `eUnitType`, `dwTxtFileNo` 0x04 = `nClassId`, `dwUnitId` 0x0C = `nUnitGUID`, `dwMode` 0x10 = `eAnimMode`, the data union 0x14, `dwAct` 0x18 = `nAct`, `pAct` 0x1C = `pDrlgAct`, `pPath` 0x2C, `pStats` 0x5C = `pStatsEx`, `pInventory` 0x60, `dwOwnerType` 0x94 = `eOwnerType`, `dwOwnerId` 0x98 = `nOwnerGUID`, `dwFlags` 0xC4 = `eUnitFlags`, `dwFlags2` 0xC8 = `eUnitFlagsEx`, `pChangedNext` 0xE0, `pListNext` 0xE4, `pRoomNext` 0xE8 — with two naming differences whose interpretations differ: 0xA4 is D2BS's `OverheadMsg* pOMsg` against Redivivus' `D2HoverTextStrc* pHoverText`, and 0xA8 D2BS's `Info* pInfo` against `D2SkillListStrc* pSkillsList`. The other D2BS structs the lab reads (Path, Room1, Room2, Level, Act, ActMisc, PresetUnit, Inventory, StatList, Skill, the Monster/Item/Player/ObjectData unions, RosterUnit, CollMap, RoomTile, the txt rows) were **not** compared field-by-field in this pass — see section 6.

### 1.3 Which of those the red build's table already names

How red answers today (src/red/red_rt.cpp): `guest_read` (:209) answers a Game.exe address only from the table (`red_globals.txt`, 54 rows today); an address inside Game.exe's image range (`0x400000`-`0x8A0000`) that the table has not is refused, with a log line each (:276-282); any other address is read as this program's memory when readable (:284-287) — so **reads through pointers the game holds work as they are**, and only fixed roots need rows. `red_cpu_write` (:318) writes table rows (bounded by the row's `have`) and program memory outside the image range, and refuses the image range. `guest_call` (:289) dispatches `red::calls[]` (45 entries) then `red::stash_call` (47 cases); an unnamed call logs "not named in the red build yet" and returns 0 (:295).

Against that, of the 130 names: **11 of the 66 calls already have wrappers, 14 of the 53 roots fall inside existing rows, none of the 11 stubs is answered.** The tables mark each. Two caveats on the root count:

- `0x7C0D25` (`RecentInteractId`) and `0x7C0D43` (`ItemPriceList`) fall inside the `gNpcMenuState` row's 223-byte span (red_globals.txt's row at `007C0C68`), but that row was written for the quest record at +0xDB — the coverage is coincidental, and [red-accessors.md](red-accessors.md) pairs `0x7C0D43` with `gNpcMenuState.pBitBuffer` while D2BS names the same address `ItemPriceList`: one address, two interpretations, neither proven against the other.
- `0x625480` (`D2COMMON_GetUnitStat`) is wrapped, but under the other name: red_calls.cpp's round-4 comment calls that address the port's `kGetPlayerStat` → `StatsGetCurrentStat`, while D2BS calls it `GetUnitStat`. The address is covered; the names disagree.

The 11 stubs are mid-function addresses (`Say_I` `0x47CBDA`, `ClickBelt_I` `0x498870`, `SendGamePacket_I` `0x478350`, …). In a build from source they have no address to call; each becomes a hook inside its containing Redivivus function or a re-expression of what the script wanted (the way [red-accessors.md](red-accessors.md)'s round 3 treats the automap's sites), and [bot-lab.md](bot-lab.md)'s Known records that mid-function entry is not possible in compiled code even on AOT — the waypoint is the game's own packet, chat the game's own steps.

### 1.4 What the port's own side needs of the runtime

- **Sockets.** bot_port.cpp uses raw POSIX sockets (`::socket`/`::bind`/`::listen`/`::accept`/`::send`/`::recv`/`::poll`/`::fcntl`; includes bot_port.cpp:14-21, listen :890-912, the `__3DS__` non-blocking receive spin :209-260). It does not go through `rt::net`: `src/red/red_net.cpp` serves the *game's* Winsock calls through the port's core (red_net.cpp:1-8), not the port's own listeners. The header leaves the bring-up to the caller (bot_port.h:69-70) and the AOT shell does `tls::console_sockets_acquire()` before listening (ctr_game.cpp:1024). On red, `red_app.cpp`'s setup brings soc:U up lazily at the first socket the *net core* sees (red_app.cpp:158-163) — a raw `::socket()` from bot_port.cpp bypasses that, so the red glue must call `tls::console_sockets_acquire()` itself first (`ctr_tls.cpp` is in the red unit list, ctr-project.cmake:38).
- **The CPU.** The red stand-in (src/red/include/runtime/cpu.h) has `reg`/`set_reg`/`read`/`write`/`read_u32`/`write_u32`/`arg` — but **no `hostptr` and no `mapped`**, which bot_port.cpp uses at :361, :608, :687, :734. bot_port.cpp therefore does not compile against the stand-in as it is. The answers exist to build on: `red_cpu_read`/`red_cpu_readable` (red_rt.cpp:303-317) back a `hostptr`, and `readable_for_red` (:194) a `mapped`.
- **The `rt::` services red does not answer anywhere in src/red** (grep over src/red): `rt::va_alloc` (bot_port.cpp:327, :1011), `rt::exe_base` (:332), `rt::guest_call_regs` (:303), `rt::real_clock`/`rt::hold_guest_clock` (:1042, :1163). Each needs a red answer: `va_alloc` → a port-owned buffer (red has no guest arena; `aot_guest_base()` returns nullptr, red_rt.cpp:335 — a malloc'd buffer is writable through `red_cpu_write` since it lies outside the image range); `exe_base` → **0x400000**, because the lab computes `exeBase + offset` (10-game.ts:24) and the tables key on Game.exe's addresses; `guest_call_regs` → `guest_call` plus the register save/restore call_game already does (:291-302); `real_clock`/`hold_guest_clock` → red's clock is the host's (`now_ms` is `svcGetSystemTick`-based, red_rt.cpp:60-62), so the held-time accounting needs an answer or a said no-op. Already answered on red: `now_ms`, `logf`, `input_key`/`input_char`/`input_mouse_move`/`input_button` (red_rt.cpp:46-68).
- **The native seam.** `rt::native_entry` is answered (red_native.cpp:17-25, the registry the PlugY hooks use) but `apply_sites` is a no-op returning true (red_native.cpp:24) — `install_bot_packets` would succeed and no packet would ever arrive. The packets need a real hook in the layer's receive path, the pattern of patch 0010's seams (tools/redivivus/patches/0010-network-seams.patch, Win32Posix/SocketsBsd.cpp), calling a port function with the packet's bytes.
- **The shell hooks exist but are empty**: `red_app.cpp:95` (`h.bot_port_pump = [] {}`), inside `input::setup` — the shared input unit calls it each poll, where the AOT wires `bot_port_pump_hook` (ctr_game.cpp:786); `red_main.cpp:121` (`h.bot_port_log = [](const char *) {}`), which `ctr_session.cpp`'s `logline` calls (:330). The frame has a hand-over point: `red_app.cpp`'s `before_stage` (:238) receives every frame, where the AOT calls `bot_port_frame` (ctr_game.cpp:518). No red equivalent of `bot_port_follow` exists (the listen, the thread start, the row); the free mode's thread start is the app's to give (bot_port.h:85-91), and red_app.cpp already starts its sampler the same way.

### 1.5 What the lab's controller asks that goes beyond reading memory

kolbot itself (third_party/kolbot, read at its pin; counts over `d2bs/kolbot/libs` and the `*.dbj`): `delay` 782 and `getTickCount` 526 — the game's clock (ops 5/21); `addEventListener` 98 / `removeEventListener` 52 — the events: `copydata` 29, `scriptmsg` 19, `chatmsg` 19, `keyup` 8, `itemaction` 6, `gamepacket` 5, `gameevent` 4, `chatinputblocker` 3, `whispermsg` 1, `keydown` 1, `gamepacketsent` 1; `sendCopyData` 38 — D2Bot# messages, which go nowhere ([bot-lab.md](bot-lab.md)'s Known); `clickMap` 19 and `clickItem` 11 — the ClickMap call and input (op 8); `sendPacket` 15 and `getPacket` 2 — `D2NET_SendPacket` and the received packets (op 13); `takeScreenshot` 3 — the pictures (ops 14/18/19); `print` 36 — the log (op 15). The events are made of the packets the client receives (tools/lab/src/d2bs/events.ts; bot-lab.md's "The game's events"), and bot-lab.md's Known says only the packet-made ones are delivered at all — so **op 13 and its site are load-bearing for kolbot, not optional**, and the ASMPTR stubs are exactly the class bot-lab.md records as impossible in compiled code.

### 1.6 The smallest first step that would let the lab's character lane play a red build

1. **Answer the runtime services** (section 1.4): `va_alloc`, `exe_base` = 0x400000, `guest_call_regs`, `real_clock`/`hold_guest_clock`, and `hostptr`/`mapped` on the stand-in. Size M; all in src/red and the stand-in header; no game source touched.
2. **Wire the shell**: bot_port.cpp into the red unit list (ctr-project.cmake's `_port_units`, :26-40), the pump hook (red_app.cpp:95), the log hook (red_main.cpp:121), the frame hook (red_app.cpp:238), soc:U brought up before listen, and a follow for the row and the setting. Size S.
3. **Name the addresses the lane's scripts actually touch, in the order they are met** — roots first (red_globals.txt rows), then calls (red_calls.cpp wrappers). The first runs log every unnamed read and call (red_rt.cpp:281, :295): that log is the worklist. Size L, per address batch; 14 roots and 11 calls are already done (section 1.3).
4. **The packets hook** (a patch line in the layer's receive path). Size M. Without it kolbot's listeners get nothing.
5. **The 11 stubs last** — each a hook inside a named Redivivus function or a re-expression; some may be skippable for the first lane. Size M-L.

What I am least sure of: (a) the D2BS struct layouts other than `UnitAny` were not compared against Redivivus' declarations — a wrong offset reads wrong data silently, and the lab reads through them constantly; (b) the two coincidental span coverages at `0x7C0D25`/`0x7C0D43` (section 1.3); (c) whether the first lane needs the free mode — the lane is held, Azahar and console runs are free (bot-lab.md's "Two ways of holding the game"), and the free mode is the part that needs the thread start and the clock answers; (d) the pacing: the 30 s drop and the Wi-Fi line costs were measured on the AOT build (bot-lab.md's "A game far away"), and red's real threads change what a wait costs ([red-network.md](red-network.md)'s section 5 says the same of the game's sockets); (e) `exe_base` = 0x400000 is right for the lab's arithmetic but means op 1 answers an address that is not this program's own base — any controller code that uses the base for something else (the lane's `d2.exeBase + 0x...` reads at 20-unit.ts:625-628 do exactly that) lands on the table's keys, which is what we want, but it is a convention, not a fact of the red ELF.

### 1.7 The tables: every address the controller uses, grouped

"Red answer" is the wrapper or row that already answers it on red (section 1.3), or —. "Used in" names the interface file (tools/lab/src/d2bs/api/). Conv/argc are D2Ptrs.h's own declaration.


#### The 66 function calls (FUNCPTR)
| `0x0044C6B0` | CloseInteract | fastcall/0 | — | 20-unit |
| `0x0044DCD0` | GetDifficulty | stdcall/0 | — | 10-game, 20-unit |
| `0x0044DD60` | ExitGame | fastcall/0 | — | 30-game |
| `0x004538D0` | GetUiVar_I | fastcall/1 | — | 20-unit, 30-game |
| `0x00454080` | PerformGoldDialogAction | fastcall/0 | — | 30-game |
| `0x00455F20` | SetUIVar | fastcall/3 | stash_call | 30-game |
| `0x00457B00` | AddAutomapCell | fastcall/2 | — | 40-map |
| `0x00457C30` | NewAutomapCell | fastcall/0 | — | 40-map |
| `0x00458D40` | InitAutomapLayer_I | fastcall/1 | — | 40-map |
| `0x00458F40` | RevealAutomapRoom | stdcall/3 | — | 40-map |
| `0x0045ADF0` | GetUnitX | fastcall/1 | — | 10-game |
| `0x0045AE20` | GetUnitY | fastcall/1 | — | 10-game |
| `0x00462D00` | ClickMap | fastcall/4 | ClickMap | 20-unit, 30-game |
| `0x00463DD0` | GetPlayerUnit | stdcall/0 | stash_call | headers |
| `0x00466DE0` | SetSelectedUnit_I | fastcall/1 | — | 30-game |
| `0x00467A10` | GetSelectedUnit | stdcall/0 | — | 20-unit |
| `0x004680A0` | GetCursorItem | fastcall/0 | — | 20-unit, 30-game |
| `0x00479080` | GetUnitHPPercent | fastcall/1 | — | 10-game, 20-unit |
| `0x00479150` | GetMonsterOwner | fastcall/1 | — | 10-game, 20-unit, 30-game |
| `0x00479FC0` | LeaveParty | fastcall/0 | — | 30-game |
| `0x0048A0D0` | Transmute | fastcall/0 | — | 30-game |
| `0x0048C060` | GetItemName | fastcall/3 | GetItemName | 20-unit |
| `0x0048DD90` | LoadItemDesc | stdcall/2 | — | 20-unit |
| `0x0048FFE0` | LeftClickItem_I | stdcall/7 | — | 30-game |
| `0x004A17D0` | CloseNPCTalk | stdcall/1 | — | 20-unit, 30-game |
| `0x004B1620` | GetCurrentInteractingNPC | fastcall/0 | — | 20-unit, 30-game |
| `0x004B2370` | SubmitItem | fastcall/1 | — | 30-game |
| `0x004B32D0` | GetQuestInfo | stdcall/0 | — | 10-game, 20-unit |
| `0x004B3870` | ShopAction | fastcall/8 | — | 20-unit |
| `0x004B3F10` | CloseNPCInteract | fastcall/0 | — | 20-unit |
| `0x004B4620` | ClearScreen | fastcall/0 | — | 20-unit |
| `0x004B8A30` | TradeOK | stdcall/0 | — | 30-game |
| `0x004B9070` | AcceptTrade | fastcall/0 | — | 30-game |
| `0x004B90B0` | CancelTrade | fastcall/0 | — | 30-game |
| `0x004DC440` | TestPvpFlag | fastcall/3 | — | 30-game |
| `0x004F5160` | GetScreenSize | stdcall/0 | — | 20-unit, 30-game |
| `0x004F59A0` | GetHwnd | stdcall/0 | — | 20-unit, 30-game |
| `0x00524A30` | GetLocaleText | fastcall/1 | stash_call | 20-unit, 30-game |
| `0x0052AE50` | SendPacket | stdcall/3 | — | 10-game, 30-game |
| `0x0052AEB0` | ReceivePacket | fastcall/2 | — | 30-game |
| `0x0052B920` | GetPacketSize | fastcall/3 | — | 30-game |
| `0x0061A070` | AddRoomData | stdcall/5 | — | 40-map |
| `0x0061A0C0` | RemoveRoomData | stdcall/5 | — | 40-map |
| `0x0061AAF0` | IsTownByLevelNo | stdcall/1 | — | 30-game |
| `0x0061DB70` | GetLevelText | stdcall/1 | — | 40-map |
| `0x0061E470` | GetLayer | fastcall/1 | — | 40-map |
| `0x00620BB0` | GetRoomFromUnit | stdcall/1 | UnitGetRoom | 40-map |
| `0x00622AA0` | CheckUnitCollision | stdcall/3 | — | 30-game |
| `0x00625480` | GetUnitStat | stdcall/3 | StatsGetCurrentStat | 10-game, 20-unit, 30-game |
| `0x006257D0` | GetStatList | stdcall/3 | — | 10-game, 20-unit |
| `0x0062BA60` | GetItemLevelRequirement | stdcall/2 | — | 20-unit |
| `0x0062FDC0` | GetItemPrice | stdcall/6 | — | 20-unit |
| `0x0062FE60` | GetRepairCost | stdcall/6 | — | 20-unit |
| `0x006335F0` | GetItemText | stdcall/1 | stash_call | 10-game, 20-unit, 30-game |
| `0x00633EE0` | GetItemMagicalMods | stdcall/1 | — | 20-unit |
| `0x00639DF0` | GetUnitState | stdcall/2 | — | 10-game, 20-unit |
| `0x0063B2C0` | GetItemFromInventory | stdcall/1 | stash_call | 10-game, 20-unit |
| `0x0063DFA0` | GetNextItemFromInventory | stdcall/1 | stash_call | 10-game, 20-unit |
| `0x00640E90` | GetObjectText | stdcall/1 | — | 40-map |
| `0x006424A0` | InitLevel | stdcall/1 | — | 40-map |
| `0x00643510` | AbsScreenToMap | stdcall/2 | — | 30-game |
| `0x006442A0` | GetSkillLevel | stdcall/3 | stash_call | 20-unit |
| `0x0065C310` | GetQuestFlag | stdcall/3 | — | 10-game, 20-unit |
| `0x00660E50` | CheckWaypoint | stdcall/2 | — | 30-game |
| `0x00661110` | GenerateOverheadMsg | stdcall/3 | — | 20-unit |
| `0x006675D0` | FreePresetUnit | fastcall/2 | — | 40-map |

#### The 11 mid-function stubs (ASMPTR)
| `0x00464A60` | GetUnitName_I | stub | — | 20-unit |
| `0x00478350` | SendGamePacket_I | stub | — | 10-game, 30-game |
| `0x004785B0` | MercItemAction_I | stub | — | 30-game |
| `0x00478EE0` | GetMinionCount_I | stub | — | 20-unit |
| `0x00479EB0` | ClickParty_I | stub | — | 30-game |
| `0x0047CBDA` | Say_I | stub | — | 30-game |
| `0x00487740` | ClickItemRight_I | stub | — | 30-game |
| `0x00498870` | ClickBelt_I | stub | — | 30-game |
| `0x00498A90` | ClickBeltRight_I | stub | — | 30-game |
| `0x0049B990` | ClickParty_II | stub | — | 30-game |
| `0x00721E58` | BodyClickTable | stub | — | 30-game |

#### The 53 data roots (VARPTR)
| `0x00721E4C` | CursorHoverX | DWORD | — | 30-game |
| `0x00721E50` | CursorHoverY | DWORD | — | 30-game |
| `0x00725A74` | NPCMenuAmount | DWORD | — | 20-unit |
| `0x00726C48` | NPCMenu | NPCMenu* | — | 20-unit |
| `0x00744304` | sgptDataTable | DWORD | sgptDataTable | 30-game |
| `0x00779300` | WindowHandlers | WindowHandlerHashTable | — | 20-unit, 30-game |
| `0x007795D4` | BnData | BnetData* | — | 20-unit, 30-game |
| `0x007A0438` | GameInfo | GameStructInfo* | — | 20-unit |
| `0x007A04A4` | Ping | DWORD | — | 20-unit |
| `0x007A04F4` | ExpCharFlag | DWORD | — | 20-unit |
| `0x007A0634` | CurrentAct | Act* | — | 10-game, 20-unit, 30-game, 40-map |
| `0x007A0638` | MapId | DWORD | — | 20-unit |
| `0x007A0660` | AlwaysRun | DWORD | — | 20-unit, 30-game |
| `0x007A279C` | GoldDialogAction | DWORD | gnGoldDialogTransactionType | 30-game |
| `0x007A27E8` | AutomapOn | DWORD | GFX_bShowUIFlag | 20-unit |
| `0x007A2A68` | GoldDialogAmount | DWORD | — | 30-game |
| `0x007A5164` | AutomapLayer | AutomapLayer* | sgpAutomapLayerEx | 40-map |
| `0x007A5208` | ViewportY | int | MouseYOffset | 30-game |
| `0x007A520C` | ViewportX | int | MouseXOffset | 30-game |
| `0x007A5270` | ClientSideUnitHashTables | UnitHashTable | — | 20-unit, 90-probe |
| `0x007A5E70` | ServerSideUnitHashTables | UnitHashTable | ServerSideUnitHashTables | 20-unit, 90-probe |
| `0x007A6A70` | PlayerUnit | UnitAny* | pPlayerUnit | headers, 10-game, 30-game |
| `0x007A6A90` | NoPickUp | DWORD | — | 20-unit |
| `0x007A6AAC` | MouseY | DWORD | MouseY | 30-game |
| `0x007A6AB0` | MouseX | DWORD | MouseX | 30-game |
| `0x007A6AF0` | RegularCursorType | DWORD | — | 30-game |
| `0x007BB390` | FPS | DWORD | — | 20-unit |
| `0x007BB5C0` | PlayerUnitList | RosterUnit* | — | 30-game |
| `0x007BB5DC` | Lang | DWORD | — | 20-unit |
| `0x007BB638` | ChatMsg | wchar_t* | gwszChatInputText | 30-game |
| `0x007BCA30` | TradeLayout | InventoryLayout* | — | 30-game |
| `0x007BCA78` | StashLayout | InventoryLayout* | — | 30-game |
| `0x007BCB70` | CubeLayout | InventoryLayout* | — | 30-game |
| `0x007BCB88` | InventoryLayout | InventoryLayout* | — | 30-game |
| `0x007BCBF0` | ShopCursorType | DWORD | — | 30-game |
| `0x007BCBF4` | SelectedInvItem | UnitAny* | — | 20-unit |
| `0x007BCC4C` | bWeapSwitch | DWORD | — | 20-unit, 30-game |
| `0x007BCE18` | bTradeAccepted | DWORD | — | 30-game |
| `0x007BCE28` | bTradeBlock | DWORD | — | 30-game |
| `0x007BF081` | WaypointTable | DWORD | — | 30-game |
| `0x007BF20E` | OverheadTrigger | DWORD | — | 20-unit |
| `0x007C0D25` | RecentInteractId | DWORD | gNpcMenuState | 20-unit, 30-game |
| `0x007C0D43` | ItemPriceList | DWORD | gNpcMenuState | 20-unit |
| `0x007C0D63` | TransactionDialog | void* | — | 20-unit, 30-game |
| `0x007C0DD0` | MercReviveCost | DWORD | — | 20-unit |
| `0x007C0E54` | pTransactionDialogsInfo | TransactionDialogsInfo_t* | — | 30-game |
| `0x007C0E58` | TransactionDialogs_2 | DWORD | — | 20-unit, 30-game |
| `0x007C0E5C` | TransactionDialogs | DWORD | — | 20-unit, 30-game |
| `0x007C0E7C` | RecentTradeId | DWORD | — | 30-game |
| `0x007C5474` | CursorItemMode | DWORD | — | 30-game |
| `0x007C547C` | OrificeId | DWORD | — | 30-game |
| `0x007D55BC` | FirstControl | Control* | pFormsList | 10-game, 40-map |
| `0x00882B34` | Session | void* | — | 30-game |

## 2. C6's remainder, gold pickup

### 2.1 What it needs

`src/game/gold_pickup.cpp` is not among the red build's units (ctr-project.cmake:26-40 lists the port units; gold_pickup is not there). It is a native at a site plus scans: `install_gold_pickup` (gold_pickup.cpp:221-225) registers the native "GoldSweep" and applies the site "gold_pickup" (native_sites_table.h:428-429) — `ServerGameLoop+0xFC` (`0x52D96C`), where the call of the frame's expiry sweep is replaced. The native `on_frame` (gold_pickup.cpp:192-219) calls the sweep itself (the game in EDI), then PlugY's `extras_frame` and `stash_frame` with the same game pointer, and every fifth frame, when the option is on, scans: single player from the client's unit tables (`scan`, :55-113), a hosted network game from the server's Game struct (`scan_network`, :125-175, when `rt::net_role() == 1`), and `item_scan` when not networked.

Its six calls of game functions by address (gold_pickup.cpp:22-27) and its roots (:30, :33, :121):

| What | Address | Redivivus name | Red answer today |
| --- | --- | --- | --- |
| kSweep, the frame's expiry sweep (game in EDI) | `0x52D310` | `sFreeUnusedItemsPeriodic`, Source/D2Game/Game/Server.cpp:1246 | **answered** — stash_call's case `0x52d310` (red_calls.cpp), through the full CPU's EDI |
| kFindUnit (ecx game, edx type, id) | `0x552F60` | `FindUnitFromTable`, Source/D2Game/Unit/SUnit.cpp:298 | **answered** — calls[] `call_FindUnitFromTable` |
| kItemType (item): 4 is gold | `0x62B400` | `GetItemDataType`, Source/D2Common/Items/Items.cpp:2705 | **answered** — `call_GetItemDataType` |
| kDistance (unit, unit) | `0x641530` | `GetDistanceBetweenUnits`, Source/D2Common/Collision.cpp:80 | **answered** — `call_GetDistanceBetweenUnits` |
| kLineBlocked (unit, unit, mask 0x804) | `0x622B50` | `TestCollisionBetweenInteractingUnits`, Source/D2Common/Units/Units.cpp:2538 | **answered** — `call_TestCollisionBetweenInteractingUnits` |
| kPickup (ecx game, edx player, id, out) | `0x563560` | `PickToInventory`, Source/D2Game/Items/ItemMode.cpp:5627 | **answered** — `call_PickToInventory`, which answers the out-word with a local (red_calls.cpp's comment: the port never reads it after) |
| kPlayerUnitVa | `0x7A6A70` | `pPlayerUnit` | **row** — red_globals.txt |
| kUnitTablesVa (6x128 dwords) | `0x7A5E70` | `ServerSideUnitHashTables` | **row** — red_globals.txt (3072 bytes) |
| kOutVa, the pickup's "refused" word | `0x6CB5A8` | none by design — a scratch dword in .text slack; a local in red | write refused (image range, red_rt.cpp:318-330), harmless: the wrapper uses its own local |
| Game+`0x1120`/`+0x1720`, the server's players'/items' 128-bucket lists (scan_network, :121) | offsets in SGAMEDATA | `SGAMEDATA.pUnitList` at 0x1120, per-type bases `{0x1120, 0x1320, 0x1520, 0x1920, 0x1720, 0}` | **confirmed in the source** — see below |

The Game struct's offsets, which [red-accessors.md](red-accessors.md)'s round-2 addendum left uncompared, I found confirmed in Redivivus' own source: `Source/D2Game/Unit/SUnit.cpp:181-186` names `SGAMEDATA.pUnitList` at `0x1120` with the per-type hash-table bases `{0x1120, 0x1320, 0x1520, 0x1920, 0x1720, 0}` — players at [0] = `0x1120`, items (type 4) at [4] = `0x1720`, exactly gold_pickup.cpp's `kGamePlayers`/`kGameItems` — and :289 shows the access `pGame->pUnitList[(base - 0x1120)/0x200][guid & 0x7f]`, 128 buckets a row, the port's stride. On red `game` is a real `SGAMEDATA*`, so `scan_network`'s reads land on real fields; the layout is the source's own, with a static_assert on `szGameName` at 0x2a (:185).

### 2.2 What patch 0009 exposed for it

Task 35's report (proposal 39) records that `tools/redivivus/patches/0009-small-fixes.patch` exposed two game functions by removing `static`: `sSetWaypointArea` (Source/D2Client/UI/Waypoint.cpp:218) and `sFreeUnusedItemsPeriodic` (Source/D2Game/Game/Server.cpp:1246) — so red_calls.cpp could call them through the full-CPU dispatcher (EAX for the act, EDI for the game). Of gold pickup's six calls, the sweep is the one that needed it; the other exposed function is d2_walk's waypoint act (row C5). The same patch's `RedGoldParts` (proposal 40) gathers the gold dialog's five parts for d2_menus — a different row's need. Task 35 also records (proposal 58) that red_app.cpp's pump already calls `item_scan` every 200 ms with the client buckets and scratch below the stand-in ESP (red_app.cpp:205-213), and feeds `play_now` from the GAMEPLAY page (:198-201) — whose own comment says the gold pickup is not this build's yet.

### 2.3 What stops it compiling into the red build as it is

Less than the automap's list ([red-accessors.md](red-accessors.md)'s round 3) suggests. gold_pickup.cpp's includes are `game/d2_state.h`, `game/item_pick.h`, `game/native_sites.h`, `plugy/extras.h`, `plugy/stash.h`, `runtime/rt_host.h`: item_pick, extras and stash are in the red unit list; `rt::guest_call`, `rt::net_role`, `rt::logf` are answered (red_rt.cpp:289, red_net.cpp, red_rt.cpp:64); the stand-in CPU has every method its scans use (`read_u32`, `write_u32`, `reg`, `set_reg` — src/red/include/runtime/cpu.h); `plugy::extras_frame`/`stash_frame` are answered on red (red_extras.cpp:88, red_stash.cpp:111). It would compile. What stops it **running** is the site: `apply_sites` is a no-op on red (red_native.cpp:24), so `install_gold_pickup` succeeds and the GoldSweep native never fires — there is no Game.exe code at `0x52D96C` to patch.

### 2.4 The hook it needs in the server's frame

A patch line at the sweep call inside `ServerGameLoop` — Source/D2Game/Game/Server.cpp:1493 (`/* Every 1500 frames (60 seconds) */ sFreeUnusedItemsPeriodic(pGame);`, the function at :1458) — in the same place patch 0008 already hooks `RedStashFrame(pGame)` and `RedExtrasFrame(pGame)` at the top of `ServerGameLoop` (0008-plugy-extras.patch's hunk `@@ -1462,6 +1466,7 @@`). The shape is the AOT site's own: the hook calls the port's frame function with `pGame`, which does what `on_frame` does — the sweep is the game's own call right there, so the hook needs only the PlugY frames and the scans, or it replaces the call and runs the sweep through the wrapper as the native does. The game pointer arrives as a real `SGAMEDATA*`, not through EDI, so no CPU faking is needed — `RedExtrasFrame(void *game)` (red_extras.cpp:82-88) is the established shape. Size S-M: one patch hunk, one extern "C" port function, gold_pickup.cpp into the unit list, and the option row already reaches `play_now` (red_app.cpp:198-201). What I am least sure of: whether `scan_network`'s per-player panel state (`set_gold_panel`, a PlugY-kind packet from each client's frame, gold_pickup.cpp:239) has a red path — the packet would need its own hook, as H6's network work is not done (red-parity.md row H6: nothing); and whether the host's `rt::net_role() == 1` is true on red in a hosted game (red_net.cpp answers `net::role()`; no hosted red game has shown it).

## 3. F3 with F1, sound: the diagnostics and where the red build's sound goes instead

### 3.1 The AOT build's sound diagnostics

They live in WinVita's DirectSound emulation, `third_party/winx86/src/runtime/ds_emul.cpp` (GPL, in its submodule), under the port's ndsp sink (`src/app/ctr_audio.cpp`: `NdspSink` on channel 0, four buffers of one grain, self-paced — write() blocks until the DSP finishes a buffer, :37-100; the mixer thread on core 2 or 1 at priority −2, :128-150):

- **The sondiag line.** `diag_line` (ds_emul.cpp:1350-1370) formats the `sondiag(10s)` line from the diagnostic counters (:126-133): late writes (`sortie-vite`), output gaps over 35 ms and the worst gap, the minimum output lead, the longest lock hold (`verrou-max`), the longest mix (`melange-max`), **clipped samples and grains** (`ecretes`, fed at :426-430 — samples the clamp cut), stream events (`flux`: overrun, resume, end, replayed KiB), replayed-peak and non-zero counts, **grains whose sum exceeded full scale** (`somme>pleine-echelle`, fed at :398) and **the limiter's grains and minimum gain** (`limiteur`, `gain-min`, fed at :415). The counters are fed only when diagnostics are on (`g_diag`, :123-125; `D2_SONDIAG=1`, or the profiler row).
- **The limiter.** Not a diagnostic but what the clipping counters measure against: one gain per grain, the whole grain mixed before it is sent so its peak is known, instant attack over 32 frames, release over ~8 grains (ds_emul.cpp:111-121); on by default (`WX86_SONLIMIT`/`D2_SONLIMIT`). The comment records why: 85% of grains clipped on the Throne bench before it.
- **The mixer's peaks.** `c_peak`/`c_peakall` (ds_emul.cpp:194, :442-450) — the window's and the session's peak sample; the final report line reads `c_peakall`.
- **The wiring.** The profiler checklist's row `kProfSound` (src/game/profiler.h:31, named "sound clipping" with "mix peaks, limiter, late writes" at :54) is wired at ctr_game.cpp:1299-1300 to `d2rt::dsound::set_diag(true)`; the heartbeat logs the line at ctr_game.cpp:889-892, with "(limiter on)"/"(limiter off)" from `limiter_on()`; `famine_count()` feeds the hitch stats (:882). `D2_SONTRACE` logs every Lock/Unlock/Play/Stop of the secondary voices for 150 s (ds_emul.cpp:134-140).

### 3.2 Where the red build's sound goes instead

The game's own, through Redivivus' Win32Posix layer over SDL3: `Source/StormMac/Win32Posix/DirectSound.cpp` (1635 lines) answers the game's DirectSound calls. Its mixer resamples every playing secondary buffer (linear) to the primary rate, scales by its two levels and **sums into stereo float** (:19-21; `kMixChannels` 2, `kDefaultMixRate` 22050, :108-111), which the SDL stream converts to the device. SDL pulls: `DeviceCallback` (:662) runs `MixLocked` into a float scratch and `SDL_PutAudioStreamData`; the device is opened with `SDL_InitSubSystem(SDL_INIT_AUDIO)` (:1562) and `SDL_OpenAudioDeviceStream(SDL_AUDIO_DEVICE_DEFAULT_PLAYBACK, …)` (:1587). On the 3DS, SDL3's own port (built in the image, ctr-build.sh:56 `-DSDL3_DIR=/opt/ctr-sdl3`; docs/redivivus.md:65) provides the driver — an SDL sound thread exists in the Azahar runs (docs/redivivus.md:91's sched_yield fix; red-parity.md row F1) — and patch 0013 traces its teardown (docs/redivivus.md:131-136, "red: sound: driver released"). **Which SDL audio driver the 3DS build selects is not recorded in the repository** — SDL3's source lives in the image, not here; the task's words say ndsp, and nothing in the repo confirms or contradicts it (section 6).

Two things sit beside that path. The port's cinematic sink: `src/app/ctr_video_audio.cpp`'s `NdspVideoAudio` on **ndsp channel 1** (kChannel = 1, :100), eight buffers of 1024 frames, connected on red through `red_rt.cpp`'s `options().video_audio = d2rt::audio::video_sink()` (:75-83) — so on red the game's sound goes through SDL's driver while the port's cinematics go to ndsp directly, two paths to the same DSP. And the layer's own diagnostic: **`D2_DSOUND_WAV`** (DirectSound.cpp:41, :1578) names a file that receives the mixed output as a 16-bit stereo WAV from the first callback on — `Capture` (:636-656) converts the float mix with `lrintf(pMix * 32767.0f)` and **no clamp** (:653).

### 3.3 Which of the diagnostics mean anything there

| AOT diagnostic | Means anything on red? | Why |
| --- | --- | --- |
| sondiag's late writes, gaps, lock/mix maxima | The quantities yes, the counters no | They measure ds_emul's mixer thread and its self-paced sink (ctr_audio.cpp:6-9). On red the mix runs inside SDL's device callback (DirectSound.cpp:662) and the pacing is the driver's; the same questions (did the mix run late, did the output gap) would need new counters in the callback — a patch — or offline measurement |
| Clipped samples/grains (`ecretes`) | Changed meaning | ds_emul clamps at 16-bit and counts (ds_emul.cpp:426-430). Red's mixer sums in float and never clamps; `Capture` converts with `lrintf` and no clamp (DirectSound.cpp:653), so over-full-scale shows as wrap or as whatever SDL's float→device conversion does — measurable from the `D2_DSOUND_WAV` capture, not from a counter |
| Grains over full scale, limiter grains, gain-min | No limiter exists | DirectSound.cpp has no limiter (grep over the file: no gain staging in the mix path). The over-full-scale question is measurable from the float mix (a patch counter in `MixLocked`) or offline from the WAV |
| The mixer's peaks (`c_peak`/`c_peakall`) | No counters; measurable offline | The WAV capture holds every sample; peaks and clipping are computed from it |
| The profiler row `kProfSound` | AOT-only wiring | ctr_game.cpp is the AOT shell and `d2rt::dsound` is ds_emul; red's INFO tab is red_app.cpp's stats hooks (red_app.cpp:160-180), where a sound row would need a red-side answer |
| `D2_SONTRACE` voice tracing | No equivalent | The red layer has its own ring-buffer refill logic (DirectSound.cpp:15-17) but no trace switch |
| `D2_DSOUND_WAV` (red's own) | Yes — this is the red build's diagnostic | A WAV of the mixed output on the card (compat.c makes sdmc: the current device); peaks, clipping and gaps are checked offline from it |

So of F3's three named diagnostics — the sondiag lines, the mixer's peaks, clipping — none survives as a counter on red; all three survive as **measurements from `D2_DSOUND_WAV`**, plus new counters in `DeviceCallback`/`MixLocked` if in-run lines are wanted (a patch to DirectSound.cpp, MIT, in tools/redivivus/patches). F1's own question — whether SDL3's audio suffices — is a verification run, as red-parity.md says; the diagnostics work above depends on it. Size: S-M for the capture-based checks (set `D2_DSOUND_WAV` in a scripted run, analyze the WAV), M for in-run counters. What I am least sure of: the SDL driver's identity and behaviour on the 3DS (not in the repo); whether `D2_DSOUND_WAV`'s file lands somewhere a scripted run can read (the layer's current device is sdmc: per task 35's proposal 49 note, but no run has used it); and whether the float mix ever exceeds full scale in practice on red — the AOT build's 85%-of-grains figure was ds_emul's 32-bit sum, and red's float sum has different headroom.

## 4. A9, the crash handler: installed on red, never seen to run

### 4.1 What is installed and what it writes

`session::start_log` (src/app/ctr_session.cpp:303) calls `install_exception_handler` (:319, :394-398): `threadOnException(on_cpu_exception, g_exc_stack + sizeof g_exc_stack, WRITE_DATA_TO_HANDLER_STACK)` — the main thread's handler, the default for the others. The red build's `__wrap_main` calls `session::start_log()` (red_main.cpp:127, before `__real_main` at :161), so **the handler is installed on red** — red-parity.md row A9 says exactly this ("attached but not shown… No fault has been made to show it").

`on_cpu_exception` (ctr_session.cpp:236-276), once only (a second exception ends the app with `svcBreak(USERBREAK_PANIC)`, :240-241): flushes the queued log lines from the faulting thread (`app::writer_crash()`, :243); writes two lines to game.log — `crash: <type> at pc …, fsr …, far …, lr …, sp …, cpsr …` (:246-249) and `crash: r0-r12 …` (:251-256); calls the shell's `crash_report` hook with r[0..15] (r13 = sp, r14 = lr, r15 = pc, :258-264); logs `crash: handing the fault to Luma3DS (luma/dumps/arm11)` (:265); then removes itself (:268) and re-runs the faulting instruction (:271-276, via `resume_regs` :228-234) so Luma3DS still shows its screen and saves its dump — for a VFP exception it traps instead (:269-270). The red build's answer is `crash_report` in red_main.cpp:79-91, wired at :122: it writes `red: fault: pc … lr … sp … far …` and the r0-r12 lines to the log.

### 4.2 How a fault could be made on purpose without touching the game's source

The established pattern is a file on the card the red glue reads, exactly as `RED_SCREENS` is asked for: `tools/redivivus/ctr-run.sh:93` writes the seconds into `sdmc:/3ds/3ds-d2/red/screens.txt` on the emulated card, and compat.c's `red_screens_start` reads that file at start (tools/redivivus/ctr-compat/compat.c:499-505; `RED_DIR` at :457) to schedule the capture. The same shape for a fault: **a file (say `sdmc:/3ds/3ds-d2/red/fault.txt`) holding a number of seconds, read by the red glue at start (compat.c's constructor, beside `red_screens_start`), and a thread of the port's own that faults deliberately when the time comes** — a write to an unmapped address, the cheapest data abort. docs/redivivus.md:91 records that exactly this was done before to find the sched_yield bug: "a fault made on purpose after a time (a thread of our own, for the test only)". No game source is touched; the file is written by the runner beside `screens.txt` (ctr-run.sh:93's pattern) and the faulting thread is port code in compat.c or src/red, behind the file's presence — a test build's knob, absent in a normal build's runs. (Redivivus' own `ServerGameLoop` carries deliberate fault branches — Source/D2Game/Game/Server.cpp:1463-1472, `dwUpdateTick` 1 → a null write, 2 → a write at `0xc0000001`, 3 → `UnrecoverableInternalErrorHalt` + exit, 4 → `D2_ALLOC_AT(0x70000000)` — but driving them means depending on the game's source and its `dwUpdateTick` field, which the task excludes.)

### 4.3 What the handler writes, and how the kept report is checked by a scripted run

The fault run's game.log (on the card, `sdmc:/3ds/3ds-d2/logs/`) carries the `crash:` lines (ctr_session.cpp:246-256), the `red: fault:` lines (red_main.cpp:82-90) and `crash: handing the fault to Luma3DS`; the session never reaches `close_log`, so there is no `session: closed` line (ctr_session.cpp:344-352 — a log without it is a crash, kept at the next start). At the next start, `start_log` moves the unclosed session's logs into a report folder before they are replaced (ctr_session.cpp:313 → `report::keep_unclosed_session`, ctr_report.cpp:1444-1466): `sdmc:/3ds/3ds-d2/reports/<YYYYMMDD-HHMMSS>-<build>/` (`make_report_dir`, ctr_report.cpp:252-262) with the game.log, stderr.txt and traces, and a `report.txt` whose `reason=` is **`crashed (CPU exception)`** when the log carries `crash:` lines (`reason_of`, ctr_report.cpp:300-310) — on red the build suffix is `-red` (red-parity.md row A4 records a kept red run as `reports/<time>-<build>-red`). The scripted check is then three greps and a file test on the card after two runs: (1) the fault run's log has the `crash:` and `red: fault:` lines and no `session: closed`; (2) the next run's start moved it — `reports/*-red/report.txt` exists with `reason=crashed (CPU exception)`; (3) the top screen showed the report "to send" (row A4's RED_SCREENS picture pattern). ctr-run.sh already has the shape of such a check (its missing-capture diagnostic at :183-184). Size S: the fault file + thread (S), the runner's two-run check (S). What I am least sure of: whether the handler runs on a *game* thread on red — `install_exception_handler` sets the main thread's handler as the default for the others (ctr_session.cpp:396's comment), and red's game threads are real system threads made by the layer (compat.c), so a fault on one of those should reach it, but no fault has shown it (row A9); whether Luma3DS/Azahar produces a dump the report copies (`copy_new_dumps`, ctr_report.cpp:1460) under Azahar; and whether the re-run fault (:271-276) behaves the same on red's real threads as on the AOT build's guest thread — the hand-back exists for Luma's screen, and under Azahar there is no Luma screen, so what the player sees after the fault is unverified.

## 5. Shared files, glue, order, sizes — the four rows at a glance

| Row | Shared files that serve as they are | Glue each core needs | Order | Size |
| --- | --- | --- | --- | --- |
| J2 bot port | bot_port.cpp/h (protocol, ops, read-many machinery — pure POSIX + `Cpu`/`rt::`); tools/lab (the controller, unchanged); D2BS's headers read where they stand | red: the runtime answers (1.4), the stand-in's `hostptr`/`mapped`, the shell hooks (red_app.cpp:95, red_main.cpp:121, before_stage), soc:U before listen, the packets patch line; then rows and wrappers per address (1.6) | runtime answers → shell wiring → addresses in the order the lane meets them → packets hook → stubs | M, then S, then L per address batch, M, M-L |
| C6 gold pickup | gold_pickup.cpp (compiles against the stand-in as it is); item_pick, extras, stash (already red's); the five wrappers + the sweep case (already in red_calls.cpp) | red: one patch hunk at Server.cpp:1493 calling a port frame function (0008's shape); gold_pickup.cpp into the unit list; AOT keeps the site | after I1 (network role) for the network scan; single-player any time | S-M |
| F3/F1 sound | ctr_video_audio.cpp (both cores); the `D2_DSOUND_WAV` capture (the layer's own) | red: nothing to start — set `D2_DSOUND_WAV` in a run and analyze; in-run counters would be a patch to DirectSound.cpp; the INFO row a red stats hook | after F1's verification run | S-M (capture checks), M (counters) |
| A9 crash handler | ctr_session.cpp's handler and report path (both cores already); red_main.cpp's `crash_report` (already wired) | red: the fault file + thread in the red glue (compat.c/src/red), the runner's two-run check; AOT needs nothing | any time; independent of the others | S |

## 6. What could not be determined from the code

1. **The D2BS struct layouts other than `UnitAny`** (section 1.2): Path, Room1/Room2, Level, Act, PresetUnit, StatList, Skill, the data unions and the txt rows were not compared field-by-field against Redivivus' declarations. The lab reads through them constantly; a wrong offset reads wrong data silently. This is the largest single gap in section 1.
2. **Which SDL audio driver the red 3DS build uses** (section 3.2): SDL3 is built in the image (`/opt/ctr-sdl3`), not in the repository; nothing here records the driver's identity or its buffering, so "SDL's audio to ndsp" rests on the task's words and docs/redivivus.md:65, not on a file I could read.
3. **The two interpretations of `0x7C0D43`** (section 1.3): D2BS's `ItemPriceList` and the port's quest-record `pBitBuffer` cannot both be right; the red row's span covers the address either way, but what it answers there is unverified.
4. **Whether the exception handler runs on a red game thread** (section 4.3): installed as the main thread's default, never exercised; red's threads are the system's own, made by the layer.
5. **The host's `rt::net_role() == 1` on red** (section 2.4): answered by red_net.cpp, but no hosted red game has shown the gold pickup's network scan take that branch.
6. **The free mode's clock accounting on red** (section 1.4): `real_clock`/`hold_guest_clock` have no red answer, and what "taken out of the game's clock" means when the clock is the host's is a decision, not a fact in the code.
