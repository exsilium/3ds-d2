# The red build's parity list

## Parity on 2026-12-30 · issue #206

| Group | working | attached but not shown | the game's own | nothing | not determined | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A Shell | 5 | 2 | 2 | 0 | 0 | 9 |
| B Screens | 4 | 2 | 0 | 1 | 0 | 7 |
| C Controls | 2 | 5 | 0 | 0 | 0 | 7 |
| D Speed | 1 | 1 | 1 | 6 | 0 | 9 |
| E Cinematics | 1 | 0 | 0 | 0 | 0 | 1 |
| F Sound | 0 | 1 | 1 | 1 | 0 | 3 |
| G Saves | 1 | 0 | 1 | 1 | 0 | 3 |
| H PlugY | 0 | 0 | 0 | 6 | 0 | 6 |
| I Network | 0 | 0 | 0 | 2 | 2 | 4 |
| J Test hooks | 2 | 0 | 0 | 2 | 0 | 4 |
| K Other | 2 | 0 | 1 | 0 | 0 | 3 |
| **Total** | 18 | 11 | 6 | 19 | 2 | 56 |

### Remaining work in dependency order

Sizes cover the next check or change, including unfinished parts of working rows. S, M and L mean small, medium and large. I1 sizes the first trial only. D1 is per routine and H4 per event or quest.

1. **Shell** — A1 (S), A2 (S), A3 (S), A5 (M), A7 (S–M), I4 (S), A9 (S), A4 (L), G3 (S), K3 (M).
2. **Screens and controls** — B1 (M), B2 (M), C1 (S), C2 (S), C3 (M), C4 (M), C5 (M–L), C6 (M), B5 (M), B6 (S), B7 (S–M), A6 (M).
3. **Speed** — J4 (L), D1 (L), D2 (M–L), D4 (M), D6 (S), D3 (M), D5 (S–M), D7 (S–M), D8 (M), D9 (S), A8 (L).
4. **Cinematics and sound** — E1 (S), F1 (S–M), F2 (S), F3 (S), B3 (L).
5. **The rest** — G2 (M), H1 (L), H2 (M–L), H3 (L), H4 (M), H5 (M), H6 (M), I1 (S), I2 (L), I3 (M), J1 (S), J2 (L), J3 (M), K1 (S).

## How to read the rows

Checked at `737103a` against the [3DS runs](redivivus.md#what-a-3ds-build-needs), [speed measurements](red-speed.md), [accessors](red-accessors.md), `src/red`, the shared app and game units, and the red build list and patches in `tools/redivivus`. Run and picture names below refer to those Azahar records. The 29 December results supersede the earlier black bottom screen and slow scripted runs.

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
| A8 | Memory modes: the 124 MB CIA mode, the 178 MB layout with beyond-arena linear memory for sprites, the heap budget and the arena layouts | `src/app/ctr_game.cpp` (reserve_arena, __system_allocateHeaps), `src/runtime/rt_layout.h`, `docs/memory-178.md`, `docs/memory-budget.md` | nothing of the game at all (host memory) | the game's own — compat.c's fixed split (8 MiB linear, 48 MiB left to malloc, the arena as one block of the rest, 58 MiB of the 124 an ELF has in Azahar); the red CIA asks for 124 MB mode | large — share budget and sprite sizing policy through allocator adapters. Measure reservations before changing the contiguous arena (D3, D5, J4). |
| A9 | The CPU exception handler, and a crashed session's files kept for a report | `src/app/ctr_game.cpp` (on_cpu_exception), `src/platform/ctr/` | nothing of the game at all | **attached but not shown** — `session::start_log` installs the shared exception handler; the red build's answer writes the fault's registers to the log (`src/red/red_main.cpp`), and a session ended by a fault is unclosed, so A4 keeps it. No fault has been made to show it. | small — make a fault on purpose in a test build and show its lines and the kept report; add the call stack by the linked game's symbols. |

## Screens and presentation

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| B1 | The bottom screen and its tabs: MAP, HELP, KEYS, ZOOM, INFO, CONTROLS, PANEL, the OPTIONS and GAMEPLAY pages | `src/game/second_screen.cpp`, `src/game/help_rows.h` | draws from reads of Game.exe addresses (the UI table `0x7A27C0`, panel rectangles); the drawing itself nothing of the game at all | **working** — pad-ctr switches MAP → KEYS → INFO → MAP through SecondScreen. The MAP and INFO pictures show actual content. | medium — check the other tabs and share option application and persistence (A2). The settings callback is empty. |
| B2 | The top screen's presentation: the stretch and its filter, wide 800 mode, the 1:1 zoom window, the 50 Hz refresh option | `src/app/ctr_present.cpp` (draw_stretched, draw_stretched_wide, draw_window, frame_lock), `src/game/port_options.h` | nothing of the game at all (host drawing of the frame the game hands over) | **working** — The 29 December Kurast run shows the shared 400×240 stretch on core 2. RedPresent takes indexed frames before SDL conversion (0005). | medium — check the wired zoom toggle and connect filter, wide and 50 Hz options to ctr_present.cpp through shared settings (A2, B1). |
| B3 | The 3D mode: both eye images from the one flat frame, depth tags on the ground and the cut-outs, the depth and maximum rows | `src/game/stereo.h`, `stereo_draw.h`, `depth_tags.cpp`, `src/app/ctr_present.cpp` (draw_stereo) | writes at Game.exe addresses (renderer-table entries, the cel-kinds table `0x6e3688`, the tag writes), plus host drawing | **nothing** — The shared stereo drawing code exists, but take_depth_tags returns false and the mode controls lack app wiring. | large — connect shared depth tagging to draw hooks (way 2) and the shared presenter. Check both eyes and frame cost (B2, J4). |
| B4 | The automap on the bottom screen: tiles drawn by the port from the game's map data, units captured from the game's own pass | `src/game/automap.cpp`, `src/game/dcc_decode.cpp`, `src/game/mpq.cpp` | a call of game functions by address (the stub at `0x6CB5B0` runs the map setup and units pass), writes at addresses (the scroll and clip globals), reads of the map layer `0x7A5164` | **working** — The Azahar MAP picture shows town tiles, NPC names and the player cross. Patch 0005 calls red_automap.cpp for the units pass. | done — automap.cpp draws in both builds. automap_aot.cpp installs the AOT stub. |
| B5 | The PANEL and ZOOM 1:1 views, and a pop-up box shown alone | `src/game/second_screen.cpp` | reads of Game.exe addresses (panel and item-name rectangles) | **attached but not shown** — SecondScreen stages the views from the frame and panel geometry. item_tip is empty. Check both 1:1 crops in an inventory picture. | medium — share the item description reader through mapped roots and check an isolated pop-up (B1, B2). |
| B6 | The on-screen keyboard | `src/game/osk.cpp` | reads the focused-control pointer `0x7D55C8`; sends WM_CHAR (a Windows message) | **attached but not shown** — ctr_input.cpp steps OskPump with edit focus, and red_rt.cpp forwards characters. Show a focused name field accepting typed text and backspace. | small — check focus and dismissal on the bottom screen (B1). Patch 0003 suppresses the system keyboard. |
| B7 | Screenshots into the Camera album, paired with the bottom screen | `src/app/ctr_screenshot.cpp` | nothing of the game at all | **working** — The shot hooks are the session's (`session::request_shot`, `take_shot_request`, `save_shot`). pad-ctr's `shot` step logged `screenshot: sdmc:/DCIM/103NIN03/HNI_0037.JPG (640x480) and the bottom screen` and the file was the game's picture in play. | small — SELECT+Y by a real button. |

## Controls

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| C1 | The pad scheme: the circle pad walks, touch is a touchpad, the buttons are mouse buttons and hotkeys, the R, ZR and Select layers | `src/game/controls.cpp`, `src/game/pad_history.h`, `src/app/ctr_input.cpp` (poll, apply_pad) | Windows messages (WM_MOUSEMOVE, WM_*BUTTON*, WM_KEY*, WM_CHAR) into the game's window procedure | **working** — pad-ctr enters by taps, walks by circle pad and toggles the menu with START through the shared input pump. | small — check physical touchpad movement, mouse buttons and modifier layers. Persist mappings through A2. |
| C2 | Presses shorter than a frame kept: the pad history and the 4 ms sampler | `src/game/pad_history.h`, `src/app/ctr_input.cpp` (input_main) | nothing of the game at all | **attached but not shown** — red_app.cpp requests the 4 ms sampler and ctr_input.cpp replays PadHistory. Autoplay bypasses physical sampling. | small — confirm the thread starts and a physical press and release between pumps reaches the game once (C1). |
| C3 | The auto-target: A and B aim before they click | `src/game/auto_target.cpp`, `src/game/aim_settings.h`, `src/game/aim_faq.h` | reads of Game.exe addresses (units, the item-name rectangles `0x7C54A0`, the UI flag), plus Windows messages; no game code called | **attached but not shown** — apply_controls supplies game_aim_world. Show A and B selecting the intended nearby targets before clicking. | medium — check mapped unit and label reads and changes from AIM settings (B1, C7, K3). |
| C4 | Menu navigation: flicks, cells, the gold dialog, the pre-game screens | `src/game/menu_nav.cpp`, `src/game/d2_menus.cpp` | reads of Game.exe addresses (control lists, panel places), plus Windows messages | **attached but not shown** — apply_controls supplies game_menu_world when navigation is enabled. Scripted taps do not test flicks. | medium — show flick selection before play, inventory cell movement and gold entry. Check control and panel mappings (C7, K3). |
| C5 | Skill buttons, run by tilt, the game's own walk, map places, panel walk, store tabs and waypoint acts on ZL/ZR | `src/game/controls.cpp`, `src/game/d2_walk.cpp` | Windows messages, plus calls of game functions by address (the walk routine, the shop-tab routine) | **attached but not shown** — Shared Controls handles skill and tilt options. pad-ctr shows ordinary walking only. Show a skill cast and a tilt change to run. | medium–large — share walk and panel-step registration, fill map_places and expose sSetWaypointArea with its act argument (red_calls.cpp). Test store, waypoint and panel movement (C1, C4). |
| C6 | The item pickup helper with Y, the item list on the map, gold pickup | `src/game/item_pick.cpp`, `src/game/gold_pickup.cpp` | gold pickup a call of a native at a Game.exe address (the site at ServerGameLoop+0xfc) plus calls of game functions by address; the helper reads at addresses plus Windows messages | **attached but not shown** — ctr_input.cpp steps ItemPicker. Skill buttons can enable pickup, but red_app.cpp leaves play_now at zero. Show a ground item reaching inventory. | medium — feed GAMEPLAY flags to the list and buttons, then share gold_pickup.cpp through a server hook and pass the missing periodic cleanup argument (A2, K3). |
| C7 | Telling menus from the game world — the state every control row reads | `src/game/d2_state.cpp` | reads of Game.exe addresses (the player unit `0x7A6A70`, the UI table `0x7A27C0`, the check at `0x45B450`) | **working** — load-input-ctr logged menus, play, Escape panel and menus again through d2_state.cpp and the mapped globals. | done for these transitions. |

## Speed: drawing, sprites, threads

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| D1 | The 39 natives: whole routines replaced — the DC6 blitters, the light stamps, the decoders, PathSearch, UnitWalk, StatGet, and the rest | `src/game/d2_native.cpp`, `d2_memory.cpp`, `dcc_native.cpp`, `native_sites_table.h` | a native in place of a game function (a hook at its address) | **the game's own** — The red-speed town run reaches 25 fps without the 39 replacements after patch 0003 stops script polling. The cap hides spare time. | large per measured bottleneck — use shared routines with thin call adapters only where J4 justifies way 3. |
| D2 | The floor queue: floor tiles drawn beside the game's thread | `src/game/d2_native.cpp` (install_floor_queue), `src/app/ctr_game.cpp` (floor_main) | sites around the floor pass in ViewDraw2 (calls of natives at Game.exe addresses), plus a host worker thread | nothing | medium–large — share the floor queue and worker, with hooks around the floor pass if J4 warrants it (D8). |
| D3 | The sprite cache's governor and floor | `src/game/sprite_governor.cpp`, `src/game/d2_memory.cpp` (sites sprite_cache_floor, sprite_cache_counter) | sites, plus writes and reads at Game.exe addresses | **nothing** — compat.c reports 64 MiB to select the game's smallest caches. No adaptive governor or floor is linked. | medium — feed shared sprite_governor.cpp from cache accounting hooks and apply the floor there (A8). |
| D4 | The read path: direct reads, priority, rate, frame reads, tiles and sprites ahead, sprite headers, the draw-miss fetch, the I/O worker | `src/game/storm_reads.cpp`, `frame_reads.cpp`, `tiles_ahead.cpp`, `sprites_ahead.cpp`, `sprite_headers.cpp`, `draw_miss.cpp`, `src/app/ctr_game.cpp` (io_main) | sites in Storm/SFile.cpp and the sprite cache, plus a host I/O worker | nothing — the game's own reads through the layer | medium — share read scheduling, prefetch and worker code through SFile and SpriteCache hooks (J4, A8). |
| D5 | The memory pool's sites: block size, block rescue, release | `src/game/d2_memory.cpp` | sites in Fog/Memory.cpp | nothing | small–medium — connect shared pool rules at Fog/Memory.cpp allocation and release points (A8). |
| D6 | Monster and player mode pacing | `src/game/monster_pace.cpp`, `player_modes.cpp` | sites in D2Client/Engine/Gfx.cpp | nothing | small — call shared pacing logic from Gfx.cpp hooks if J4 warrants it. |
| D7 | Sound defer | `src/game/sound_defer.cpp` | sites in D2Client/Sound/SoundHdr.cpp | nothing | small–medium — hook SoundHdr.cpp into shared deferral logic (F1). |
| D8 | The core-2 workers: the render thread, floor worker, I/O worker, sound thread, SD writer, stall watcher | `src/app/ctr_present.cpp` (render_main), `src/app/ctr_game.cpp` (floor_main, io_main, start_writer_thread, stall_main) | nothing of the game at all (host threads) | **working** — The Kurast presentation run shows the shared render thread on core 2. SDL handles game sound. | medium — share the worker startup and queues for floor, I/O, audio, writer and stall checks where needed (D2, D4, F1, J3). |
| D9 | The port's file-reading code, reusable as it is: the MPQ reader and the DCC/DC6 decoder | `src/game/mpq.cpp`, `src/game/dcc_decode.cpp` | nothing of the game at all (file reads) | **attached but not shown** — cinematics.cpp tries loose files before mpq.cpp. Log an archive hit during playback to establish which path ran. The MAP picture uses automap.cpp’s own cell decoding. | small — check archive playback and link dcc_decode.cpp when needed. It is absent from ctr-project.cmake. |

## Cinematics

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| E1 | Cinematics played through the port's Bink 1 decoder, with skipping and the bottom screen's video panel | `src/game/bink/`, `src/game/cinematics.cpp`, `src/game/mpq.cpp`, `src/app/ctr_present.cpp` (draw_yuv), `src/app/ctr_audio.cpp` | writes at Game.exe addresses (the renderer table's video slots `0x74c4dc`/`0x74c4e0`/`0x74c4e4` and the 48-byte stub at `0x6c7cc0`), plus the decoder reading the MPQs | **working** — Both opening videos finished in Azahar (367 and 184 frames, none dropped). A click skipped one. RedPlayVideo in 0005 enters the shared player. | small — share the set_video and end_video calls with red_app.cpp and check the bottom panel. Only cinematics_aot.cpp needs the AOT entries. |

## Sound and music

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| F1 | Sound and music out: the ndsp sink under the runtime's DirectSound emulation, the mixer with its limiter | `src/app/ctr_audio.cpp`, the runtime's DirectSound shims (`src/runtime/`, WinVita's ds_emul) | nothing of the game at all (host audio behind the runtime's shims) | the game's own, through SDL3's audio driver — an SDL sound thread exists in the Azahar runs (docs/redivivus.md's sched_yield fix); whether sound is heard and right is not verified on the branch | small if SDL3's audio suffices; the port's mixer, limiter and diagnostics medium; deps a verification run |
| F2 | A cinematic's soundtrack on its own ndsp channel | `src/app/ctr_audio.cpp`, `src/game/cinematics.cpp` | nothing of the game at all | **attached but not shown** — red_rt.cpp connects the shared ctr_video_audio.cpp sink on ndsp channel 1. The opening run records sound opening only. | small — listen through both logos, check sync and verify silence on skip (E1). |
| F3 | Sound diagnostics: clipping, the mixer's peaks, the `sondiag` lines | `src/app/ctr_audio.cpp`, `src/app/ctr_game.cpp` (the profiler checklist) | nothing of the game at all | nothing | small; deps F1, A6 |

## Saves

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| G1 | Characters in the port's one save folder, shared with the AOT build | `src/runtime/rt_shims_files.cpp` (the save paths mapped), `src/app/ctr_game.cpp` (kSaveDir) | nothing of the game's code (the runtime maps the game's file paths) | **working** — All six load-ctr runs loaded the AOT Paladin in Act 3 with its mercenary and saved on exit through D2_SAVE_DIR (0003). | done |
| G2 | A load that would lose an item refused (the big stash's extra squares) | `src/plugy/stash.cpp`, `src/plugy/extras.cpp` | sites in PlayerSave.cpp and Inventory.cpp | **nothing** — No PlugY load guard is linked. | medium — share the refusal checks with H1 through save and inventory hooks before any release that loads characters with pages. |
| G3 | The game's own settings (registry, `D2.ini`) kept where the port keeps them | `src/runtime/rt_shims_advapi32.cpp`, `src/runtime/rt_shims_files.cpp` | nothing of the game's code | the game's own, but in the red build's own folder (`/3ds/3ds-d2/red`), not shared with the AOT build | small: point the layer's paths at the shared folder, or accept the split — a decision; deps none |

## PlugY

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| H1 | Stash pages and the shared stash, with PlugY's buttons in the stash panel; the `.d2x` and `.sss` files in PlugY's formats | `src/plugy/stash.cpp`, `stash_ui.cpp`, `guest.h` | 46 sites (plugy_stash 40, plugy_stash_ui 6): calls of natives at Game.exe addresses, writes at addresses, calls of game functions by address | nothing | large: way 2 hooks at the named save/load/draw/input functions plus accessors; the file formats carry over; deps the boundary, A2, C1, B1; with G2 before any release with pages |
| H2 | PlugY's panel buttons and the character's extra pages; stat and skill points taken back | `src/plugy/panel_ui.cpp`, `pages.cpp`, `points.cpp` | 10 sites (plugy_panel_ui) plus the points sites | nothing | medium–large; deps H1's boundary work, B1, C1 |
| H3 | PlugY's extras: big stash, points a level, /players, item level, life and mana, a new map, the cow portal, Nihlathak's portal, ladder rune words, full experience, Cain, the Battle.net button off | `src/plugy/extras.cpp`, `points.cpp` | 30 sites (plugy_extras) | nothing | large overall, small–medium each — call shared extras and points logic from table and gameplay hooks (A2, K3). |
| H4 | The World Event and the Uber Quest | `src/plugy/world_event.cpp`, `uber_quest.cpp` | 10 sites (plugy_world_event 4, plugy_uber_quest 6) | nothing | medium each; deps H3's boundary work |
| H5 | Chat commands | `src/plugy/commands.cpp`, `src/game/osk.cpp` | 2 sites (plugy_commands), plus the keyboard | nothing | medium; deps B6, H1 |
| H6 | PlugY in a network game: the host's rows, the `.d2x` with the save, commands in packet 0x3a | `src/plugy/PORTING.md`, `src/plugy/stash.cpp`, `docs/network.md` | sites, plus the runtime's packet handling | nothing | medium; deps I1, H1 |

## Network play

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| I1 | TCP/IP games between consoles over Wi-Fi | `src/runtime/rt_shims_net.cpp` | nothing of the game's code (the runtime serves the game's own Winsock calls) | **not determined** — Patch 0003 adapts socket calls, but no host and join run establishes TCP/IP play. | small initial check — host and join on two consoles. Size any socket changes from that result. |
| I2 | Local wireless with no access point: the stream layer over UDS, the console list on the bottom screen | `src/runtime/rt_net_link.cpp`, `src/app/ctr_uds.cpp` | nothing of the game at all (a host carrier under the socket shims) | nothing | large: the carrier is app-side and reusable, but it sat under runtime shims red does not have; re-express under the layer's sockets; deps I1, B1 |
| I3 | A network game's GAMEPLAY rows and the hello line beside the game's port | `src/runtime/rt_shims_net.cpp`, `src/runtime/rt_net_link.cpp`, `docs/network.md` | nothing of the game at all | nothing | medium; deps I1, H6 |
| I4 | No sleep and no HOME while a socket is live | `src/app/ctr_game.cpp` (net_hold_service) | nothing of the game at all | **not determined** — No port socket hold runs in the service hook. HOME and sleep during a live game are untested. | small — test during and after a connection, then share net_hold_service with a live-socket callback (A7, I1). |

## Autoplay and test hooks

| Row | Feature | Where it lives | Attached today | The red build today | To attach |
| --- | --- | --- | --- | --- | --- |
| J1 | Autoplay scripts, with named bottom-screen targets and state waits | `src/game/autoplay.cpp`, `autoplay.h`, `tests/m4/scripts/`, `src/app/ctr_input.cpp` (apply_pad), `src/app/ctr_game.cpp` (g_autoplay_on) | drives the port's own controls; the state waits read Game.exe addresses (through d2_state.cpp) | **working** — pad-ctr passed seven checks with the shared Autoplay, including named tab targets, bottom waits and UI state checks. | small — revisit the failed Meshif tapunit lookup in red-speed.md against K3. Profile requests still have an empty hook (J3). |
| J2 | The bot port: a controller on the network reads the game's memory and plays (TCP 4777, session only) | `src/game/bot_port.cpp`, `src/app/ctr_game.cpp` (bot_port_follow) | reads and writes of Game.exe addresses through the runtime | nothing | large: in red those addresses do not exist; the controller needs the source's own names through accessors (task 12: this belongs to "the lab plays it"); deps the boundary, I1 |
| J3 | Traces and profiler runs: sprite, file and frame traces, the guest code profile, the SD benchmark, the controls trace, the heartbeat and hitch counters, the stall watcher | `src/game/sprite_trace.cpp`, `draw_census.cpp`, `frame_trace.cpp`, `storm_reads.cpp`, `src/app/ctr_game.cpp` (profiler_switch, profiler_heartbeat, hitch_heartbeat, stall_main) | sites, plus reads at addresses, plus host counters | **working** — The profiled red-speed Azahar run produced function timings (RED_PROF and RED_UNITS in compat.c and ctr-build.sh). INFO logs frame gaps. | medium — share trace collectors, SD benchmark, heartbeat and stall watcher. Wire profiler controls and game hooks (A6, D group). Instrumentation inflates small calls. |
| J4 | Checking the game's code against a reference — the lanes' oracle (Box86 and the image today) | `tests/`, `scripts/docker.sh test aot`, `docs/aot.md` | nothing of the game in the app (host lanes) | **nothing** — No red correctness oracle. The red-speed scripts compare frame rates in Lut Gholein. Both reach 25 fps after removing script rereads. | large — add reference checks and measure uncapped cost, instructions and console behaviour before choosing speed work. |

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
