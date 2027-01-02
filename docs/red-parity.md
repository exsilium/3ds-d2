# The red build's parity list

## Parity on 2027-01-01 · issue #206

| Group | working | attached but not shown | the game's own | nothing | not determined | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A Shell | 5 | 2 | 2 | 0 | 0 | 9 |
| B Screens | 6 | 1 | 0 | 0 | 0 | 7 |
| C Controls | 6 | 1 | 0 | 0 | 0 | 7 |
| D Speed | 6 | 1 | 1 | 1 | 0 | 9 |
| E Cinematics | 1 | 0 | 0 | 0 | 0 | 1 |
| F Sound | 3 | 0 | 0 | 0 | 0 | 3 |
| G Saves | 2 | 0 | 1 | 0 | 0 | 3 |
| H PlugY | 4 | 2 | 0 | 0 | 0 | 6 |
| I Network | 1 | 3 | 0 | 0 | 0 | 4 |
| J Test hooks | 2 | 1 | 0 | 1 | 0 | 4 |
| K Other | 2 | 0 | 1 | 0 | 0 | 3 |
| **Total** | 38 | 11 | 5 | 2 | 0 | 56 |

### Remaining work in dependency order

Sizes cover the next check or change, including unfinished parts of working rows. S, M and L mean small, medium and large. I1 sizes the first trial only. D1 is per routine and H4 per event or quest.

1. **Shell** — A1 (S), A2 (S), A3 (S), A5 (M), A7 (S–M), I4 (S), A9 (S), A4 (L), G3 (S), K3 (M).
2. **Screens and controls** — B1 (M), B2 (M), C1 (S), C2 (S), C3 (M), C4 (M), C5 (M–L), C6 (M), B5 (M), B6 (S), B7 (S–M), A6 (M).
3. **Speed** — J4 (L), D1 (L), D2 (M–L), D4 (M), D3 (M), D5 (S–M, block size and release done; rescue remains), D7 (S–M), D8 (M), D9 (S), A8 (L).
4. **Cinematics and sound** — E1 (S), F1 (S–M), F2 (S), F3 (S), B3 (L).
5. **The rest** — G2 (M), H1 (L), H2 (M–L), H3 (L), H4 (M), H5 (M), H6 (M), I1 (S), I2 (L), I3 (M), J1 (S), J2 (L), J3 (M), K1 (S).

## How to read the rows

First checked at `737103a`, and each row brought up to date by the task that changed it since (the rows name their runs), against the [3DS runs](redivivus.md#what-a-3ds-build-needs), [speed measurements](red-speed.md), [accessors](red-accessors.md), `src/red`, the shared app and game units, and the red build list and patches in `tools/redivivus`. Run and picture names below refer to those Azahar records. The 29 December results supersede the earlier black bottom screen and slow scripted runs.

- **Attached today** describes the AOT build. **The red build today** counts each feature once. **Working** means the named part was seen in Azahar. **Attached but not shown** means a shared path is wired and still needs the stated demonstration. **The game's own** means Redivivus or its platform layer supplies the behaviour. **Nothing** means the port feature is absent. **Not determined** identifies unresolved behaviour.
- **To attach** covers remaining work. Keep each feature in one shared file and put only core-specific access beside it. Task 12's ways are a source patch (1), a hook into shared code (2), a measured function replacement (3) and named tables or callbacks (4). The boundary translates addresses through mapped globals and call wrappers. Check layouts individually against K3.

## The app's shell

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| A1 | Game files found on the SD card (or the CIA's RomFS); `Game.exe` refused unless it is 1.14d, with what to do on the screen | `src/app/ctr_game.cpp` (main), `src/game/game_exe.cpp` | nothing of the game at all (file reads; the check reads Game.exe's bytes) | the game's own — Redivivus reads the MPQs from `/3ds/3ds-d2/game`; no Game.exe exists in a red build, so there is nothing to check | small — settle MPQ error guidance. No executable check applies. |
| A2 | First-run folders, and `settings.txt` — every option in this list persists there | `src/app/ctr_game.cpp` (load_settings, save_settings), `src/game/settings_file.h`, `port_options.h`, `play_options.h`, `aim_settings.h` | nothing of the game at all | **working** — The red build compiles `src/app/ctr_settings.cpp` and reads and writes the AOT build's own `settings.txt`. pad-ctr starts from `pad-ctr.settings.txt` (`maphelp=1`), finds the MAP tab's help up as that says, puts it away, and the run's `settings-after.txt` has `maphelp=0`. The AOT core's own knobs in the file are answered with nothing. | small — the options whose features are not attached yet (3D, the speed natives, PlugY) take effect as those rows land. |
| A3 | The one log: `game.log` and `stderr.txt`, the session lines, the environment line, the heartbeat | `src/app/ctr_game.cpp` (logline, open_log), `src/platform/ctr/log.c`, `src/app/ctr_writer.cpp` | nothing of the game at all | **working** — The log is opened, written and closed by the shared session unit (`src/app/ctr_session.cpp`, its writer `ctr_writer.cpp`) from `src/red/red_main.cpp`, which wraps the game's `main`; what the game and the layer print goes into it a line at a time. Every scripted run starts with the starting, session, environment lines and ends with `session: closed`. No heartbeat lines yet. | small — the heartbeat's lines (A6, J4). |
| A4 | Problem reports and Sentry, with the app's own TLS module; reports kept, offered, sent, with screenshots and topics | `src/app/ctr_report.cpp`, `src/app/ctr_tls.cpp`, `src/tls/`, `src/app/ctr_screenshot.cpp` | nothing of the game at all (reads logs and Luma dumps) | **working** — The red build compiles `ctr_report.cpp`, `ctr_tls.cpp` and `src/game/report.cpp`. A red run ended before its close was kept at the next red start as `reports/<time>-<build>-red` with reason "did not end normally", and the top screen showed the AOT build's problem-reports list with it "to send" (30 December, RED_SCREENS picture). The TLS module is in the red CIA's RomFS. Sending one, the report asked for by the player at a session's end, and Luma dumps are not shown. | small–medium — show a send from the CIA; offer the session's report at the end where the player asked for one. |
| A5 | A title of its own beside the AOT one: the CIA, title ID 0xD2D3E, the HOME-menu name, the banner, the build ID's `-red` suffix | `tools/redivivus/ctr-cia.sh`, `tools/redivivus/ctr-build.sh` (red-build.h), `packaging/cia/` | nothing of the game at all | **working** — The 28 December CIA new-game run installed the separate title in Azahar and passed world.txt. | medium — add CI and dev packaging. Console installation remains unchecked. |
| A6 | The INFO menu: fps, memory against its limits, the sprite cache, hitches, runtime messages, the report and profiler-run buttons | `src/game/second_screen.cpp`, `src/app/ctr_game.cpp` (show_stats, profiler_heartbeat, hitch_heartbeat) | reads of Game.exe addresses, plus runtime counters | **working** — The RED_SCREENS INFO picture shows time, fps, worst gap, draw core and time, arena and malloc (red_app.cpp). | medium — feed cache, hitch and message rows and report/profile actions into SecondScreen through shared callbacks (A4, D3, J3). |
| A7 | HOME and exit: the apt hook, the suspending notice, no sleep while a socket is live, the orderly session close | `src/app/ctr_game.cpp` (apt_hook, apt_service, net_hold_service, close_log) | nothing of the game at all | **attached but not shown** — The pump's service is `session::apt_service` and the session's apt hook is installed (`src/red/red_app.cpp`); a close asked for there posts the game's own quit. The game's files stay open across a HOME trip (`rt::suspend_files` does nothing in this core). No run has pressed HOME or closed from it. | small — press HOME and come back, and close from HOME, on a console or in Azahar by hand; decide whether the game's files must be closed for the trip. |
| A8 | Memory modes: the 124 MB CIA mode, the 178 MB layout with beyond-arena linear memory for sprites, the heap budget and the arena layouts | `src/app/ctr_game.cpp` (reserve_arena, __system_allocateHeaps), `src/runtime/rt_layout.h`, `docs/memory-178.md`, `docs/memory-budget.md` | nothing of the game at all (host memory) | **the game's own** — Red CIA requests 124 MB. The ELF control had 56064 KiB of arena in a 106264 KiB heap. See [measurements](memory-budget.md#red-in-the-124-mb-mode-206). | Verify on hardware and in later acts before changing the split. |
| A9 | The CPU exception handler, and a crashed session's files kept for a report | `src/app/ctr_game.cpp` (on_cpu_exception), `src/platform/ctr/` | nothing of the game at all | **attached but not shown** — Fault made, handler not seen in Azahar — `session::start_log` installs the shared exception handler; the red build's answer writes the fault's registers to the log (`src/red/red_main.cpp`). A fault made on purpose (`RED_FAULT=<seconds>` to `ctr-run.sh`, a file `red/fault.txt` on the card read by `compat.c`, a thread of the port's own that sleeps then writes to the unmapped IO page at `0x50000000`): the thread starts and fires (seen in Azahar), the game stops producing log output at the fault, but **no `crash:` lines and no `red: fault:` lines reach the log** — Azahar does not deliver the data abort to the handler registered by `threadOnException` (`svcKernelSetState` type `0x10000`). The session is unclosed and kept at the next start, but with reason "did not end normally" rather than "crashed (CPU exception)", which needs the `crash:` lines. Whether the handler runs on a console (where Luma3DS delivers the exception) is not shown. | small — done: the fault file and thread are in; what remains is a console run to show the handler's lines, and the call stack by the linked game's symbols. |

## Screens and presentation

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| B1 | The bottom screen and its tabs: MAP, HELP, KEYS, ZOOM, INFO, CONTROLS, PANEL, the OPTIONS and GAMEPLAY pages | `src/game/second_screen.cpp`, `src/game/help_rows.h` | draws from reads of Game.exe addresses (the UI table `0x7A27C0`, panel rectangles); the drawing itself nothing of the game at all | **working** — pad-ctr switches MAP → KEYS → INFO → MAP through SecondScreen. The MAP and INFO pictures show actual content. | medium — check the other tabs and share option application and persistence (A2). The settings callback is empty. |
| B2 | The top screen's presentation: the stretch and its filter, wide 800 mode, the 1:1 zoom window, the 50 Hz refresh option | `src/app/ctr_present.cpp` (draw_stretched, draw_stretched_wide, draw_window, frame_lock), `src/game/port_options.h` | nothing of the game at all (host drawing of the frame the game hands over) | **working** — The 29 December Kurast run shows the shared 400×240 stretch on core 2. RedPresent takes indexed frames before SDL conversion (0005). | medium — check the wired zoom toggle and connect filter, wide and 50 Hz options to ctr_present.cpp through shared settings (A2, B1). |
| B3 | 3D from one flat frame, depth and maximum rows | `src/game/depth_writer.h`, `depth_tags.cpp`, `stereo_draw.h`, `src/app/ctr_present.cpp` | `src/red/red_depth.cpp` wraps 13 D2Uni slots. Patch 0011 marks cel runs, portraits and weather. | **attached** — Azahar draws both eyes and the top-screen row cycles off, wide and 3D. | See [the map](red-3d.md) for the POSIX selector and capture script. Check the physical slider on hardware. |
| B4 | The automap on the bottom screen: tiles drawn by the port from the game's map data, units captured from the game's own pass | `src/game/automap.cpp`, `src/game/dcc_decode.cpp`, `src/game/mpq.cpp` | a call of game functions by address (the stub at `0x6CB5B0` runs the map setup and units pass), writes at addresses (the scroll and clip globals), reads of the map layer `0x7A5164` | **working** — The Azahar MAP picture shows town tiles, NPC names and the player cross. Patch 0005 calls red_automap.cpp for the units pass. | done — automap.cpp draws in both builds. automap_aot.cpp installs the AOT stub. |
| B5 | The PANEL and ZOOM 1:1 views, and a pop-up box shown alone | `src/game/second_screen.cpp` | reads of Game.exe addresses (panel and item-name rectangles) | **working** — panel-ctr (7 checks, 0 failed): the inventory opened from the KEYS tab, the bottom screen switched to the PANEL view on its own ("bottom:panel reached", "ok: bottom:paneltab"), and the ZOOM tab showed its 1:1 crop ("bottom:zoom reached"). The item description pop-up is not shown: red_app.cpp's item_tip hook is empty, and it needs depth_tags.h's tip_rect, which the red build compiles since the 3D mode and does not answer the hook with yet. | medium — share the item description reader through mapped roots and check an isolated pop-up (B1, B2). |
| B6 | The on-screen keyboard | `src/game/osk.cpp` | reads the focused-control pointer `0x7D55C8`; sends WM_CHAR (a Windows message) | **working** — osk-ctr (6 checks, 0 failed): R+Select in the game opened the chat line, the OSK came up on the bottom screen ("bottom:keyboard reached"), "Hello" was typed through the OSK's own keys (log: "keyboard: 'H'", 'e', 'l', 'l', 'o'), backspace with B ("keyboard: backspace"), and OK with START sent the line and closed the keyboard ("keyboard: OK", "bottom:!keyboard reached"). Checks bottom:typed:6, :7, :9 all pass. (With skillpad=0 in settings: with skill buttons on, ZR+Select is the shortcut instead of R+Select.) | small — check focus and dismissal on the bottom screen (B1). Patch 0003 suppresses the system keyboard. |
| B7 | Screenshots into the Camera album, paired with the bottom screen | `src/app/ctr_screenshot.cpp` | nothing of the game at all | **working** — The shot hooks are the session's (`session::request_shot`, `take_shot_request`, `save_shot`). pad-ctr's `shot` step logged `screenshot: sdmc:/DCIM/103NIN03/HNI_0037.JPG (640x480) and the bottom screen` and the file was the game's picture in play. | small — SELECT+Y by a real button. |

## Controls

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| C1 | The pad scheme: the circle pad walks, touch is a touchpad, the buttons are mouse buttons and hotkeys, the R, ZR and Select layers | `src/game/controls.cpp`, `src/game/pad_history.h`, `src/app/ctr_input.cpp` (poll, apply_pad) | Windows messages (WM_MOUSEMOVE, WM_*BUTTON*, WM_KEY*, WM_CHAR) into the game's window procedure | **working** — pad-ctr enters by taps, walks by circle pad and toggles the menu with START through the shared input pump. | small — check physical touchpad movement, mouse buttons and modifier layers. Persist mappings through A2. |
| C2 | Presses shorter than a frame kept: the pad history and the 4 ms sampler | `src/game/pad_history.h`, `src/app/ctr_input.cpp` (input_main) | nothing of the game at all | **attached but not shown** — partly shown: In Azahar, pick-ctr logged core -1 at setup. The first frame started presentation on core 2, then the pump logged "input: the pad read every 4 ms on its own thread". Autoplay bypasses physical sampling. | small — confirm a physical press and release between pumps reaches the game once (C1). |
| C3 | The auto-target: A and B aim before they click | `src/game/auto_target.cpp`, `src/game/aim_settings.h`, `src/game/aim_faq.h` | reads of Game.exe addresses (units, the item-name rectangles `0x7C54A0`, the UI flag), plus Windows messages; no game code called | **working** — aim-ctr: the auto-target ran with aim=1 and aimtrace=1. Its log shows "aim: stats: 1 presses, 0 targets... 66 scans of 1018 units, 443 us on average" — game_aim_world() (d2_units.cpp) reads the game's units through the red_globals.txt table. A and B presses were processed ("aim: A: nothing to aim at, a plain click"). No target was selected: the character was in town with no NPC or object within the cone and range. Showing a target selected needs a run near an NPC or monster. | medium — check mapped unit and label reads and changes from AIM settings (B1, C7, K3). |
| C4 | Menu navigation: flicks, cells, the gold dialog, the pre-game screens | `src/game/menu_nav.cpp`, `src/game/d2_menus.cpp` | reads of Game.exe addresses (control lists, panel places), plus Windows messages | **working** — menunav-ctr (4 checks, 0 failed): the inventory opened from the KEYS tab, and the circle pad flicked. Extensive "menu:" lines in the log: "menu: flick right from 430,330: cell, to 467,325", "menu: held right from 467,325: cell, to 496,325" (steps again while held, menu_repeat_ms=150), wrapping at the grid's edge ("round, to 353,325"). game_menu_world() (d2_menus.cpp) reads the inventory's cells through the red_globals.txt table. A fresh character opening the gold dialog in Azahar also logged form 1, amount 0 and maximum 0 through the five-part reader. | medium — show flick selection before play, inventory cell movement and gold entry. Check control and panel mappings (C7, K3). |
| C5 | Skill buttons, run by tilt, the game's own walk, map places, panel walk, store tabs and waypoint acts on ZL/ZR | `src/game/controls.cpp`, `src/game/d2_walk.cpp` | Windows messages, plus calls of game functions by address (the walk routine, the shop-tab routine) | **working** — skill-ctr (2 checks, 0 failed): with skillpad=1, B and Y alone in the game world are skill hotkeys — log: "skill: button B: skill key 1", "skill: button Y: skill key 2". The walk system ran during the circle pad tilt ("walk: kept off units: 46 polls..."). ZR+X opened the inventory (remapped to 'I' on the skill layer). Store tabs, waypoint acts and map places not shown. | medium–large — share walk and panel-step registration, fill map_places and expose sSetWaypointArea with its act argument (red_calls.cpp). Test store, waypoint and panel movement (C1, C4). |
| C6 | The item pickup helper with Y, the item list on the map, gold pickup | `src/game/item_pick.cpp`, `src/game/gold_pickup.cpp` | gold pickup a call of a native at a Game.exe address (the site at ServerGameLoop+0xfc) plus calls of game functions by address; the helper reads at addresses plus Windows messages | **working** — Patch 0017 calls RedGoldSweepFrame beside the stash and extras hooks. In Azahar a temporary fixture gave Tester 37 gold and dropped it through GoldDropGoldFromInventory with inventory open. The sweep left the player's own drop until Tester walked away and back. With the row on, one pile was picked up in 50 scans and the balance reached 37 by server frame 900. With it off the same walk left the balance at zero through frame 1200. The item helper: the red pump calls item_scan every 200 ms with the client unit table and temporary space for item names. In Azahar, pick-ctr opened inventory with ZR+X, dropped a starter item with Y and picked it up with ZR and the D-pad. The picker reported it left the ground after 607 ms. | small — verify the list on the map. |
| C7 | Telling menus from the game world — the state every control row reads | `src/game/d2_state.cpp` | reads of Game.exe addresses (the player unit `0x7A6A70`, the UI table `0x7A27C0`, the check at `0x45B450`) | **working** — load-input-ctr logged menus, play, Escape panel and menus again through d2_state.cpp and the mapped globals. | done for these transitions. |

## Speed: drawing, sprites, threads

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| D1 | The 39 natives: whole routines replaced — the DC6 blitters, the light stamps, the decoders, PathSearch, UnitWalk, StatGet, and the rest | `src/game/d2_native.cpp`, `d2_memory.cpp`, `dcc_native.cpp`, `native_sites_table.h` | a native in place of a game function (a hook at its address) | **the game's own** — The red-speed town run reaches 25 fps without the 39 replacements after patch 0003 stops script polling. The cap hides spare time. | large per measured bottleneck — use shared routines with thin call adapters only where J4 justifies way 3. |
| D2 | The floor queue: floor tiles drawn beside the game's thread | `src/game/d2_native.cpp` (install_floor_queue), `src/app/ctr_game.cpp` (floor_main) | sites around the floor pass in ViewDraw2 (calls of natives at Game.exe addresses), plus a host worker thread | **deferred** — the full pass took 7.1% standing and 7.7% walking in camp excluding present (arm32). Only flat tile draws could move to core 2 beside presentation and reads. | Keep synchronous drawing. See [measurements](red-speed.md#the-floor-queue-on-red-task-76-206). |
| D3 | The sprite cache's governor and floor | `src/game/sprite_governor.cpp`, `src/game/d2_memory.cpp` (sites sprite_cache_floor, sprite_cache_counter) | sites, plus writes and reads at Game.exe addresses | **working** — Red builds the shared governor. Patch 0016 supplies the cache limit, usage and eviction count. The floor defaults to 16 MiB and accepts spritemb. | Growth tested at 2 MiB. Arena pressure, spare and rescue signals still need coverage. |
| D4 | The read path: direct reads, priority, rate, frame reads, tiles and sprites ahead, sprite headers, the draw-miss fetch, the I/O worker | `src/game/storm_reads.cpp`, `frame_reads.cpp`, `tiles_ahead.cpp`, `sprites_ahead.cpp`, `sprite_headers.cpp`, `draw_miss.cpp`, `src/app/ctr_game.cpp` (io_main) | sites in Storm/SFile.cpp and the sprite cache, plus a host I/O worker | **working** — Shared natives via `0015-read-path.patch` and `src/red/red_reads.cpp`. Win32Posix uses `rt_read_core.cpp` through `src/red/red_files.cpp` for prefetch, retained sprites and the emulator SD model. | Town exercised archive reads, prefetch and headers. Monster misses, class loads and hardware timings still need a run. |
| D5 | The memory pool's sites: block size, block rescue, release | `src/game/d2_memory.cpp` | sites in Fog/Memory.cpp | **block size attached and measured** — Patch 0021 asks `RedPoolBlockSize` in `InitPoolSystem` for the block size of classes with units of 1 KiB and more; `src/red/red_memory.cpp` answers from the `poolblock=` knob (default 128 KiB, the AOT build's `kCtrPoolBlock`), clamped to at least one unit. `RedPoolSay` (in the patch) logs each manager's classes at setup; `RedPoolStateSay` (patch 0022, task 100) logs every manager's held memory, blocks and per-class blocks every 10 s beside the arena figures. Shown on fixture cards: the log carries `pool blocks: 128 KiB (the game's own: 512 KiB)` for classes 6-13, the clamp line for class 14, and the per-class lines for both the Global and Client Pool Systems. Task 100's comparison (world + way-out-ctr, two runs each, all PASS): **128 KiB blocks save memory on red** — the pool holds about 4000 KiB less in world (18181 vs 22147-22403 KiB, ~18%) and about 3300 KiB less on average in way-out, at the cost of ~2.3-2.5x more blocks; the arena's peak is roughly unchanged. **Block rescue** does not apply as it is — the AOT `heap_rescue` reads the sprite cache at Game.exe addresses; on red the cache is `gSpriteCacheMemory` in SpriteCache.cpp, reached only through source hooks. **Release** attached as the try-lock variant (task 104, proposal 155, patch 0023): the layer gains `TryEnterCriticalSection` (pthread_mutex_trylock on the section's recursive mutex) and `RedPoolRelease` in Fog/Memory.cpp takes the manager's and each class's lock only where free, frees the empty blocks as `InitMemoryManagers` does, and leaves what is busy for the next pass — called from the port's 10 s beat behind `poolrelease=` (0 off, the default). Measured (world + way-out-ctr, on/off, two clean runs each, all PASS, sound on): the pass is safe (two 660 s runs PASS, heartbeat regular, 0 busy skips, longest pass 319 us) but frees little in these fixtures — 1.7-2.2 MiB in a walking session (clean ON runs end ~2.2 MiB below clean OFF runs), 64-192 KiB in world, nothing while standing — so the default stays off, the knob left for a long churning session. See [the section](redivivus.md#the-memory-pools-sites-on-red-206-row-d5-tasks-99-100-and-104). | Block rescue still to attach, if a measurement justifies it. Release attached behind `poolrelease=`, default off (task 104): freed little in the fixture sessions; the knob is left for a long churning session, and the owner may flip the default (the AOT build releases on demand; the clean way-out pairs separate by ~2 MiB). |
| D6 | Monster and player mode pacing | `src/game/monster_pace.cpp`, `player_modes.cpp` | sites in D2Client/Engine/Gfx.cpp | **working** — Shared files compiled unchanged (ctr-project.cmake), natives through the red_native seam. Patch 0019 hooks Gfx.cpp: RedMonsterMode in sPrecacheMonsterModeSprites before the sAsyncLoadMonsterSprites call, RedPlayerModes replacing the sUpdateNearbyUnitGfx call in ProcessGameGfxLists, and the walk interval as RedMonsterPaceInterval (100 ms on, 600 off). The PlayerModes native's guest_call targets (0x470070, 0x46fb60) reached through extern "C" wrappers in the patch and stash_call cases in red_calls.cpp. Fixture (pacing-on-ctr / pacing-off-ctr, memory-ctr walk): with monsterpace=1, playermodes=2 the log shows "monster pace: a monster's modes asked for one every 100 ms" and "[rt] monster pace: 22 modes asked for, 22 let through, 489 calls left for later, 98 not paced" plus "[rt] player modes: 29 asked for in 3 ms, 29 loaded..."; with both off, "monster pace: off, a monster's modes asked for at once", all calls "not paced", and no player-modes heartbeat lines. Save hashes identical across on/off runs. The memory-ctr walk did not reach the Blood Moor (autoplay "expect level2" FAILED); monster mode requests still came from monster-class units near the camp. | A run that reaches the Blood Moor and fights monsters, to exercise the pacing under load. |
| D7 | Sound defer | `src/game/sound_defer.cpp` | sites in D2Client/Sound/SoundHdr.cpp | **working** — All five shared sound natives via SoundHdr and the red CPU adapter. | Table changes and completed loads seen in Azahar. Eviction under pressure and console latency remain unmeasured. |
| D8 | The core-2 workers: the render thread, floor worker, I/O worker, sound thread, SD writer, stall watcher | `src/app/ctr_present.cpp` (render_main), `src/app/ctr_game.cpp` (floor_main, io_main, start_writer_thread, stall_main) | nothing of the game at all (host threads) | **working** — The Kurast presentation run shows the shared render thread on core 2. SDL handles game sound. | medium — share the worker startup and queues for floor, I/O, audio, writer and stall checks where needed (D2, D4, F1, J3). |
| D9 | The port's file-reading code, reusable as it is: the MPQ reader and the DCC/DC6 decoder | `src/game/mpq.cpp`, `src/game/dcc_decode.cpp` | nothing of the game at all (file reads) | **working** — mpq-ctr: the opening cinematics played through the port's own player. red_rt.cpp's host_path now logs video and archive lookups. The log shows the loose file not found ("red: host_path Data\\Local\\Video\\New_BLIZ640x480.bik: no Data in /3ds/3ds-d2/game"), then the MPQ archives found ("red: host_path patch_d2.mpq -> /3ds/3ds-d2/game/patch_d2.mpq", "d2xvideo.mpq -> ...", "d2video.mpq -> ..."), then the video played ("cinematic: 640x480, 367 frames at 24/1 fps, sound on") — read from the archive by the port's own MPQ reader (mpq.cpp's mpq_find_stored). dcc_decode.cpp is still absent from ctr-project.cmake. | small — link dcc_decode.cpp when needed. It is absent from ctr-project.cmake. |

## Cinematics

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| E1 | Cinematics played through the port's Bink 1 decoder, with skipping and the bottom screen's video panel | `src/game/bink/`, `src/game/cinematics.cpp`, `src/game/mpq.cpp`, `src/app/ctr_present.cpp` (draw_yuv), `src/app/ctr_audio.cpp` | writes at Game.exe addresses (the renderer table's video slots `0x74c4dc`/`0x74c4e0`/`0x74c4e4` and the 48-byte stub at `0x6c7cc0`), plus the decoder reading the MPQs | **working** — Both opening videos finished in Azahar (367 and 184 frames, none dropped). A click skipped one. RedPlayVideo in 0005 enters the shared player. | small — share the set_video and end_video calls with red_app.cpp and check the bottom panel. Only cinematics_aot.cpp needs the AOT entries. |

## Sound and music

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| F1 | Sound and music out: the ndsp sink under the runtime's DirectSound emulation, the mixer with its limiter | `src/app/ctr_audio.cpp`, the runtime's DirectSound shims (`src/runtime/`, WinVita's ds_emul) | nothing of the game at all (host audio behind the runtime's shims) | **working** — sound is mixed and pulled in Azahar. The fixture suite (world + sondiag-world-ctr, task 96) on a fresh card carrying the DSP firmware (`dspfirm.cdc`, copied by `scripts/azahar-dspfirm.sh` from `dist/dspfirm.cdc` when it is there, as `run-game-azahar.sh` does for AOT cards): the red game.log carries `[rt] sondiag-raw: callbacks=3669 mixes=3669 nonzero-samples=3127996` — the mixer runs and produces non-zero samples through the run. The judge's sound mark (`# fixture-mark: sound`) checks this line for scripts that ask for sound. Task 113 showed what the ear would judge, by numbers in Azahar (the suite world + sondiag-world-ctr + sondiag-way-out-ctr + cine-play-ctr + cine-skip-ctr, all PASS under a 600 s cap, on a card carrying the DSP firmware): the mixer's peaks over the session are not silence — sondiag-world-ctr's six `sondiag(10s)` windows read `crete=0` (the first, while the opening videos play and the game's own mixer is silent), then 14139, 14139, 13530, 22525, 7400, and the walk outdoors (sondiag-way-out-ctr, twenty windows) reads `crete=5259`-`22985` once in the Blood Moor, 8 986 337 non-zero samples mixed over the session (`[rt] sondiag-raw: callbacks=9266 mixes=9266 nonzero-samples=8986337`). Music and effects are told apart in the lines by the voices census (patch 0024, `sondiag-voices: playing=N sounding=M fed=K fed-sounding=J`): the fed streams are the buffers the SFile stream pump locks while they play and feeds in 16 KiB chunks — the music and ambience pump — against one-shot effects written whole before they play (buffer shape does not separate them: the music buffer is stereo 256 KiB, but four of the eight effect buffers are too; D2 plays every buffer looping at the DS layer, so looping does not either); standing in the camp `playing=1-2 fed=1`, through the walk `playing` up to 7 with `fed` up to 4 (music plus the outdoors ambience). Clipping counted: `ecretes=0/0grains` in every window of both runs (these quiet scenes never clip; task 96's louder run counted 190 samples in 21 grains). The limiter's work: red has none — `limiteur=0grains gain-min=100%` in every window (row F3). No underruns: `trou>35ms=0` in every window, `trou-max` 25.8-25.9 ms against the ~23.2 ms callback period (1024 frames at 44100 Hz). The AOT CIA's side by side in Azahar (sound-camp, sound-moor): 39 `sondiag(10s)` windows each, all `sortie-vite=0 trou>35ms=0` (no underruns), `ecretes=0/0grains`, `limiteur=0grains gain-min=100%` (the AOT build has the output limiter; it never engaged in these quiet scenes), `avance-min` 232-2205 ms (the music stream pump's locked-ahead lead as the tracks change) — AOT's line now carries the per-window peak too (task 122, proposal 181: the heartbeat appends `crete=`, parsed from ds_emul's stat_line, which reads the same c_peak the mixer feeds), its session peak reads on a clean exit (`[son] arret: ... crete=14139`). Whether sound is heard right is a console's to say. The red mixer has no limiter (limiter off, row F3). | small — the port's own mixer and limiter beside SDL3's audio (the AOT limiter lives inline in the third-party WinVita file and cannot be shared as-is; task 96 step 2); a console run to hear it. |
| F2 | A cinematic's soundtrack on its own ndsp channel | `src/app/ctr_video_audio.cpp` (the sink, shared by both cores), `src/game/cinematics.cpp` (the player) | nothing of the game at all | **working** — seen in Azahar by numbers (task 113). red_rt.cpp connects the shared sink on ndsp channel 1, beside the game mixer's channel 0; the sink writes its own lines to the one log (open with rate and channels, first write, first sound out, a line every ~3 s while a video plays, and a close with the channel's totals) and the player its own (the first frame shown against the frames of sound already played, and at the end the drift — ms of sound played against ms of video). cine-play-ctr (both logos let play, PASS): logo 1 (New_BLIZ640x480.bik, 367 frames at 24 fps) — first write +66 ms, first sound out +105 ms, first frame shown with 1292 frames of sound already played, the periodic lines peaking 22947-26879 with non-zero samples growing to 1.3 M, ended 367/367 shown 0 dropped, `ended with sound: 15296 ms played against 15291 ms of video (drift 5 ms)`, close peak 26879 non-zero 1327416; logo 2 (BlizNorth640x480.bik, 184 frames) — drift 14 ms, close peak 32767 (full scale) non-zero 679521; after the videos no more video audio lines while `sondiag-raw` grows to 2320099 with voices `playing=1-2 fed=1` — the game's own channel (the menu music) taking over. cine-skip-ctr (both skipped by right clicks, PASS): while the videos play the game's mixer reads `nonzero-samples=0` and voices `playing=0` while the video's channel sounds (first sound out +103/+82 ms, close peaks 22947/30403, non-zero 210388/247785, drift -6/-7 ms at the skip); after the skips the game's channel takes over (non-zero growing to 2038514, voices `playing=1 fed=1`). The judge's sound mark now fails a sound-marked run whose played video's channel carried no sound. The same measures from the AOT CIA in Azahar side by side (the scripts `tests/m4/scripts/sound-camp`, `sound-moor`, `cine-play`, `cine-skip`, all run): cine-play (exit 0, clean close) — logo 1 first sound out +82 ms, `ended with sound: 15291 ms played against 15291 ms of video (drift 0 ms)`, close peak 26879 nonzero 1327416; logo 2 first sound out +84 ms, drift 4 ms, close peak 32767 nonzero 679521 — the same peaks and non-zero counts as red's (the same videos through the same decoder), no video audio lines after the end, the game's channel taking over (the sondiag windows' `avance-min` - then 696 ms, the menu music stream feeding); cine-skip — logo 1 skipped at frame 0 (close: no sound written), logo 2 skipped at frame 17/184 after 801 ms played (close peak 13504 nonzero 75763), the game's channel taking over after (`avance-min` 2089/2321 ms); the AOT game mixer's session peak on the clean exits: `[son] arret: ... crete=14139 errsortie=0` and `crete=14140` — not silence. What still needs a console: how it sounds. | small — a console run to hear both logos and the skip (E1). |
| F3 | Sound diagnostics: clipping, the mixer's peaks, the `sondiag` lines | `src/app/ctr_sondiag.cpp` (shared: the counters, the feed functions, the line's format — ds_emul.cpp's own on AOT), `src/app/ctr_game.cpp` (the profiler checklist, AOT), `src/red/red_app.cpp` (red glue: the settings key, the line at show_stats) | nothing of the game at all | **working** — The shared unit `src/app/ctr_sondiag.cpp` holds the counters and formats the `sondiag(10s)` line in ds_emul's own format; patch 0020 feeds them from Redivivus' DirectSound.cpp (MixLocked: clipped samples, grains over full scale, the peak, the mix time; DeviceCallback: the gap between callbacks, the lock hold, the write time), plus plain counters independent of the setting (callbacks, mixes, non-zero samples mixed, logged as `[rt] sondiag-raw:`) that say whether the mixer runs at all. Turned on by `sondiag=1` in settings.txt (a scripted run's key; the INFO tab's profiler checklist is not wired on red yet). Shown in Azahar with sound playing — sondiag-world-ctr (world.txt's steps into a game, `sondiag=1`), on a card carrying the DSP firmware `dspfirm.cdc`, session closed at 123 s wall: the red game.log carries the line every 10 s with the counters moving, `[rt] sondiag(10s): trou>35ms=0 trou-max=25852us sortie-min=14us verrou-max=1us melange-max=1928us ecretes=190/21grains \| flux: depasse=0 reprise=0 fin=0 rejoue=0Kio avance-min=- \| rejoue: crete=0 nonnul=0/0 reprise-ms=0/max0 fin-ms=0/max0 \| somme>pleine-echelle=21grains max=42654 limiteur=0grains gain-min=100% \| crete=42654 (limiter off)` — clipping counted (190 samples in 21 grains), grains over full scale (largest sum 42654), the mixer's peak (42654), the gap, lock-hold and mix times. sortie-vite is dropped from red's line (task 122, proposal 176): on red every SDL_PutAudioStreamData write returns at once, so the figure would count every write and show nothing; the gap between callbacks (trou>35ms, trou-max) is what shows lateness there. Round 1's zero counters were the card, not the feeds: the fixture's fresh card has no `dspfirm.cdc`, so the first `SDL_OpenAudioDeviceStream` fails ("DSP init failed: dspfirm.cdc missing!", driver n3ds) and the second opens a device (n3ds, S16LE 44100 Hz stereo, 1024 frames, not paused) that pulls 3 silent callbacks and stops; with the firmware copied to the card from `dist/dspfirm.cdc` (as `run-game-azahar.sh` does for AOT cards), both opens succeed and the callback pulls continuously (3623 callbacks, 2936539 non-zero samples in the run). The fixture path still reads zero until its card carries the firmware. The red mixer has no limiter (limiter off) and no streaming-voice ring (the flux:/rejoue: fields stay zero). | done — the fixture card carries `dspfirm.cdc` (task 96: `scripts/azahar-dspfirm.sh`, one helper both run scripts use); wiring the INFO tab's profiler row (A6). |

## Saves

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| G1 | Characters in the port's one save folder, shared with the AOT build | `src/runtime/rt_shims_files.cpp` (the save paths mapped), `src/app/ctr_game.cpp` (kSaveDir) | nothing of the game's code (the runtime maps the game's file paths) | **working** — All six load-ctr runs loaded the AOT Paladin in Act 3 with its mercenary and saved on exit through D2_SAVE_DIR (0003). | done |
| G2 | A load that would lose an item refused (the big stash's extra squares) | `src/plugy/stash.cpp`, `src/plugy/extras.cpp` | S4 and S1 in PlayerSave.cpp, E22 in InvTbls.cpp | **working** — [Azahar fixture](red-plugy.md#testing-the-load-refusal-g2) reloaded a scroll in column nine with big stash on. Off, it stayed in menus with the shared notice and identical save hashes. A separate malformed .d2x was refused too. | Single player in Azahar. Console unchecked. |
| G3 | The game's own settings (registry, `D2.ini`) kept where the port keeps them | `src/runtime/rt_shims_advapi32.cpp`, `src/runtime/rt_shims_files.cpp` | nothing of the game's code | the game's own, but in the red build's own folder (`/3ds/3ds-d2/red`), not shared with the AOT build | small: point the layer's paths at the shared folder, or accept the split — a decision; deps none |

## PlugY

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| H1 | Stash pages and the shared stash, with PlugY's buttons in the stash panel; the `.d2x` and `.sss` files in PlugY's formats | `src/plugy/stash.cpp`, `stash_ui.cpp`, `guest.h` | S1–S25 and B1–B6 in [the map](red-plugy.md), patch 0006 | **working** — Single-player stash linked. Azahar moved a ring from personal page 1 to 2, saved, reloaded and found it there. The shared toggle showed Shared Page 1. | Network transfer stays under H6. Shared gold and charm rules still need play tests. |
| H2 | PlugY's panel buttons and the character's extra pages; stat and skill points taken back | `src/plugy/panel_ui.cpp`, `pages.cpp`, `points.cpp` | P1–P10 in patch 0007 | **working** — `panels-ctr` in Azahar showed a stat refund and reassignment, Next and Previous, and the skills confirmation | Skill refund after confirmation and later pages still need checking |
| H3 | PlugY's extras: big stash, points a level, /players, item level, life and mana, a new map, the cow portal, Nihlathak's portal, ladder rune words, full experience, Cain, the Battle.net button off | `src/plugy/extras.cpp`, `points.cpp` | 30 sites (plugy_extras) | Attached by patch 0008 (E1–E30) and `src/red/red_extras.cpp`. Azahar: extras-ctr kept frames with the life and mana numbers over the globes and "Item Level: 6" in a ring's popup; bigstash-ctr the stash panel ten by ten in PlugY's own TradeStash picture, opened from beside the saves through the mod-file hook; the log carries the first-run line of each hook that ran (regen map flag on, runes/experience/inventory tables, town file, mod file, item level, life/mana flag on, big-stash flag). /players has a row now (PlayerCountOverride, task 59 proposal 73) but no run has exercised it. No scripted game reached the cow portal, Nihlathak, points-a-level, shift-limit or Battle.net hooks. | Play tests for the cow portal, Nihlathak's portal, points a level, shift limit and Battle.net off; the regen map shown by a second visit to an area; /players exercised by a run. |
| H4 | The World Event and the Uber Quest | `src/plugy/world_event.cpp`, `uber_quest.cpp` | 10 sites (plugy_world_event 4, plugy_uber_quest 6) | Attached by patch 0008 (W1–W4, U1–U6) and `src/red/red_events.cpp`. events-ctr entered a normal game with both options on: the log's lines from the game look-up (W3), client join (W4) and room init (U6) hooks, and the World Event's own line at the join ("1176 Stones of Jordan sold, the event at 1194", its item compiled through the patched cube-input wrapper). The event itself and the Uber portals were not played. | Play tests: Stones of Jordan sold to trigger the event and the clone, the Pandemonium portals and the uber bosses' AIs. |
| H5 | Chat commands | `src/plugy/commands.cpp`, `src/game/osk.cpp` | C1 and its stub in patch 0007 | **working** — `panels-ctr` typed `/page 2` on the keyboard and opened the extra page | Other commands untested, life and mana display depends on H3 |
| H6 | PlugY in a network game: the host's rows, the `.d2x` with the save, commands in packet 0x3a | `src/plugy/PORTING.md`, `src/plugy/stash.cpp`, `docs/network.md` | S26–S40 in [the map](red-plugy.md), patch 0012, plus the client's command path (RedAutomapPass calls stash_client_frame every UI pass; kSendToServer 0x478350 wrapped in red_calls.cpp) | **working but for the save write-back** — `net-stash-ctr` hosts a TCP/IP game in Azahar twice: the character's `.d2x` (777 bytes, two pages) is sent at each join ("sent to the host", "arrived") and its pages loaded from it ("entered with 2 pages"); the stash panel opens in the hosted game and an item is moved between pages (page 2 chosen on the host through packet 0x3a, 0x9d back; auto-001/auto-002.bmp). The `/save` chat command is submitted (the keyboard log) but no save follows, and the menu's exit item leaves without saving on red | The write-back (S33–S38, "written from the host's") still needs its demonstration; why /save produces none is not isolated. The joining side was not run (task 41's net-join-ctr). |

## Network play

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| I1 | TCP/IP games between consoles over Wi-Fi | `src/runtime/rt_net_core.cpp` (the core; the AOT glue `src/runtime/rt_shims_net.cpp`, the red glue `src/red/red_net.cpp`) | nothing of the game's code (the runtime serves the game's own Winsock calls) | **working, a join shown both ways** — The game's sockets on the red build are the port's own core, reached from the layer's socket calls (patch 0010, `src/red/red_net.cpp`). net-host-ctr hosts a TCP/IP game in Azahar; net-join-ctr joins one. Shown in Azahar (task 41): the red build joined the AOT lane's hosted game (`NET_HOST_ONLY=1 scripts/docker.sh test net`) — both characters in the camp in a picture from each side, the host's game naming the joiner on its leave, the sockets' lines in the red log; and the red build hosting (net-host-stand-ctr) was joined by the lane's second game through host.docker.internal (`NET_ADDR`) — Azahar lets a connection in from the machine. | two real consoles still to show. |
| I2 | Local wireless with no access point: the stream layer over UDS, the console list on the bottom screen | `src/runtime/rt_net_link.cpp`, `src/app/ctr_uds.cpp` (declarations in `src/app/ctr_uds.h`) | nothing of the game at all (a host carrier under the socket shims) | **attached but not shown** — `src/app/ctr_uds.cpp`, the carrier, is compiled into the red build and enabled from its glue as the AOT build's app does. In Azahar the carrier comes up with the GAMEPLAY row on (`net-wireless-host-ctr`: "the game's sockets are streams over local wireless", "hosting a network on channel 11, this console is node 1", the hosted game entered) and the same walk goes over TCP/IP with the row off (`net-wireless-off-ctr`, session closed). A second console joining over it is not shown. | medium — two Azahar instances in one room, or two consoles: the host's network listed on the joiner's bottom screen, a join at 10.255.0.1. |
| I3 | A network game's GAMEPLAY rows and the hello line beside the game's port | `src/app/ctr_netplay.cpp` (the app's own unit, moved out of `ctr_game.cpp`), `src/game/play_options.h`, `src/runtime/rt_net_core.cpp`, `docs/network.md` | nothing of the game at all | **attached in both builds, shown** — the hello said from the GAMEPLAY rows when hosting, the host's read when joined and its rows applied, the big stash's refusal and the wireless want stand in `src/app/ctr_netplay.cpp`, a unit that knows nothing of the guest, compiled into both builds; the AOT glue (`ctr_game.cpp`) and the red glue (`src/red/red_app.cpp`) each hand it their objects. Shown (task 41): the red host in Azahar served its hello (`3ds-d2 1 play=-`, its row set empty) and the lane's joiner read it and joined, both characters in the camp in a picture from each side; the host's log carries the unit's own `gameplay options:` line. | a hello carrying rows and a console pair still to show; deps I1, H6 |
| I4 | No sleep and no HOME while a socket is live | `src/app/ctr_game.cpp` (net_hold_service) | nothing of the game at all | **attached but not shown** — The session's hold reads the core's count of live sockets (`src/red/red_main.cpp`); the hosted run logs "network game: sleep and the HOME menu are off until it is left" and "…are back" at its end. HOME pressed during a network game is not shown. | small — press HOME in a hosted game on a console or in Azahar by hand. |

## Autoplay and test hooks

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| J1 | Autoplay scripts, with named bottom-screen targets and state waits | `src/game/autoplay.cpp`, `autoplay.h`, `tests/m4/scripts/`, `src/app/ctr_input.cpp` (apply_pad), `src/app/ctr_game.cpp` (g_autoplay_on) | drives the port's own controls; the state waits read Game.exe addresses (through d2_state.cpp) | **working** — pad-ctr passed seven checks with the shared Autoplay, including named tab targets, bottom waits and UI state checks. | small — revisit the failed Meshif tapunit lookup in red-speed.md against K3. Profile requests still have an empty hook (J3). |
| J2 | Bot port (TCP 4777, session only) | `src/game/bot_port.cpp`, `src/app/ctr_bot.h`, `src/game/bot_backend_aot.cpp` | Direct guest reads, writes and calls | Partial. Held reads on red cover client readiness, unit buckets, inventory ownership, NPC menus and 27 base-stat tables. In Azahar the controller checked five stats against held reads, toggled inventory, refreshed the quest log, opened Warriv’s Talk, walked to Akara, opened Trade, checked stock ownership, name and price, then closed the panels with an empty cursor. Free mode passed a player read. | Only scratch, five mouse/selection fields and the automap toggle are writable. ClickMap, clearing selection and SendPacket remain available. See [town calls](#j2-town-calls) for reads, NPC callbacks, panel controls and inventory traversal. Other calls and stubs, live missiles and tiles, and longer free-mode runs remain open. |
| J3 | Traces and profiler runs: sprite, file and frame traces, the guest code profile, the SD benchmark, the controls trace, the heartbeat and hitch counters, the stall watcher | `src/game/sprite_trace.cpp`, `draw_census.cpp`, `frame_trace.cpp`, `storm_reads.cpp`, `src/app/ctr_game.cpp` (profiler_switch, profiler_heartbeat, hitch_heartbeat, stall_main) | sites, plus reads at addresses, plus host counters | **working** — The profiled red-speed Azahar run produced function timings (RED_PROF and RED_UNITS in compat.c and ctr-build.sh). INFO logs frame gaps. | medium — share trace collectors, SD benchmark, heartbeat and stall watcher. Wire profiler controls and game hooks (A6, D group). Instrumentation inflates small calls. |
| J4 | Checking the game's code against a reference — the lanes' oracle (Box86 and the image today) | `tests/`, `scripts/docker.sh test aot`, `docs/aot.md` | nothing of the game in the app (host lanes) | **attached but not shown** — the uncapped cost is measured on the host (docs/red-speed.md, the 2026-12-31 sections: host CPU per presented frame under qemu, both builds, in the menu, standing and walking in the Rogue Encampment; the red build is in the same range in game, ~9x dearer at the menu; repeated in round 3 with the red build at `-O2` — clang, since the gcc `-O2` fault on entering a game is the Linux arm32 build's under qemu, not the console build's: the console build is gcc Release/`-O2` and plays, corrected in task 69 — with the same figures, so the optimisation level does not move them). No correctness oracle yet; no instruction counts (qemu's user mode has none); no console figures. | large — add reference checks, instruction counts and console behaviour before choosing speed work. |

### J2 lab engine

On red at `b27b0ba`, Azahar with the DuringCh5Mid fixture, `play=stash`,
`botport=4777` and `tests/m4/scripts/bot.txt`, I ran the first documented
experiment unchanged from `tools/lab` with
`node src/run.ts --experiment hammerdin-baal --profile azahar --ms 480000`.
The runner needed the red title folder `0d2d3e00`. These are all the wire
requests in order on the near link. Addresses and locale IDs are hex.
Answered means the port accepted the request. No subsequent step proved
an accepted result wrong. The script ended before its first wait.

| Request | Operation | Red |
|---|---|---|
| 1–10 | Info, including nine timing probes | Answered |
| 11 | Read 64 KiB at 401000 | Refused. The optional bandwidth probe exceeds the 4096-byte read limit. The engine continued. |
| 12 | Info | Answered |
| 13–14 | Read 4096 bytes each at 7a6000, 7d5000 | Answered both |
| 15–27 | GetLocaleString (524a30), IDs b4c, b4b, b4e, b4d, b4f, bd1, bcf, bd6, bd7, bd2, bd4, c2a, bd0 | Answered each |
| 28–40 | GetLocaleString, IDs 3f3, 3f2, 3f1, 3f0, 3f8, 3f9, 3f5, 57ce, 57cd, 57cc, 57d0, 57d3, b4a | Answered each |
| 41 | Read 4096 bytes at 7a0000 | Answered |
| 42 | Read 4096 bytes at 779000 | Refused (status 1). NTItemParser asked for `me.realm`. The D2BS getter failed reading `D2LAUNCH_BnData` at 7795d4. |
| 43 | Release | Answered |

#### Realm reads

Red now uses `D2Launch::MainMenus::D2IniData_launcher` (D2Launch/Src/MainMenus.cpp)
for 7795d4. The initial wire record at e0003000 exposed only the first eight bytes of
`szREALM` and the 24 bytes of `szCharacterRealm` at D2BS offsets d5 and 22d.
Other bytes in that page are zero. No account or password bytes are mapped.

On the same run repeated, requests 42 and 43 read 779000 and e0003000
successfully. The first wait was request 49. Autoplay reached the game.
LabTelemetry stopped reading HP at 6ce270 (request 1833, the minimum-stat
mask), then default.dbj stopped checking the shield at 7bcc4c (request
1868, D2CLIENT_bWeapSwitch). Both page reads returned status 1.

#### HP and weapon set

The next run read 6ce000 at request 1836 and 7bc000 at 1874. Both passed.
The minimum mask comes from `Fog::BitBuffer::gadwBitMasks[2]` as in
D2Common/Stats/StatsEx.cpp, with the stat list owner at offset 44.
The held HP read and GetUnitStat (stat 6, layer 0) agreed. Packet 97 in
D2Client/Game/SCmd.cpp calls ToggleExpansionTab in UI/Inv.cpp, which
changes `gbInvExpansionTabVisible`. Red reads that flag without swapping.

Telemetry next lost GetUnitName_I at 464a60 (status 2, request 1839).
The main script reached Storage.Init and failed marking an item in the
stash (Storage.js:738, then line 50). Its buffer row was undefined.

#### Monster names and expansion stash

Request 1814 called GetUnitName_I and 1815 read its result at e0004000.
All three name calls passed. Red calls D2Client/Unit/CUnit.cpp's GetName
only for a live monster in ECX with unit data, no other registers and no
stack arguments. The reply holds at most 127 UTF-16 code units and a zero.

The earlier successful page read at 7a0000 hid a wrong answer in game.
ExpCharFlag at 7a04f4 was zero-filled. Storage.Init chose four rows for
classic. With Game.cpp's CheckExpansion supplying the flag, the same
fixture passed stash initialization and reached Precast.checkCTA.
Telemetry stopped at GetStatList (6257d0, request 1834, status 2).
GetItemName succeeded but reading its output failed at request 1897.
The requested page began 32 bytes before scratch.

#### Stat lists and scratch pages

Red now accepts GetStatList (6257d0) for a known unit, state zero and flags
40 hex only. D2Common/Stats/StatsEx.cpp supplies the result. The held reader
follows up to 512 active children and exposes matching stat vectors. All
23 calls passed without a difference reported by the engine's held check.
The first GetItemName at request 1964 wrote 32 bytes into its first page.
Read 1966 succeeded. Only the overlap with scratch supplies bytes, with
zero padding outside it. There were 66 accepted GetItemName calls.

Telemetry stopped at request 1902 reading the pet and hireling list head
7bb5bc for GetMonsterOwner. The main script reached default.dbj:234,
where setting me.automap wrote D2CLIENT_AutomapOn at 7a27e8 (request
2365). Both were refused with status 1. Release was request 2776.

#### Pet owners and client writes

The engine implements GetMonsterOwner in `10-game.ts` by reading the list
at 7bb5bc. Red follows up to 4096 entries from RosterPets.cpp:34. For
each requested record it checks the GUID at +8 with GetRosterOwnerGUID
(D2Client/Game/RosterPets.cpp:513) against the held owner at +c. Only
those two fields, HP percent at +1c and the next link at +30 are exposed.
The direct call at 479150 takes only ECX, a roster GUID or a live monster GUID.

Outside scratch these are the complete set of direct four-byte writes. Paths start at
Redivivus `Source/`. The five ClickMap fields retain their existing ranges.

| Wire name and address | Redivivus variable and definition | Accepted values and purpose |
|---|---|---|
| D2CLIENT_AutomapOn 7a27e8 | UI::Draw::GFX_bShowUIFlag.Automap, globals/D2Client.cpp:112, D2Client/D2Client.globals.h:88 | 0 or 1, hide or show the client overlay |
| SEL_ID 7a6a78 | _Selection::nSelectedUnitGUID, D2Client/Game/Select.cpp:190 | Any 32-bit ID, temporary hover target |
| SEL_TYPE 7a6a8c | _Selection::eSelectedUnitType, D2Client/Game/Select.cpp:197 | Any 32-bit word, hover type |
| SEL_SET 7a6a94 | _Selection::bHasSelectedUnit, D2Client/Game/Select.cpp:203 | Any 32-bit word, hover flag |
| D2CLIENT_MouseY 7a6aac | Cursor::MouseY, D2Client/Engine/Cursor.cpp:118 | Any 32-bit coordinate, pointer position |
| D2CLIENT_MouseX 7a6ab0 | Cursor::MouseX, D2Client/Engine/Cursor.cpp:119 | Any 32-bit coordinate, pointer position |

The port logs the address and size of refused writes. Script filenames
and lines exist only on the controller. Match the refusal to the script
stack there, since op 3 carries just the address and bytes.

#### Hammerdin follow-up

The same command and fixture, with the runner selecting the title from
the CIA ticket. Request numbers restart with each connection.

| Run | Port log and wire requests (hex addresses) | Script log |
|---|---|---|
| Roster and automap | 1740 read 7bb000 and 2282 wrote 7a27e8 successfully. 2287 refused GetScreenSize at 4f5160, status 2. Release 2727. | Loader.js:323 tried to report the error. Misc.js:1060 threw on an undefined filename. The controller exited 0. |
| Resolution | 1874 read 7bb000, 2411 wrote 7a27e8, 2416–17 called GetScreenSize successfully. 3096 refused 8ba5000. | LabTelemetry.js:152 stopped in getCollision at 40-map.ts:265, reading ActMisc.pLevelFirst. The main script started UserAddon after the character config lookup failed. I stopped this run. |
| Character config and loaded map | 1874 read 7bb000 and 2998 wrote 7a27e8. 3273 refused AddRoomData (61a070, status 2). After SendPacket and a read of 7c0000, 3287 refused 8da1000 (status 1). Release 3562. | Town chores cleared inventory and reached fillTome / initNPC. Loader.js:323 called Misc.errorReport, which threw at Misc.js:1060. The controller exited 0 before a Baal fight. |
| Checked room queries | 1514 and 1518 added rooms, 1522–23 removed both. Red logged 25076 KiB free before and after, zero outstanding. 1573 refused the four-byte AlwaysRun write (7a0660). 1611 refused 8da1000. Release 1923. | fillTome / initNPC reached Pather.js:827 → Me.js:26 → 20-unit.ts:669. Town.js:584 then called getQuest through questdata.js:52 and 10-game.ts:129. Misc.js:1060 threw again. Exit 0. |
| Held quest bits | 1517 and 1522 added rooms, 1526–27 removed both. 1615–17 read 7c0000, 8da1000 and 8737000. AlwaysRun refused at 1577 and 1681. GetCurrentInteractingNPC (4b1620) refused at 1682, status 2. Release 2003. | Both fillTome and buyPotions reached initNPC. Both writes came from Pather.js:827 via Me.js:26. Town.js:1014 (shopItems) asked for the NPC. Misc.js:1060 threw while reporting the error. Exit 0, still in town. |
| Current NPC | Run requests 1572 and 1675 refused. GetCurrentInteractingNPC answered 1676, 1677 and 1681. GetRepairCost (62fe60) refused at 1683, status 2. Release 1981. | After fillTome and buyPotions / initNPC, Town.js:193 → Town.js:1394 → Me.js:636 → 20-unit.ts:1260 asked for the repair estimate. Misc.js:1060 threw. Exit 0 before Baal. |
| Run input and repair quote | 1579 accepted run input and 1698 answered GetRepairCost. 1592, 1691, 2240 and 2250 refused SendGamePacket_I (478350, status 2). Two rooms balanced, 25076 KiB free before and after. Release 2565. | Skill.js:523 and Precast.js:238 reached Unit.setSkill at 20-unit.ts:1147. Town chores logged errors. Baal started and tried useWaypoint from Harrogath to Worldstone Keep Level 2. Misc.js:1060 threw from Loader.js:323. Exit 0. No confirmed waypoint travel. |
| Skill menu command | 1581 answered 478350. Two rooms balanced, 25076 KiB free before and after. SendPacket 5110 and readMany 5113 returned status 0. Red logged area 109 then 0. | fillTome / initNPC logged “Couldn't interact with npc”, then useWaypoint targeted Kurast Docktown from Harrogath. No further reply for two minutes. Stopped the controller and runner. No confirmed arrival or Baal fight. |

A separate held probe matched one pet's owner to the direct call and got
zero with an extra argument. Automap writes of 0 and 1 read back correctly.
Value 2, a one-byte write and a four-byte write at 7a27ec all returned
status 1 (probe lines 10–12).

GetScreenSize takes no registers or arguments and reads GetResolutionMode
in D2gfx/Src/D2GFX.cpp:224. The controller uses me.charname to pick the
experiment's configuration. The launcher view now includes szNAME at bd
(D2Client/D2IniConfigStrc.h:353, 24 bytes). The two preceding account
and password fields stay unmapped. The map reader follows the current
act's existing levels and rooms with back-pointer checks, up to 256 levels
and 4096 rooms in all. It reads collision bounds without loading rooms.

The held quest reader follows GetQuestInfo at 7c0d43 to the buffer
pointer and its 96 bytes (D2Common/QuestRecord/QuestRecord.cpp:98).
It reads Fog::BitBuffer::gadwBitMasks at 6ce268. In a separate hold
all 768 bit tests matched GetQuestState at 65c310.

#### Room queries and movement

AddRoomData (61a070) and RemoveRoomData (61a0c0) call
D2Common/Dungeon/Dungeon.cpp:692,708. Both require the current client
act, a level linked to its generator, exact room origin and a null
or active room hint from that act. The native lookup uses a null hint.
D2Common/Drlg/Activate.cpp:368 skips an existing reference in
awRoomsInList[1]. Red tracks only references it acquired and removes
each at most once. Ending a hold (including wait, release or disconnect)
returns any outstanding references before the game can change acts.
Preset writes and FreePresetUnit remain refused.

On DuringCh5Mid I changed each of the five add arguments in turn to
ffffffff and tried a removal without a load. Red refused all six.
I then checked the active room pointer after each add and removal.
The four holds below ended with 20 pairs, a disconnected socket, an
explicit release and one more pair on the same room. Outstanding counts
are before cleanup, the second free reading after it.

```text
bot port: room release: 20 added, 0 outstanding, arena free 28148 -> 28148 KiB
bot port: room release: 1 added, 1 outstanding, arena free 28148 -> 28148 KiB
bot port: room release: 1 added, 1 outstanding, arena free 28148 -> 28148 KiB
bot port: room release: 1 added, 0 outstanding, arena free 27636 -> 27636 KiB
```

GetCurrentInteractingNPC (4b1620) takes no registers or arguments. With a
player present it returns GetInteractedUnit (D2Client/UI/npcmenu.cpp:3636)
only for a monster in the client's unit tables with the GUID reported by
GetInteractedUnitGuid. In town without an interaction the plain call, an
extra stack argument and an ECX argument each returned zero. The three
successful wire replies above do not establish a nonzero result.

D2CLIENT_AlwaysRun maps to gnAlwaysRun (D2Client/Game/Game.cpp:212).
GetMouseClickFlags at line 324 uses it to set the 0x08 flag on movement input.
The client also saves the setting (D2Client/UI/ui.cpp:4223 and
UI/MiniPanel.cpp:55). A four-byte 0 or 1 at 7a0660 with a live player
requests ToggleAlwaysRun (UI/CmdTbl.cpp:692) only on a change. The port
never writes gnAlwaysRun directly. It remembers the preference before
the first change and checks the connection after each pump until it
can restore that preference on disconnect. The stats query clears its
interval counters. No other reader uses them in this build.

In Azahar a second request for run left it on across a wait. Reconnecting
after release, a held socket drop and a free-mode drop showed the original
0 each time. A byte and the word 2 were refused. The repair quote was 832
gold. Changing any one of its six arguments returned zero.

The four refused calls above were skill selections (0x3c). The controller
supplies a skill ID, hand and item ID. ActivateSkillSlot in
D2Client/UI/SpellSel.cpp:832 takes a bound slot instead. The generic
sender remains unavailable to scripts. The script error reporter lost
the underlying exception, so the last refusal alone cannot establish
why waypoint travel failed.

At 478350 the port now recognizes only Unit.setSkill. EDI must be 9
and the sole stack argument must point to nine scratch bytes. The opcode
is 3c, followed by a little-endian skill ID, a zero byte, hand 00 or 80,
and owner ffffffff. In single player GetSkillByIdAndOwner must find
an uncharged skill with positive level including bonuses. The menu
filters out passive and disabled skills and requires leftskill for the
left hand (SpellSel.cpp:988–995). The port builds the menu command
with D2GSSendIntInt as at line 692. It never forwards the buffer.
The controller checks the player's held D2SkillListStrc pointers at
+8 and +c. Each hand's first selection is saved until disconnect, then
reselected if still valid on the same player. A hand already using
an item skill is left alone.

In Azahar both hands changed from 112 and 113 to Attack and returned to
112 and 113 on reconnect after both release and socket loss. Bad hand,
item owner, wrong length, wrong opcode, unknown ID and a right-only skill
on the left all returned zero. The later waypoint run logged five refused
page ranges but no refused skill command. The last red line showed area
0 with 41740 KiB reserved and 39880 KiB committed. Disconnecting the
controller produced no new frame log in 15 seconds. The trace records
completed requests only, so it does not identify the cause of the stall.

### J2 town calls

Paths below start in Redivivus `Source/` at the pinned revision. Wire numbers select operations.
The red backend walks the same bounded unit buckets for reads and calls. It checks inventory
ownership, skill membership, scratch bounds and live quest and waypoint pointers before use.
Unsupported calls fail dispatch. Invalid arguments to an allowed call return zero.

| Controller call | Redivivus function and location | Limits |
|---|---|---|
| GetUnitStat | StatsGetCurrentStat, D2Common/Stats/StatsEx.cpp:526 | Current value, live stat index and 16-bit layer |
| GetUnitState | StatsGetState, D2Common/DataTbls/ItemStats.cpp:29 | Live state index |
| GetSkillLevel | GetSkillLevel, D2Common/Skills/Skills.cpp:933 | Skill on this unit's list, bonus flag 0 or 1 |
| GetDifficulty | GetDificulity, D2Client/Game/Game.cpp:2046 | In game |
| GetQuestFlag | GetQuestState, D2Common/QuestRecord/QuestRecord.cpp:30 | GetQuestInfo, D2Client/UI/npcmenu.cpp:4805, 48 records of 16 bits |
| CheckWaypoint | CheckWaypoint, D2Common/Waypoint/Waypoint.cpp:192 | Client waypoint table, bit below 112 |
| GetUiVar_I | GetUIFlag, D2Client/UI/ui.cpp:3934 | Flag below 38 |
| GetUnitX, GetUnitY | GetCoords, D2Common/Units/Units.cpp:734 | Unit with a path |
| GetPlayerUnit | GetPlayerUnitUI, D2Client/Unit/CUnit.cpp:2832 | In game |
| GetSelectedUnit | GetSelectedUnit, D2Client/Game/Select.cpp:822 | In game |
| GetCursorItem | GetCursorItem, D2Client/Engine/Cursor.cpp:272 | In game |
| GetItemName | GetItemName, D2Client/UI/Inv.cpp:6125 | Live item, aligned scratch for 256–512 UTF-16 units |
| GetItemText | ItemsGetLine, D2Common/DataTbls/ItemTbls.cpp:411 | Live class index |
| GetCurrentInteractingNPC | GetInteractedUnit, D2Client/UI/npcmenu.cpp:3636 | Live client monster and matching interaction GUID, no arguments |
| GetRepairCost | CalcRepairAllCost, D2Common/Items/Items.cpp:5398 | Current player, difficulty, quest buffer and interacting NPC class (154 without an interaction). Null game and callback as in D2Client/UI/Inv.cpp:3829. Quote only |
| GetItemPrice | CalcTransactionCostThunk, D2Common/Items/Items.cpp:5368 | Akara buy or sell quote for current player and difficulty. The fourth argument is the quest record, also used by D2Client/UI/npcmenu.cpp:4625 |
| GetLevelText | LevelsGetLine, D2Common/DataTbls/LvlTbls.cpp:320 | Positive level within the table |
| IsTownByLevelNo | IsTownLevelId, D2Common/Dungeon/Dungeon.cpp:1279 | Same level bounds |
| GetRoomFromUnit | UnitGetRoom, D2Common/Units/Units.cpp:900 | Unit with a path |
| GetLocaleText | GetLocaleString, D2Lang/StrTable/strtable.cpp:39 | 16-bit ID, read-only view of the last result up to 511 UTF-16 units |
| Warriv Talk, Akara Trade | TalkOptionCallback and TradeOptionCallback, D2Client/UI/npcmenu.cpp:6941,5403 | Open NPC menu, matching interaction GUID, class, row, slot and label |
| CloseNPCInteract | CloseNPCInteract, D2Client/UI/npcmenu.cpp:5234 | Open NPC menu or shop |
| CloseNPCTalk | HandleEscapeKey, D2Client/UI/Text.cpp:6428 | Dismiss scrolling text with a null argument only |
| CloseInteract | CloseNpcInteraction, D2Client/UI/Text.cpp:6416 | Text interaction |
| ShopAction | Refused, D2Client/UI/npcmenu.cpp:4949 | Transactions can change gold and inventory. Trade opens the shop |
| SetUIVar | SetUIFlag, D2Client/UI/ui.cpp:5515 | Inventory only |
| ClearScreen | CloseActivePanels, D2Client/UI/ui.cpp:5705 | Leave automap and mouse alone |
| LeftClickItem_I | Refused, sClickItemLeft, D2Client/UI/Inv.cpp:7823 | Its layout pointer has no validated held record. The click can move items |
| GetItemFromInventory, GetNextItemFromInventory | GetFirstItem and GetNextItem, D2Common/Inventory/Inventory.cpp:655,4316 | Live inventory or item |

Of the 74 previously refused names, 26 are now allowed. The two refusals above and the 46 names outside this step remain disabled. See [the full wire list](red-rest.md), section 1.7.

## Anything else

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| K1 | A fatal error kept as a report (the fatal_exit sites) | `src/game/d2_memory.cpp`, `d2_memory.h`, `native_sites_table.h` | sites at FindPathBetweenExits+0x639 and the unmapped gap `0x681e09` | the game's own error manager (Fog's) | small: a hook at the source's fatal exit calling the port's report path; deps A4 |
| K2 | The renderer guard: the game's drawing routed through the port's presenter (the GDI renderer table's 54 entries rewritten) | `src/game/d2_native.cpp`, `src/game/depth_tags.h`, `src/game/cinematics.cpp` | writes at a Game.exe address (the table at `0x7c8cc0`) | **working** — The Kurast run shows frames reaching ctr_present.cpp through RedPresent (0005). arm_renderer_guard returns false and the presenter copies immediately. | done for routing. Keep the table guard in the AOT adapter unless measurements justify a different buffer lifetime. |
| K3 | The fixed-address ledger: the 462 addresses the port reads and writes, 178 of them named (task 14) | `tools/aot/recompile/src/bridge.rs`, `src/game/`, `src/plugy/guest.h` | reads and writes at Game.exe addresses | **working** — load-input-ctr state changes and the MAP picture exercise the address tables. red_globals.txt has 40 data entries and red_calls.cpp has 15 wrappers. | medium — extend the shared readers’ mappings as consumers land. Check uncertain layouts in red-accessors.md and the missing waypoint and gold calls (C5, C6). |

## Rows not determined, and why

A7 and I4 need HOME, resume and sleep checks with and without a live socket. A scripted quit only tests normal closure. I1 needs a console hosting and another joining over Wi-Fi. Socket mappings alone cannot settle it.

## The order of work

1. **Shell.** Settle storage and settings first. Extend the accessor boundary alongside its consumers. Check HOME again when I1 is available.
2. **Screens and controls.** Use C7 and the working tabs to check options, physical input and the remaining views.
3. **Speed.** Start with J4. Measure before replacing routines or adding workers. Check the memory budget in play.
4. **Cinematics and sound.** Check the video panel and listen to both audio paths. Budget stereo against measured frame costs.
5. **The rest.** Keep G2 with H1 before any release that loads characters with pages. Follow with the remaining PlugY, network, test and reporting work.
