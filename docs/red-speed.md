# The red build's speed, measured beside the AOT build's (issue #206, task 21)

## Read this first: the 10 frames a second were the test's own doing (2026-12-29)

The figures below were taken with a scripted run, and the script's own machinery was two thirds of the game's thread. Redivivus' layer reads its test script again every 200 ms, so that lines can be appended to it while the game runs; on a 3DS every look at the card is a wait, in Azahar a tenth of a second and more. Timed directly in a normal build (no function instrumentation: four seconds of the main thread, standing in a town):

| Where | Time in 4 s |
|---|---|
| The script's re-read (`RunScript`) | 2,700 ms |
| The world's draw (`ViewDraw2`), 40 to 45 frames | 600 to 750 ms |
| The UI's draw | 65 to 100 ms |
| The frame handed to the port (`EndScene`) | 50 to 150 ms |
| The port's pump (pad, controls, bottom screen) | 85 to 120 ms |
| SDL's events | 30 to 60 ms |
| The client's loop, 58 ticks | 40 ms |
| The server's ticks, 58 | 7 ms |

With the re-read left out on a 3DS (`patches/0003`: a run there is given its whole script before it starts) the same scene draws **25 frames a second, the game's own limit, with the longest gap between frames about 47 ms**: the AOT build's figures. A console with no script on its card never paid this.

Two things in the rest of this document are to be read with that:

- **The comparison (0.42x to 0.48x of the AOT build) is of the red build with the script's cost in it.** Without it the two are level in Azahar, both at the game's limit of 25. Which has more to spare is not measured: at the limit both look the same.
- **The profile's order is not the frame's.** Function instrumentation charges every call of a small function its two hooks, and the DCC decoder is millions of calls of a few small functions: its 55% is mostly the hooks. By the direct timing above the whole world's draw is about 16 ms a frame, and the game's work in all is under a quarter of the thread.

What is still worth having from it: which of the costly functions the AOT build has natives for (the table below), for when a console says the red build needs them.

The red build (the game compiled from Redivivus' source) against the AOT build (the game's code recompiled from Game.exe), in Azahar on the lab's machine, in the same scene with the same input. Where the red build's time goes, function by function, and which of the costly functions the AOT build replaces with a native.

All figures are from Azahar on this machine (ForwardUntoDawn, Apple Silicon). Azahar is slower than the console per guest instruction, so the figures compare the two builds with each other, not with the console.

## The two builds, like for like

**The scene.** The character is Exile, the level 36 Paladin of `dist/save/BeforeCh2End` (Act II finished). The autoplay script (`tests/m4/scripts/red-speed.txt` for the AOT build, `tools/redivivus/scripts/red-speed.autoplay.txt` for the red build — the same input) skips the logo videos, enters single player, loads the character into Lut Gholein (Act 2 town), stands still for 60 s, then walks a square pattern for 60 s. The AOT build is run by `scripts/measure-smoothness.sh --save BeforeCh2End --script tests/m4/scripts/red-speed.txt`; the red build by `tools/redivivus/ctr-run.sh 200 red-speed` (which puts the same autoplay on the card).

**The figures.** Frames a second as each build's own presentation counts them, over the 60 s standing and the 60 s walking after the game is entered. The AOT build's heartbeat lines (`[rt] prof hitch: frames N, ...` every 10 s in game.log); the red build's `red: frames: N a second, ...` lines.

| | AOT build | red build | red / AOT |
|---|---|---|---|
| Menus (before the game is entered) | ~25 fps | ~25 fps (19–27) | ~1.0x |
| In game, standing still (Lut Gholein) | 25 fps (250 frames/10 s), worst gap ~50 ms | 10.5 fps median (9.6–11.8), worst gap ~170 ms | 0.42x |
| In game, walking (Lut Gholein) | 24–25 fps, worst gap ~50–130 ms | 11.8 fps median (10.5–12.7), worst gap ~170 ms | 0.48x |
| Presentation's draw of one frame | ~12 ms | 9.8 ms | 0.82x |

The red build is about **2.2–2.4 times slower** than the AOT build in the game world. The menus are equally fast in both. The presentation's own draw of a frame is *cheaper* in the red build (9.8 ms against 12 ms), so the gap is not in the presentation: it is in the game's own code — the world's drawing, the sprite decoding, the game's logic. At 10.5 fps a frame is 95 ms; the presentation takes 9.8 ms of it; the other ~85 ms is the game's own work.

(The first scene tried was Kurast's docks, reached from Lut Gholein by the ship at Meshif — the scene the chief measured. The AOT build's autoplay script walked there and measured 25 fps standing and walking. The red build's port readers did not find Meshif by `tapunit` (the unit-finding reads through the source's globals are not all in place yet), so the like-for-like scene is Lut Gholein instead: the same character, the same script, the same standing and walking.)

## Where the red build's time goes

There is no sampling profiler for a 3DS program in Azahar. What there is: chosen units compiled with `-finstrument-functions` (`RED_UNITS` and `RED_UNIT_FLAGS` in `tools/redivivus/cc-skip.sh`), and the two hooks (`__cyg_profile_func_enter` and `__cyg_profile_func_exit`) in `tools/redivivus/ctr-compat/compat.c` behind the compile-time switch `RED_PROF` (off in a normal build; `RED_PROF=1` in `scripts/docker.sh redivivus-ctr` turns it on). The hooks keep, per function, calls and time (`svcGetSystemTick`, 268123480 ticks a second), inclusive and exclusive, for the game's main thread alone, and write the fifty costliest to `sdmc:/3ds/3ds-d2/red/prof.txt` when the session closes.

The profiling build instrumented the drawing modules: D2CMP (the sprite cache and the DC6/DCC decoders), D2gfx (the floor and wall drawing), D2Client/Draw (the lights and the floor), D2Client/Engine/Gfx (the unit graphics), D2Client/Game/View (the world's draw). 382 functions were tracked on the main thread over a run of the same scene (Exile in Lut Gholein, standing and walking). The instrumentation costs about 2.5x: the game ran at ~4 fps instead of ~10.5, so the times below are stretched by that factor against the uninstrumented build — the *relative* costs are what matter.

### The fifty costliest functions, by inclusive time

Inclusive time has the calls a function made; exclusive time does not. The run's wall time was about 400 s; the game's own clock ran at about half that under instrumentation.

| Function | Calls | Incl ms | Excl ms | AOT native? |
|---|---|---|---|---|
| D2CMP::SpriteCache::GetOrLoadSprite | 96737 | 52525 | 494 | sites (draw_miss, sprite_trace) |
| D2CMP::SpriteCache::sLoadDCCAndCache | 290 | 48815 | 3 | — |
| D2CMP::SpriteCache::sLoadCelFileAndCache | 290 | 48793 | 2094 | — |
| D2Client::Engine::Gfx::AsyncLoadUnitSprites | 67 | 48195 | 2 | — |
| D2CMP::SpriteCache::DecodeFrameByIndex | 289 | 46699 | 2 | sites (decode_timer, sprite_frames) |
| D2CMP::Codec::DecompressAllFrames | 289 | 46697 | 2922 | sites (dcc, sprite_frames) |
| D2Client::Engine::Gfx::sUpdateNearbyUnitGfx | 97 | 32613 | 10 | — |
| D2Client::Engine::Gfx::UpdateGfxThrottled | 1 | 32553 | 0 | — |
| D2Client::Engine::Gfx::PrecachePlayerModeSprites | 97 | 32525 | 2 | — |
| D2Client::Engine::Gfx::sAsyncLoadPlayerSprites | 776 | 32524 | 4 | — |
| D2CMP::SpriteCache::sLoadSpriteWithConversion | 13687 | 23533 | 98 | — |
| D2Client::GAME::View::ViewDraw2 | 280 | 23473 | 345 | sites (floor_queue) |
| D2CMP::Codec::sDecodeFramePixels | 560923 | 22272 | 12700 | DccDecode (the decoder whole) |
| D2CMP::Codec::DecompressFrameData | 1687 | 17776 | 9794 | DccPixelBuffer |
| D2Client::Engine::Gfx::sPrecacheMonsterModeSprites | 409 | 15695 | 4 | site (monster_pace) |
| D2Client::Engine::Gfx::sAsyncLoadMonsterSprites | 1522 | 15691 | 8 | — |
| D2Client::Engine::Gfx::AnimResetMonsterFrameCache | 8 | 15662 | 0 | — |
| D2Client::GAME::Draw::DrawFloorByViewAndFloor | 280 | 12649 | 382 | floor queue (D2) |
| D2Client::GAME::Draw::DrawFloorTile | 188483 | 12266 | 398 | floor queue (D2) |
| D2CMP::Codec::sReadBits | 6589969 | 10025 | 10025 | DccDecode (the decoder whole) |
| D2gfx::D2GFX::DrawGroundTile | 25197 | 8635 | 135 | FloorTile |
| D2gfx::DrawGroundTile | 25197 | 7895 | 2995 | FloorTile |
| D2gfx::D2GFX::DrawImage | 26522 | 7654 | 342 | — |
| D2CMP::CelCmp::DrawCelFrame | 83613 | 6617 | 309 | Dc6Copy et al. (the blitters) |
| D2CMP::FastCmp::DecompressRLEDispatcher | 84080 | 6362 | 445 | Dc6Copy et al. (the blitters) |
| D2CMP::FastCmp::DecompressRLE | 25534 | 4819 | 4819 | Dc6Copy |
| D2Client::GAME::Draw::sGetIntensityFlagsForTile | 25197 | 4346 | 2383 | LightBlock |
| D2CMP::Codec::CODEC_TestPixelBit | 2551141 | 3756 | 3756 | DccDecode (the decoder whole) |
| D2Client::Draw::LightMap::dLightMapUpdate | 280 | 3482 | 7 | LightGrid (D1) |
| D2Client::Draw::LightMap::sUpdateSingleLight | 2522 | 2969 | 10 | LightStampOccluded (D1) |
| D2gfx::DrawGroundTileDispatch1 | 322380 | 2838 | 1075 | FloorTile (D1) |
| D2CMP::Codec::sAdvanceFrameIterator | 1687830 | 2627 | 2627 | DccDecode (the decoder whole) |
| D2CMP::Codec::CODEC_ReadBitsExpanded | 1613880 | 2456 | 2456 | DccDecode (the decoder whole) |
| D2gfx::D2GFX::DrawShiftedImage | 57138 | 2440 | 739 | — |
| D2Client::Draw::LightMap::sApplyPointLight | 560 | 2298 | 1243 | LightStamp |
| D2Client::GAME::View::DrawCoordIsInCoord | 1302927 | 2068 | 2068 | — |
| D2Client::Engine::Gfx::DrawUnitShadows | 2790 | 1953 | 103 | — |
| D2CMP::Codec::sInitFrameIterator | 1687 | 1934 | 1058 | DccDecode (the decoder whole) |
| D2gfx::D2GFX::DrawWallTile | 10607 | 1838 | 243 | RleFlat |
| D2Client::Engine::Gfx::DrawWorldUnit1 | 2805 | 1774 | 47 | — |
| D2Client::Engine::Gfx::sDrawUnitComponents | 2805 | 1698 | 107 | — |
| D2gfx::D2GFX_AbsLightDelta | 1164888 | 1693 | 1693 | — |
| D2gfx::D2GFX::DrawTileSimple | 304969 | 1688 | 1688 | FloorIsoFlat |
| D2CMP::SpriteCache::sLoadDCC | 20070 | 1687 | 144 | site (sprite_headers) |
| D2gfx::D2GFX::EndScene | 892 | 1500 | 1473 | — |
| D2Client::Engine::Gfx::AddOverlayToUnit | 2 | 1460 | 0 | — |
| D2Client::Engine::GfxUtil::GetOverlayFrameDelay | 2 | 1460 | 0 | — |
| D2CMP::Codec::LoadPaletteFromFile | 166 | 1347 | 1347 | — |
| D2gfx::DrawWallTile | 94104 | 1223 | 317 | RleFlat |
| D2Client::GAME::Draw::DRoofDraw | 280 | 1206 | 64 | — |

### The frame's breakdown

Grouping the fifty by what they do, by exclusive time (the time actually spent in the function, not in its calls):

| What | Excl ms (top functions) | Share of the top 50's excl |
|---|---|---|
| **The DCC decoder** (sDecodeFramePixels, sReadBits, DecompressFrameData, CODEC_TestPixelBit, sAdvanceFrameIterator, CODEC_ReadBitsExpanded, sInitFrameIterator, DecompressAllFrames) | ~38 400 | ~55% |
| **The DC6 blitters** (DecompressRLE, DecompressRLEDispatcher, DrawCelFrame) | ~5 600 | ~8% |
| **The floor and wall drawing** (DrawGroundTile x2, DrawGroundTileDispatch1, DrawTileSimple, DrawWallTile x2, DrawShiftedImage, DrawImage) | ~8 900 | ~13% |
| **The lights** (sGetIntensityFlagsForTile, sApplyPointLight, dLightMapUpdate, sUpdateSingleLight, D2GFX_AbsLightDelta) | ~5 400 | ~8% |
| **The sprite cache's loading** (sLoadCelFileAndCache, sLoadSpriteWithConversion, sLoadDCC, GetOrLoadSprite, LoadPaletteFromFile) | ~2 800 | ~4% |
| **The unit graphics** (DrawUnitShadows, DrawWorldUnit1, sDrawUnitComponents, AsyncLoadUnitSprites, sUpdateNearbyUnitGfx) | ~270 | <1% |
| **The world's draw** (ViewDraw2, DrawFloorByViewAndFloor, DrawFloorTile, DrawCoordIsInCoord, DRoofDraw) | ~2 900 | ~4% |
| **Other** (EndScene, AddOverlayToUnit, GetOverlayFrameDelay) | ~1 500 | ~2% |

The DCC decoder — the bit-level decompression of the sprites' frames — is by far the largest single cost, at about 55% of the exclusive time in the instrumented modules. The DC6 blitters (the other sprite format) are next at 8%. The floor and wall drawing and the lights together are about 21%. The sprite cache's loading (reading the files, converting the formats) is about 4% exclusive but dominates inclusive time because everything waits on it.

### Which of the costly functions the AOT build has a native for

The AOT build replaces 39 functions whole with natives and patches 159 sites (`build/redivivus/bridge.md`, `src/game/native_sites_table.h`). Of the fifty costliest functions in the red build:

**Has a native or site in the AOT build (24 of 50):**
- The DCC decoder whole — `DccDecode` (the native decoder at 0x60c10a replaces the per-direction loop; `DccPixelBuffer` replaces `DecompressFrameData`): sDecodeFramePixels, sReadBits, DecompressFrameData, CODEC_TestPixelBit, sAdvanceFrameIterator, CODEC_ReadBitsExpanded, sInitFrameIterator, DecompressAllFrames
- The DC6 blitters — `Dc6Copy`, `Dc6CopyClipped`, `Dc6Blend`, `Dc6BlendClipped`, `Dc6Remap2`, `Dc6RemapB`, `Dc6Remap`, `Dc6Blend1`, `Dc6Shadow`: DecompressRLE, DecompressRLEDispatcher, DrawCelFrame
- The floor and wall drawing — `FloorIsoFlat` (DrawTileSimple), `RleFlat` (DrawWallTileBasic), `RleFlatClipped` (DrawGroundTileBasic), `WallBlockCopy` (DrawVisTile), `FloorTile` (DrawGroundTile): DrawTileSimple, DrawWallTile, DrawGroundTile, DrawGroundTileDispatch1
- The lights — `LightBlock` (sGetIntensityFlagsForTile), `LightStamp` (sApplyPointLight), `LightStampOccluded` (sApplyLightWithPixelMap), `LightGrid` (BuildCollisionFlags): sGetIntensityFlagsForTile, sApplyPointLight, dLightMapUpdate, sUpdateSingleLight
- The sprite cache — sites at `GetOrLoadSprite` (draw_miss, sprite_trace), `sLoadDCC` (sprite_headers), `DecodeFrameByIndex` (decode_timer, sprite_frames), `DecompressAllFrames` (dcc, sprite_frames): GetOrLoadSprite, sLoadDCC, DecodeFrameByIndex, DecompressAllFrames
- The world's draw — sites at `ViewDraw2` (floor_queue): ViewDraw2
- Monster pacing — site at `sPrecacheMonsterModeSprites` (monster_pace): sPrecacheMonsterModeSprites

**Has no native in the AOT build (26 of 50):** the sprite cache's loading path (`sLoadDCCAndCache`, `sLoadCelFileAndCache`, `sLoadSpriteWithConversion`), the unit graphics loading (`AsyncLoadUnitSprites`, `sUpdateNearbyUnitGfx`, `UpdateGfxThrottled`, `PrecachePlayerModeSprites`, `sAsyncLoadPlayerSprites`, `sAsyncLoadMonsterSprites`, `AnimResetMonsterFrameCache`), the floor drawing's dispatch (`DrawFloorByViewAndFloor`, `DrawFloorTile` — the AOT build's floor queue works around these rather than replacing them), `DrawImage`, `DrawShiftedImage`, `DrawCoordIsInCoord`, `DrawUnitShadows`, `DrawWorldUnit1`, `sDrawUnitComponents`, `D2GFX_AbsLightDelta`, `EndScene`, `AddOverlayToUnit`, `GetOverlayFrameDelay`, `LoadPaletteFromFile`, `DRoofDraw`.

The pattern: the AOT build's natives target the *inner loops* — the bit-level decoder, the pixel blitters, the tile drawers, the light stamps. The red build's cost is concentrated in exactly those inner loops, which is why the AOT build is 2.2x faster. But a significant part of the red build's cost is in the *loading and dispatch* around those inner loops — the sprite cache's file loading, the unit graphics' precaching — where the AOT build has no native either; the AOT build is faster there because its compiled code (CpuAot) runs the same logic faster than the red build's interpreted-by-the-emulator ARMv6, not because a native replaces it.

## The three changes that would gain the most

Measured, not made. Each is judged by the figures above; what each would take is estimated from the code and the bridge.

### 1. Compile the red build with optimisation

**Corrected (task 69): the console build is not compiled at `-O0` — it is `-O2`.** `ctr-build.sh` passes no build type, but devkitPro's toolchain file initializes one: `CMAKE_BUILD_TYPE_INIT` is `Release` (`/opt/devkitpro/cmake/Platform/Generic-dkP.cmake`, included from `3DS.cmake` ← `tools/redivivus/ctr.cmake`), and toolchain files are read at `project()` — Redivivus' `CMakeLists.txt:24` — before the source's own conditional empty-force at `CMakeLists.txt:136` can apply. Release's flags are `-g -O2 -DNDEBUG` (`/opt/devkitpro/cmake/dkp-rule-overrides.cmake`), and 651 of the 661 compile rules in a real build's `build.ninja` carry `-O2` (the chief's count; the toolchain files verified in this machine's pinned image). What defaults to no `-O` is the **arm32 Linux measurement build** (`arm32-linux.cmake`'s empty `D2_OPT`), which is what every qemu figure in this document runs. The estimate below — written when the console build was believed to be `-O0` — is contradicted by round 3's measurement (the last section): at `-O2` the arm32 figures do not move.

**What it would take:** nothing for the console build — it already carries `-O2` (see the correction above). For the arm32 measurement build, `OPT=-O2` (`arm32-build.sh`) — which round 3 ran and measured. **Cost: none remaining for the console; the arm32 A/B is built. Gain: measured in round 3 (the last section) — the arm32 figures do not move at `-O2`, so the earlier "likely the largest single win … typically 2–4x" estimate is withdrawn.** What the per-frame cost actually is, is the question task 69 took up (the section after the last one).

### 2. A native DCC decoder, as the AOT build has

The DCC decoder is 55% of the exclusive time in the instrumented modules. The AOT build replaces it whole with `DccDecode` (`src/game/dcc_native.cpp`), a hand-written ARM decoder. The red build could link the same native beside the game compiled from source, called in place of `DecompressAllFrames`/`sDecodeFramePixels` — way 3 (link-time replacement of a whole function) from the parity list's ways of attaching.

**What it would take:** the native is ARM code in `src/game/dcc_native.cpp`; it would need to be compiled into the red build and hooked at the source's `D2CMP::Codec::DecompressAllFrames` (a small patch adding a hook point, way 2, or a link-time wrap, way 3). The native reads the game's structures by offset; the 32-bit ARM build keeps 1.14d's packed layouts, so the offsets stay valid. **Cost: medium** — the native exists and is proven in the AOT build; the work is the hook and the calling convention. **Gain: large** — removes ~55% of the instrumented exclusive time.

### 3. The floor queue and the light natives

The floor drawing and the lights together are ~21% of the exclusive time. The AOT build has `FloorIsoFlat`, `RleFlat`, `FloorTile`, `LightBlock`, `LightStamp`, `LightStampOccluded`, `LightGrid` — seven natives for exactly these functions — and the floor queue (floor tiles drawn beside the game's thread, `src/game/d2_native.cpp`'s `install_floor_queue`).

**What it would take:** each native is a way-3 replacement (link-time) or way-2 hook at the named source function. The floor queue additionally needs a worker thread beside the game's thread (the AOT build has `floor_main` in `ctr_game.cpp`; the red build's `red_app.cpp` would host it). **Cost: medium–large** — seven natives plus a worker thread; each native is proven in the AOT build but the hooks into the source are new. **Gain: medium** — ~21% of the exclusive time, and the floor queue additionally overlaps the floor's drawing with the rest of the frame.

### What not to do first

The sprite cache's loading path (`sLoadDCCAndCache`, `sLoadCelFileAndCache`, `sLoadSpriteWithConversion` — 48.8s, 48.8s, 23.5s inclusive) looks like the biggest cost by inclusive time, but its exclusive time is small (3ms, 2094ms, 98ms): the time is spent *inside* the decoder and blitters it calls, not in the loading itself. Speeding up the loading without speeding up the decoding would not help. The unit graphics' precaching (`AsyncLoadUnitSprites`, 48.2s inclusive, 2ms exclusive) is the same pattern: it waits on the sprite cache, which waits on the decoder.

## What was run

- **AOT build:** `scripts/measure-smoothness.sh --save BeforeCh2End --script tests/m4/scripts/red-speed.txt --seconds 200` from the main checkout, the CIA `dist/cia/3ds-d2-aot-0.6.0-dev-349e1850408a-aot26e15f.cia`. game.log at `build/smooth/red-speed-aot2/game.log`.
- **Red build (normal):** `tools/redivivus/ctr-run.sh 200 red-speed` with `AZAHAR` and `AZAHAR_SDMC` pointing at the main checkout's Azahar. The ELF from `scripts/docker.sh redivivus-ctr` at commit `991ea35` plus the task's changes (the profiling switch, off). game.log at `build/redivivus/ctr/run/game.log`.
- **Red build (profiled):** the same, with `RED_PROF=1 RED_UNITS='*D2CMP* *D2gfx* *D2Client/Draw* *D2Client/Engine/Gfx* *D2Client/Game/View*' RED_UNIT_FLAGS='-finstrument-functions' scripts/docker.sh redivivus-ctr`, then `tools/redivivus/ctr-run.sh 400 red-speed`. prof.txt at `sdmc:/3ds/3ds-d2/red/prof.txt` (copied to the task's notes).
- **Normal build verification:** `tools/redivivus/ctr-run.sh 220 pad-ctr` — `autoplay: script done: 7 checks, 0 failed: PASS` and `session: closed`.

## What was not checked

- **Kurast's docks in the red build.** The autoplay script's `tapunit 210` (Meshif) found no unit in the red build; the unit-finding reads through the source's globals are not all in place. The like-for-like scene is Lut Gholein instead. The chief's 11 fps figure was in Kurast's docks; the red build's Lut Gholein figure here is 10.5 fps standing — the scenes are comparable but not identical.
- **On a console.** All figures are from Azahar. The console's own figures are the owner's to take.
- **The profiling build's absolute times.** The instrumentation costs ~2.5x; the relative costs (the breakdown's shares) are what the document relies on, not the absolute milliseconds.
- **Sound, file reads, the server's step.** The instrumented modules were the drawing ones; the game's logic (client and server steps, path finding, AI), file reads and sound were not instrumented in this round. A second round with `RED_UNITS='*D2Game* *D2Common* *Storm*'` would complete the picture.

## The red build's frame cost in host CPU under qemu (2026-12-31, task 51)

Azahar cannot say whether the two builds are in the same range of speed — both run at the game's 25 frames a second there. What can be measured without the emulator's speed in the way is the host processor's work per presented frame, with each build run as 32-bit ARM under qemu's user emulation on the lab's machine. This section is the red build's side, measured first; the AOT build's side and the table between them follow in the next section.

**The measure.** Host CPU seconds per presented frame. The red build runs as the whole game compiled from Redivivus' source for 32-bit ARM (ARMv6K, hard float, Linux) under `qemu-arm -cpu cortex-a7` user emulation (the default in `tools/redivivus/arm32-run.sh`; its armhf system libraries are ARMv7's, so the 3DS's ARM11 model cannot be used on this side), with SDL's dummy video and audio and the software renderer. A measurement hook (`tools/redivivus/patches/0011-framelog.patch`, off unless `D2_FRAMELOG` is set in the environment, Linux only) logs from the frame's present (`sSdlPresent` in `Source/D2Uni/Src/sdlCore.cpp`) every 10 s the frames presented so far and the process's own CPU (`times()`: utime + stime — under qemu's user emulation guest and emulator are one process, so this is the host CPU the whole run cost, the translation included), and from the UI's draw (`DrawUI` in `Source/D2Client/UI/ui.cpp`) the level's id and the player's tile, so scenes can be told apart and walks followed in the log. The build is the default one — no `-O` flag, as `tools/redivivus/arm32-build.sh` builds with an empty `D2_OPT` (this is the arm32 Linux measurement build's default, not the console build's: the console build is Release/`-O2`, corrected in the section "Compile the red build with optimisation" above); the AOT side of the comparison is compiled at `-O2`, which the next section's trust notes weigh. (Round 3 repeated this side at `-O2` — the last section — and the figures did not move.)

**The runs.** All from the task clone on MacBookPro, the game directory mounted read-only by `scripts/docker.sh`, a copy of the save (never `dist/save` itself):

```
WHAT=game CC=clang scripts/docker.sh redivivus-arm32                  # the binary, once; default flags, no -O
touch build/redivivus/framelog.on                                     # arm32-run.sh then exports D2_FRAMELOG=1
mkdir -p build/redivivus/save-from && cp -R <BeforeCh1End's Save folder> build/redivivus/save-from/Save
WHAT=game CC=clang SCRIPT=cost-title SECONDS_RUN=130 scripts/docker.sh redivivus-arm32-run /Users/exile/projects/3ds-d2-u2/dist/game
WHAT=game CC=clang SCRIPT=cost-camp  SECONDS_RUN=190 scripts/docker.sh redivivus-arm32-run /Users/exile/projects/3ds-d2-u2/dist/game
WHAT=game CC=clang SCRIPT=cost-moor2 SECONDS_RUN=900 scripts/docker.sh redivivus-arm32-run /Users/exile/projects/3ds-d2-u2/dist/game
```

The scripts are committed: `tools/redivivus/scripts/cost-title.txt` (the opening videos skipped by right clicks, the main menu left standing), `cost-camp.txt` (the BeforeCh1End save's character loaded as `load-ctr.txt` loads it, standing in the Rogue Encampment, then left by the menu's Save and exit — the rewritten save file is the evidence the game was entered) and `cost-moor2.txt` (the same load, then walked by holds appended to the run's script copy while its level/x/y lines are watched — Win32Posix re-reads the script every 200 ms, and the quit is appended last because steps dispatch in read order). The per-window figures come from `build/cost/report.py` in the task clone (one-use, not committed): `python3 build/cost/report.py red build/cost/red-moor5.run.txt`. Each run's whole-processor cross-check is `arm32-run.sh`'s own getrusage line ("processor time, seconds").

**The figures** (host CPU per presented frame, per 10 s window; on this side the guest clock is the host's wall clock — `SDL_GetTicks` passes through under qemu's user emulation — so the fps is wall fps):

| Scene | ms CPU/frame | presented fps | Evidence |
|---|---|---|---|
| Main menu | 43.1–43.6 | 24.3–24.5 | Seven steady windows of the title run; the camp run's pre-load windows agree (43.3–43.5) |
| Rogue Encampment, standing still | 42.6–44.4 | exactly 25.0 | The driven run's quiet windows (t=121–361 s and t=692–852 s), the position line constant |
| Walking, inside the camp (see below) | 43.1–48.4 | 21.9–25.0 | The five windows where the position lines advanced |
| Entering the game (loading) | ~126–134 | 7.8–8.2 | One window per run |

- The whole-run cross-checks agree: the title run's getrusage total is 86.7 s of CPU over the 1916 frames presented by t=80 s (45 ms/frame including startup and the video-skip clicks); the camp run's is 154.3 s over its frames.
- **The Blood Moor was not reached.** All of the walking above is inside the Rogue Encampment: every level line says level=1, and the position advanced only 4863,5653 → 4848,5648 → 4839,5658 → 4824,5654 → 4816,5657 over the whole 900 s run. The blind holds of the first attempt (`cost-moor.txt`, not committed) wedged among the camp's centre buildings; the driven run moved him a few subtiles per burst but never found the exit over the bridge. The AOT lane's matching run stayed in level no. 1 at every checkpoint too, so any walking comparison between the builds is camp walking on both sides.
- Holds that wedged (input active, no movement) cost 46–73 ms/frame at 16–24 fps: pushing against the camp's buildings is dearer per frame than standing.
- The figures drift by a few ms/frame with the machine's load — the other lab agent builds on this machine at times. The quiet windows sit at 42.6–44.4 standing; busy stretches run several ms higher. Within a quiet stretch the windows are steady to ±0.5 ms.

**What the number leaves out.** It is the whole process's host CPU — the game's code, Redivivus' layer, SDL and qemu's translation together — per frame presented to a dummy video driver: no real screen, no sound (dummy audio), no SD card (the MPQs come from the machine's disk through the read-only mount), and the game paces itself to the host's wall clock here, not to a console's hardware. It says what a frame costs in work on this host under this emulation. What it costs on the console's ARM11, running native, is a different measurement — the AOT lane emulates that exact CPU model; this side cannot.

## The two builds side by side in host CPU under qemu (2026-12-31, task 51)

**The AOT side's measure.** The m4 host lane (`scripts/docker.sh test m4`) runs the AOT build — the game's code recompiled ahead of time plus the port's runtime — as a static armv6k binary under `qemu-arm -cpu arm11mpcore` user emulation (the 3DS's own CPU model), with the ctr memory layout and a virtual clock (`M4_LAYOUT=ctr M4_VIRTUAL_CLOCK=1 WX86_FAKETSC=1`). The lane's heartbeat (`[rt] t=N s ... frames=M`, every 10 s of guest time) counts every presented frame. The virtual clock makes guest time frames/25, so frames are presented back-to-back as fast as the host can: the lane's ms/frame is a pure throughput measure, and its "25.0 fps" is by construction, not a wall rate — the two sides' fps figures are not compared, only their CPU per frame. Host CPU comes from the container's cgroup, read host-side through the Docker stats API (about 2 s cadence; the value corresponds to the call's end time, measured with a 1-core burner) with a fast watcher timestamping the heartbeat lines. No process runs inside the container, so the sampling costs it nothing — an earlier sampler's `docker exec` cost ~65 ms of CPU per call inside the cgroup it measured (measured on this machine) and inflated its figures by ~12%; those runs are not quoted here. Figures below are aggregates over guest-time ranges, accurate to ~2%; the per-run logs, samples and the one-use machinery (runner, sampler, report, the player-position triangulator) are in the task clone's `build/cost/`.

**The runs.** From the task clone on MacBookPro, the game directory mounted read-only, a copy of the BeforeCh1End save (`build/cost/save-aot`, never `dist/save` itself), the compiled code reused (`D2_AOT_BUILD=keep`, the binary in `build/m4-cost-bin`):

```
# wrapped by build/cost/run-aot.sh <scene> <script> <guest-ms> [save] keep, which adds the sampler;
# the direct form:
D2_AOT_BUILD=keep D2_AOT_SET=whole AOT_CPU=aot AOT_VARIANTS=d \
  M4_LAYOUT=ctr M4_VIRTUAL_CLOCK=1 WX86_FAKETSC=1 M4_BIN_OUT=build/m4-cost-bin \
  M4_SAVE=build/cost/save-aot M4_SCRIPT="$(cat tests/m4/scripts/cost-camp.txt)" \
  M4_OUT=build/m4-cost-camp \
  scripts/docker.sh test m4 /Users/exile/projects/3ds-d2-u2/dist/game 180000
```

The scene scripts are committed: `tests/m4/scripts/cost-title.txt` (the menu, 200 s guest — the virtual clock runs it several times faster than wall), `cost-camp.txt` (standing: the pad centered at once after entering, the pattern `red-speed.txt` uses for its standing phase; checkpoints every 20 s), `cost-moor.txt` (walking by mouse holds — `hover` + `press A`/`release A` at the same screen spots the red side's `down`/`up` holds use). Scene evidence: the level (no. 1) and unit counts from the checkpoints, and the player's position triangulated from the preset lines' distances (`build/cost/playerpos.py`) — in the standing runs he is still at the spawn tile (4863.5, 5653.4), the red side's exact spawn tile, at every checkpoint (he stands from entry with or without the centered pad; the units list shows only other units, so an early reading of it as the player wandering was wrong); in the walking run he moves 60-130 subtiles per hold and stops when the button is released.

**The figures.** Host CPU per presented frame. Three build columns, each headed by its compiler and optimisation (the full flag lines are listed under the table); the ratio is red/AOT from the `-O2` column, the optimisation-matched pair. The machine is shared — the other lab agent's builds and a long-running Azahar move either figure by up to ±40% — so each figure carries the load it was taken at, and the ratios are bounds, not pins. **What each column measures (corrected in task 69, see the last section):** the AOT column runs on a virtual clock (`M4_VIRTUAL_CLOCK=1`: guest time is frames/25 by construction, frames presented back-to-back as fast as the host can), so its ms/frame is pure throughput — **work per frame, waiting costs nothing**. The red columns run on the wall clock (`SDL_GetTicks` passes through under qemu's user emulation) with the game pacing itself, so their ms/frame is **CPU per presented frame at wall pacing — work plus whatever wait binds**. Task 69 measured how much wait binds: at every load this machine could produce, little or none (the per-frame work meets or exceeds the 40 ms gate period, so the gates bind little or nothing and the frame rate is work-limited) — the red figures are therefore close to work figures at these loads, and the ratios stand approximately as work ratios, with the caveat that the two sides' emulation differs (cortex-a7 vs arm11mpcore) and their present paths differ.

| Scene | AOT ms/frame (gcc `-O2 -g`) | red ms/frame, no `-O` (clang) | red ms/frame `-O2` (clang) | red `-O2` / AOT | How far to trust |
|---|---|---|---|---|---|
| Main menu | 4.6–5.2 (two runs; the camp runs' own menu windows 5.4–5.7) | 43.1–43.6 | 43.0–43.3 quiet (43.0–44.8 at load 6–9; gcc `-O2` 44.5–45.1 at load 12.7) | ~8–9x | All three red builds agree within ~5% across loads 3.5–12.7 — the menu figure is insensitive to both optimisation and load, so the gap is an artefact of neither. Whether the AOT lane's menu presents redraw the whole frame was not verified — if its present path skips unchanged pixels, this row overstates the gap. |
| Standing in the Rogue Encampment (spawn tile 4863,5653, 13 units near, player verified still) | 37.5–38.7 at moderate load (53 under heavy load) | 42.6–44.4 quiet (up to ~48 busy) | 42.7–43.3 @ exactly 25.00 fps standing 15 subtiles from spawn; 44.4–50.5 at the spawn centre (agg 47.1), quiet batch at load ~3.4; 51.4–60.4 at load 6.2 | ~1.1–1.3x | The best-matched row: same save, same spawn tile on both sides, player verified still. Scene-dependent on the red side (the spawn centre is dearer than 15 subtiles away) and load moves either figure by ±40% — measured directly this round: same build, same scene, 51–60 at load 6.2 against 44–50 at load 3.4 — so treat the ratio as "the same range", not a pin. |
| Walking in the camp (mouse holds at the same screen spots) | 23.1 moving (a pad-steering variant measures ~20) | 43.1–48.4 in the windows where its position lines advanced | 43.3–45.2 in the quiet batch's moving windows (43.2–50.4 at load ~9) | ~1.9–2.0x | The least-matched row: the red holds moved him ~15 subtiles once and then wedged (round 1's driven holds: 5–15 subtiles per burst); the AOT holds moved him 60–130 per hold. A wedged hold is pathological on both sides — AOT 154 ms/frame (a pathfinding storm), red 46–73 in round 1 — so wedged windows are excluded from both walking figures. |
| Entering the game (loading) | ~22–30 | ~126–134 | 114–117 (one window per run, at load 6–9) | ~4–5x | One window per run on the red side; loading presents faster than 25 fps on the AOT side (489 frames per 10 s guest), so its windows are not paced like the others. Low trust. |

The columns' builds, in full:

- **AOT** (round 2's lane, unchanged): the m4 host lane's static binary — the port's runtime and glue `arm-linux-gnueabi-g++ -std=gnu++17 -O2 -g -marm -march=armv6k -mtune=mpcore -mfpu=vfp -mfloat-abi=softfp`, the generated AOT C `arm-linux-gnueabi-gcc -std=gnu17 -O2 -g` (`AOT_OPT`'s default in `tests/m4/Makefile`) with the same arch flags, variant `d` — under `qemu-arm -cpu arm11mpcore` (the 3DS's CPU model). The float ABI differs from the red side's: softfp here, hard float there.
- **red, no `-O`** (round 1): `clang` (target `arm-linux-gnueabihf`), no `-O`, `-march=armv6k -mtune=mpcore -mfpu=vfp -mfloat-abi=hard -marm -D_FILE_OFFSET_BITS=64 -fmax-type-align=1`, under `qemu-arm -cpu cortex-a7`.
- **red `-O2`** (round 3, the last section): the same clang flags plus `-O2 -ffunction-sections -fdata-sections`, link `-Wl,--gc-sections`, under `qemu-arm -cpu cortex-a7`. gcc at `-O2` (the same arch flags with `-fkeep-inline-functions`, no `-fmax-type-align=1`) builds clean but faults with SIGBUS on entering a game, so it has no in-game column.

**What the comparison cannot tell.**

- **The emulation differs between the sides.** The AOT lane emulates the console's exact CPU model (arm11mpcore) with the port's own static armv6k runtime; the red side must emulate a cortex-a7 because its armhf system libraries are ARMv7's, and runs glibc + SDL3 + Win32Posix under them. qemu's translation cost is not identical across the two models and layers, so part of every ratio is emulation, not game code.
- **The optimisation is matched in the `-O2` column, and it changed nothing measurable.** Round 3 (the last section) rebuilt the red side at `-O2` and re-ran the three scenes: every figure sits inside round 1's no-`-O` ranges within the load noise, so the ratios are not an artefact of round 2's mismatch. Which comparison is like-for-like depends on what is matched. Matching optimisation level: the red `-O2` column against the AOT column — the same table within noise. Matching the console build's actual configuration: **corrected (task 69) — the console build is gcc at `-O2` (Release from devkitPro's toolchain file; see the correction in "Compile the red build with optimisation"), not gcc with no `-O`.** `ctr-build.sh` passes no build type, but devkitPro's `Platform/Generic-dkP.cmake` sets `CMAKE_BUILD_TYPE_INIT` to `Release`, read at `project()` before Redivivus' `CMakeLists.txt:136` conditional empty-force, and Release's flags are `-g -O2 -DNDEBUG` (`dkp-rule-overrides.cmake`); 651 of 661 compile rules carry `-O2` in a real build's `build.ninja` (the chief's count). The gcc fault on entering a game is the **Linux arm32 build's under qemu** (round 3 below) — the 3DS build is GCC and plays — so no column of this table measures the console build's configuration; the no-`-O` clang column is the arm32 default and the `-O2` clang column is the optimisation-matched pair. Both give the same table.
- **The machine is shared.** Run-to-run variance at the same load is ~20%, and load itself moves figures by ±40% (standing measured 37.5, 38.7 and 53.1 in three runs at loads ~4.5, ~4.9 and ~8.6). Every figure above carries its load; the ratios are bounds.
- **Both sides leave out** the real screen (the AOT lane presents to memory; the red side uses SDL's dummy video), sound (dummy audio on the red side; the lane's own sound path), the SD card (MPQs from the machine's disk through read-only mounts), the second core's worth of console-specific work, and the console's hardware entirely. These are host CPU costs under qemu: they rank the work per frame and say whether the builds are in the same range — they are not console milliseconds.
- **The Blood Moor was not reached on either side** (blind and driven holds wedged in the camp on the red side; the lane's scripted routes stayed in level no. 1), so the walking row is camp walking. The menu row's size (~9x) against the in-game rows (~1–2x) was read (round 2) as the red menu loop being far dearer per frame; **task 69 (the last section) re-reads it**: the red columns are wall-paced work+wait while the AOT column is virtual-clock work, and task 69's gate experiments found the wait binding little at every load measured — so the menu gap is a work difference (the two sides' draw and present paths under their different emulations), not a waiting artefact, and the in-game rows are the like-for-like work comparison.

## The red build at -O2: gcc faults on entering a game, clang measures the same (2026-12-31, task 51, round 3)

Round 2's table compared the red build compiled with no `-O` flag against the AOT lane's `-O2` and said so in its trust notes. This round rebuilds the red side at `-O2` (`OPT=-O2` in `scripts/docker.sh redivivus-arm32`, a folder of its own per `tools/redivivus/arm32-build.sh` and `arm32-linux.cmake`) and re-runs the same three scenes with the same instruments, to say whether the mismatch moved any figure.

**The builds.** Two compilers, both clean (every unit compiles; the link and the gc-sections relink succeed):

- **gcc** (the default, `arm-linux-gnueabihf-gcc`): `-march=armv6k -mtune=mpcore -mfpu=vfp -mfloat-abi=hard -marm -O2 -fkeep-inline-functions -ffunction-sections -fdata-sections`, link `-Wl,--gc-sections`; 538 units, text 6,007,333 bytes.
- **clang** (`CC=clang`): the same arch flags plus `-D_FILE_OFFSET_BITS=64 -fmax-type-align=1 -O2 -ffunction-sections -fdata-sections`; 540 units, text 6,966,364 bytes — the issue's "7.0 MB of code at `-O2`". (Verified in `build.ninja`: `-O2` and `-fmax-type-align=1` are on the units' compile lines.)

**gcc cannot be measured in game on the arm32 Linux side.** Its menu runs (44.5–45.1 ms/frame at 24.5–24.6 fps, load ~12.7), but entering a game kills the process with `[CRASH] signal 7` — SIGBUS, the unaligned-access signal, faulting address 0xb1135f, not 4-byte aligned — immediately after the character-screen click, the game's crash report written. This is the blocker `docs/redivivus.md` records ("The GCC build stops there, in the sound's positions, on entering a game … GCC has no such switch"), confirmed first-hand at `-O2` **in the Linux arm32 build under qemu — it is not the console build's configuration: the console (3DS) build is GCC at Release/`-O2` and plays** (corrected in task 69; see the correction in "Compile the red build with optimisation"). The optimised red build that plays on this host, and can be measured, is clang's.

**The runs** (clang `-O2`; the same scripts and framelog instrument as round 1, a copy of the save — never `dist/save` itself):

```
WHAT=game CC=clang OPT=-O2 scripts/docker.sh redivivus-arm32                   # the binary, once
touch build/redivivus/framelog.on                                              # arm32-run.sh exports D2_FRAMELOG=1
mkdir -p build/redivivus/save-from && cp -R "<dist/save/BeforeCh1End/save/Diablo II/Save>" build/redivivus/save-from/Save
WHAT=game CC=clang OPT=-O2 SCRIPT=cost-title SECONDS_RUN=130 scripts/docker.sh redivivus-arm32-run /Users/exile/projects/3ds-d2-u2/dist/game
WHAT=game CC=clang OPT=-O2 SCRIPT=cost-camp  SECONDS_RUN=190 scripts/docker.sh redivivus-arm32-run /Users/exile/projects/3ds-d2-u2/dist/game
WHAT=game CC=clang OPT=-O2 SCRIPT=cost-walk  SECONDS_RUN=220 scripts/docker.sh redivivus-arm32-run /Users/exile/projects/3ds-d2-u2/dist/game
```

Two notes on the setup. The save copy is the innermost `Save` folder: Win32Posix sets the module's path from `D2_INSTALL_DIR` (`KernelProcess.cpp`), `FOG_GetSavePath` appends `Save\` (`Fog/Source/SFile.cpp`), and the game globs `*.d2s` directly in that folder (`CharSel.cpp`) — the arm32 run's home needs `Save/Exile.d2s`, unlike the AOT lane's save root, which is the outer folder with `registry.txt` at its root. An earlier run this round copied the outer folder, found an empty character list and never entered the game; the copy above is the corrected one. And `cost-walk.txt` is new this round: the left button held at the same eight screen spots in turn as the AOT side's `tests/m4/scripts/cost-moor.txt` — a fixed script where round 1's `cost-moor2.txt` was driven live, so the walking scene is reproducible.

Two batches were run, the machine's load recorded before each (the other lab agent builds on this machine at times): batch 1 at loads 6.5 (title), 6.2 (camp), 9.1 (walk); batch 2 at loads 3.5, 3.4, 3.4. Per-window figures from the framelog lines with a one-use script (`build/r3/report.py` in the task clone, not committed).

**The figures** (host CPU per presented frame, clang `-O2`; round 1's no-`-O` column repeated for comparison):

| Scene | batch 1 (load 6–9) | batch 2 (load ~3.4) | round 1, no `-O` |
|---|---|---|---|
| Main menu | 43.0–44.8 @ 24.3–24.6 fps | 43.0–43.3 @ 24.3 | 43.1–43.6 @ 24.3–24.5 |
| Standing in the camp | 51.4–60.4 @ 18.9–22.2 at spawn; 42.6–43.2 @ 25.00 late in the walk run as the load eased | 44.4–50.5 @ 21.3–24.1 at spawn (agg 47.1 @ 22.8); 42.7–43.3 @ 25.00 standing at (4848,5648) in the walk run | 42.6–44.4 @ exactly 25.0 (quiet windows); the cost-camp run aggregated ~50 |
| Walking in the camp | 43.2–50.4 in the windows where the position advanced | 43.3 and 45.2 in the two moving windows | 43.1–48.4 @ 21.9–25.0 |
| Entering the game (loading) | 114.3 and 117.2 @ 9.2–9.4 fps (one window per run) | smeared across a mixed window (this run entered at the 31 s click) | ~126–134 @ 7.8–8.2 |

All walking is inside the Rogue Encampment (every level line says level=1; the Blood Moor was not reached on either side in any round). The fixed ring moved the character ~15 subtiles on its first hold, left him wedged through the middle holds, and moved him again on the last; the moving windows are the walking figures above, and the wedged ones read the same as standing this time.

**What this says.** Matching the optimisation changes none of the red-side figures measurably under qemu's user emulation. The menu is the same across three builds (no-`-O` clang, gcc `-O2`, clang `-O2`) and across loads 3.5–12.7 — 43.0–45.1 ms/frame — insensitive to both, unlike the in-game scenes, which this round measured moving ~15% between load 6.2 and load 3.4 on the same build and scene, and within one run as the load eased. Standing and walking sit inside round 1's no-`-O` ranges within that noise; loading is modestly cheaper (114–117 against 126–134 ms/frame, one window per run, low trust). A small in-game gain (under ~10%) cannot be excluded across rounds, because round 1's loads are not matched to this round's; a matched-load A/B (rebuild the no-`-O` binary and run both at one load) would settle it. What can be said plainly: **the optimisation mismatch did not inflate round 2's ratios** — the like-for-like table (both builds at `-O2`) is the same table within noise, and the no-`-O` column is the arm32 Linux build's default optimisation level (the console build is Release/`-O2`; see the corrections above). Why `-O2` does not show under qemu is not measured here; the hypothesis to test is that the per-frame cost is dominated by qemu's translation and execution of the renderer's memory traffic, which `-O2` does not reduce. This contradicts, on this measure, the estimate in the section "Compile the red build with optimisation" above ("likely the largest single win … typically 2–4x"); the console's native measure, without qemu, is untested and may differ.

## The red build's frame cost: work, not waiting (2026-12-31, task 69)

The question round 2 left open: the red build's 43–45 ms of host CPU per presented frame does not move with the scene or with `-O2` — is that the game's work, or a loop that waits for the next frame by spinning? Task 69 measured it three ways on the arm32 Linux build under qemu (clang, the default no-`-O` flags — the console build's `-O2` correction is above): per-thread CPU from `/proc/<pid>/task/*` inside the container (a `procmon.on` marker in `tools/redivivus/arm32-run.sh`, sampling each thread's utime+stime, current syscall and wchan), runtime peeks and pokes of named globals through qemu's gdbstub (the new `tools/redivivus/qemu-gdbstub.py`, breaking on `Win32Posix::Mouse` so stops fall only at script steps — a `move` step in the script is the poke trigger), and gate experiments that remove or double the frame pacers at runtime. All runs on MacBookPro with the game directory mounted read-only and a copy of the save; the machine was shared throughout (the other lab agent's builds and emulators held the load at 10–70), and every figure carries that caveat.

**Per thread (method 1).** In the menu (clean run, ~24 fps): the main thread burns 8.2–10.4 s CPU per ~11.6 s wall window — ~89% of a core, continuously — the SDL audio playback thread ~1.0–1.4 s per window, every other thread near zero; the process total is ~44–53 ms CPU per presented frame. Standing in the Rogue Encampment: the main thread 189 s CPU over 215 s wall (88%), the audio thread 35 s, one futex-waiting worker 17 s, the rest minor. The main thread's syscall samples read `running` (executing guest code) in 164 of 193 samples in game and 70 of 77 in the menu — it is busy nearly all the time in both scenes, and the process CPU per **wall second** stays ~1.17 cores while the frame rate swings 8–26 fps with the machine's load.

**The waits exist, with file and line.** (a) The out-of-game menu pump, `MessagePump` in `Source/D2Win/Src/D2WinMain.cpp` (~1306–1366): frames are paced on a 40 ms budget (`nBudgetAccum += 0x28`), then `if (gbWindowIsActive) dwSleepMs = 0; Sleep(dwSleepMs)` — and `gbWindowIsActive` starts at 1 (`D2WinMain.cpp:75`) and is only cleared by a window-activate message (`D2WinMain.cpp:935`), which SDL's dummy video never sends, so the pump waits by `Sleep(0)`, which Win32Posix answers with `sched_yield()` (`Source/StormMac/Win32Posix/KernelThreads.cpp:207-210`): a yield loop between menu frames. (b) The in-game loop, `MessageGameLoop` in `Source/D2Client/Message.cpp` (87–135): it takes its `Sleep(10)` only `if (!gnLastMouseButtonEventType …)` (`Message.cpp:132`), and `gnLastMouseButtonEventType` starts at 1 (`Source/globals/D2Client.cpp:551`) and read 1 at **every** peek during standing — the sleep is never taken, so the loop calls `GameLoopFrame` back-to-back. (c) The frame pacers themselves: the server's 40 ms wall gate `Frames_TimeBetweenFrames` in `SrvProcessAllGames` (`Source/D2Game/Game/Server.cpp:2857`, gate at :2874) and the client's `uGlobalTickCountB = 0x28` static in `GameLoopFrame` (`Source/D2Client/Game/Game.cpp:2533`), both read 0x28 at runtime (peeked).

**The gate experiments (methods 2–3) say the waits bind little or nothing at the loads measured.** Poking both pacers to 1 ms at runtime (peeks confirm the writes) did **not** raise the frame rate: at those loads the per-frame work (110–140 ms CPU) already far exceeds the 40 ms gate, so the gates never bound and the frame rate is work-limited. Doubling the server gate to 80 ms left the main thread at ~0.95 cores per wall second (it does not sleep between frames — the flag above — so any wait shows up as busy-spinning, and CPU per wall second cannot separate work from spin; what separates them is that removing the gates changed nothing). The menu's yield loop rarely executes at all: the main thread's syscall samples read `running` in 70 of 77 menu samples with **no** `sched_yield` samples, because the draw and present work itself fills the 40 ms budget period — the pump gets one or two iterations between frames, not hundreds. And the menu costs the same per frame (~45 ms) as the full game-world draw, which only a fixed per-frame cost common to both scenes explains; the window-size A/B meant to test the present's pixel share directly was void (`OnSdlResized` early-returns — "the client keeps its size and is scaled", `Source/StormMac/Win32Posix/UserWindow.cpp:303-307` — so the backbuffer never shrank).

**What this says.** The 43–45 ms per presented frame is predominantly **work** — the emulated draw, present and loop of a full 640×480 frame — not a spin. The wait machinery is real and located above, and on an idle machine it would bind (the menu's `sched_yield` returns immediately and busy-spins; the in-game loop busy-waits on its gates), but this machine was never idle, and at every load measured the per-frame work meets or exceeds the 40 ms gate period, so the gates bind little or nothing and the frame rate is work-limited. That the cost is scene-independent (menu ≈ game world) and `-O2`-independent points at a fixed per-frame cost — the full-frame present and the emulated memory traffic — rather than at the game's draw code; the present's share is inferred, not measured (the size A/B was void, above). The uncapped rate the question asked for could not be reached cleanly: uncapping changed nothing at the loads available, which is itself the finding — there was no binding gate to remove. What this means for the table above is stated at the table: the AOT column is virtual-clock work per frame, the red columns are wall-paced CPU per presented frame, and at the loads measured the red figures are close to work figures.

**What was run.** All from the task clone on MacBookPro, `WHAT=game CC=clang scripts/docker.sh redivivus-arm32` (540 units, 0 failures) then `redivivus-arm32-run /Users/exile/projects/3ds-d2-u2/dist/game` with the marker files in `build/redivivus/`: a clean menu run (`cost-title`, 100 s), the menu A/B (`cost69-menu`, `gbWindowIsActive` poked to 0 at the 40 s move — the poke took effect, peeks confirm, but CPU per frame did not drop clearly under the load noise), the camp observe run (`cost69-camp`, 240 s, peeks of `gnLastMouseButtonEventType`/`geGameType`/`Frames_TimeBetweenFrames` at every script step), the uncapped run (both pacers poked to 1 from the 100 s move), the gate-doubled run (`Frames_TimeBetweenFrames=80` from the 100 s move), and the window-size run (`cost69-menu-size`, `size 320 240` at 20 s — void, above). Per-window figures from `build/cost69/analyze.py` (one-use, not committed) over the runs' `procmon.txt`/`run.txt`, preserved under `build/cost69/`.

**What was not checked.** The idle-machine regime: with the machine never below load ~10, the menu's `sched_yield` never spun busy and the gates never had to bind against sub-gate work, so the wait's share on an idle console-like host is inferred, not measured. The present's share of the work is inferred (scene-independence, `-O2`-independence, menu ≈ game), not measured. The AOT side was not re-measured. PC samples of the main thread between frames were not obtained (qemu-user ignores the async interrupt while the guest runs, so stops come only from breakpoints, which anchor the sampled thread at the breakpoint); the non-main threads sampled at stops were all parked in one libc wait.

## The in-game loop's sleep gate is the app-active flag; the never-sleep is the original's own (2026-12-31, task 70)

Task 69 found `gnLastMouseButtonEventType` stuck at 1, so `MessageGameLoop`'s `Sleep(10)` (`Source/D2Client/Message.cpp:132`) is never taken in game. Task 70 traced every write to the flag and verified the mechanism on the arm32 build. **The flag is the application-active state, written only by WM_ACTIVATEAPP (0x1C) handlers; no mouse message was ever meant to clear it, and the in-game loop not sleeping while the app is active is the original game's own behaviour. Nothing was changed.**

**Every write, and what the original on Windows would have seen.** Two handlers write the flag, both registered for message 0x1C = WM_ACTIVATEAPP: `OnActivate` (`Source/D2Client/Message.cpp:53`, registered at `:29`) sets it to `(wParam != 0)`, and `HandleMouseButtonEvent` (`Source/D2Client/Game/Game.cpp:673`, registered at `:2771`, `:2793`, `:2840`) sets it to `wParam`; the initial value is 1 (`Source/globals/D2Client.cpp:551`), and the only reader is the sleep gate. On Windows, WM_ACTIVATEAPP arrives only when the application's active status changes — wParam TRUE (1) on activation, FALSE (0) on deactivation; a button down (wParam = MK_LBUTTON), a button up (wParam = 0 with nothing held) and a mouse move with no button held (wParam = 0) never produce it. The original Mac binary's own shell — the binary these tables were decompiled from — posts 0x1C exclusively for app activate (wParam=1) and deactivate (wParam=0) (`Source/MacSpecific/Source/MacShell/unknown_input.cpp:428`, `:414`) and posts mouse events as 0x200/0x201/0x202/… with the MK_* mask built after the event (`:195-246`): the table and the shell of the same shipping binary agree, so the decompilation is faithful here. D2Win has the same design on the menu side: `HandleActivation`, also registered on 0x1C (`Source/D2Win/Src/D2WinMain.cpp:220`), sets `gbWindowIsActive = (wParam != 0)` (`:936`), and the menu pump sleeps its budget only when the window is INACTIVE, `Sleep(0)` when active (`:1363-1365`). So on the original Windows game: focused → flag 1 → the in-game `Sleep(10)` is never taken and the loop calls `GameLoopFrame` back-to-back between its own 40 ms gates (the well-known pegged core; the community's "CPU sleep fix" NOPs the very jump that skips this `Sleep(10)`); alt-tabbed → flag 0 → `Sleep(10)` per iteration, except for host games.

**The layer and the port's input are not at fault.** Win32Posix posts `kWmActivateApp` only on SDL focus gained/lost (`Source/StormMac/Win32Posix/UserMessages.cpp:166`, `:195`) and posts mouse messages with the MK_* wParam read after the event (`UserMouse.cpp:83`, `:134`; `MouseKeyFlags()` at `UserKeys.cpp:289`) — Windows-correct. The port's `tools/redivivus/ctr-compat/red_input.cpp` feeds the same `TranslateSdlEvent` path the layer's own script runner uses, and `src/red/red_rt.cpp`'s `input_button` posts only transitions. Under SDL's dummy video no focus event ever occurs, so no 0x1C is ever posted and the flag keeps its initial 1 — exactly what task 69 peeked. Proposal 112's hypothesis that a button-up should clear the flag is disproven in the source and at runtime.

**Verified on the arm32 build** (clang, the default no-O flags; qemu-arm cortex-a7; the game directory mounted read-only; a copy of the BeforeCh1End save; machine load 5–14, shared with the other lab agent — figures carry that):

- *Walk run* (`cost-walk.txt`, 220 s, gdbstub break on `Win32Posix::Mouse` peeking the flag at every script step): 50/50 peeks read 1 — through menu clicks (each a move+down+up), in-game moves, button downs and button ups; `geGameType` = 0 = GAMETYPE_SINGLEPLAYER (`Source/D2Headers/d2_enums.h:3034`), so the sleep's host exclusion did not apply. The character walked on held buttons (level 1, position 4863,5653 → 4848,5648 → 4829,5644 across the holds). No mouse message ever cleared the flag, and play is unchanged — nothing was changed.
- *Camp poke runs* (`cost69-camp.txt`, 240 s, procmon 2 s + framelog, the flag poked to 0 from the 100 s move; twice, at load 11–14 and at load 5–6): peeks confirm the flag read 0 from the next stop on and the game never wrote it back (no WM_ACTIVATEAPP under dummy video, as the source says). The main thread's nap samples (wchan `hrtimer_nanosleep` / syscall `clock_nanosleep`): none in-game before the poke (0 of 19 and 0 of 38 samples), 8 of 57 and 7 of 57 after — **the `Sleep(10)` is taken when the flag is 0**. Main thread share of a core standing: 0.75–0.87 before → 0.59–0.77 after (load 11–14) and 0.85–0.87 → 0.67–0.76 (load 5–6); process CPU per framelog window ~1.11–1.14 → ~0.87–1.0 cores and 1.04–1.05 → 0.84–0.90 cores. Fps: unchanged within noise at load 11–14, and 16.5–19.5 → 11.8–14.9 at load 5–6 — at every load measured under qemu the per-frame work meets or exceeds the 40 ms gate (work-limited, task 69's regime), so the poked sleep adds ~10 ms wall per loop iteration and costs frame rate while saving ~0.2 cores; in an idle regime (frame work under the gate, not reachable under qemu on this machine) the sleep would fit inside the gate and cost no frame rate. The load fell during the first run, so part of its CPU drop is load; the second run's load was steadier, and the nap samples are the unconfounded evidence in both.

**What this means on the console.** The port's input path there is the same `red_input.cpp` into the same layer, and a 3DS has no window focus, so nothing ever posts WM_ACTIVATEAPP(FALSE): the flag keeps its initial 1 and the in-game loop never sleeps on the console either — the same behaviour as the original Windows game with its window focused, which on a console is always. The menu pump's `gbWindowIsActive` likewise stays 1, and its `Sleep(0)` is a 0.1 ms sleep there (`__wrap_sched_yield` = `svcSleepThread(100000)`, `tools/redivivus/ctr-compat/compat.c:390`), so the menu's yield loop does not busy-spin on the console; under qemu Linux it can (Linux `sched_yield` returns immediately) — a property of the measurement host, not a stuck flag, which re-reads task 69's "measurement-only concern" about `gbWindowIsActive` under dummy video: the stuck-at-1 value matches the console's always-active state. Making the in-game loop sleep on the console would diverge from the original game's behaviour — how the game plays and is paced changes — and is the owner's decision, not a worker's; it is proposed in the task's thread with the figures above.

**What was run.** All from the task clone on MacBookPro: `WHAT=game CC=clang scripts/docker.sh redivivus-arm32` (540 units, 0 failures), then `redivivus-arm32-run /Users/exile/projects/3ds-d2-u2/dist/game` with the marker files in `build/redivivus/` (`framelog.on`, `procmon.on`, `gdbstub.on` with `--break Win32Posix::Mouse --peek gnLastMouseButtonEventType,geGameType [--poke gnLastMouseButtonEventType=0 --poke-at 100]`, `save-from/`): the walk run (`SCRIPT=cost-walk SECONDS_RUN=220`) and two camp poke runs (`SCRIPT=cost69-camp SECONDS_RUN=240`). Per-window figures from a one-use analyzer over the runs' `procmon.txt`/`run.txt`/`pcs.txt`, preserved under `build/redivivus/task70/` (not committed).

**What was not checked.** The Windows Game.exe itself was not inspected (the lab's rules): the evidence is the Redivivus source decompiled from the 1.14d Mac binary — whose own shell posts 0x1C only for activate/deactivate — plus Win32 semantics and the observed behaviour of the Windows game. The idle-machine regime (frame work well under the 40 ms gate, where the spin the sleep replaces would dominate and cost no frame rate) was not reachable under qemu on this shared machine; whether the console is in that regime is the owner's measurement to take. The console build was not re-run (nothing in it changed).

## The frame's time split: the game's work and the present, measured apart (2026-12-31, task 71)

Task 69 concluded the ~43 ms/frame is predominantly work, scene- and `-O2`-independent, and inferred — but did not measure — that a fixed per-frame cost, the full-frame present, explains the scene-independence. Task 71 measures the present directly: the framelog hook (`tools/redivivus/patches/0011-framelog.patch`, extended) now times `sSdlPresent` itself behind the same `D2_FRAMELOG` variable — `CLOCK_MONOTONIC` timestamps at entry, after `sSdlConvertFrame` (the palette conversion), and before the return — and logs cumulative present and convert nanoseconds beside the existing frames and CPU every 10 s. Off unless the variable is set; the frame itself is untouched; Linux only.

**The measure.** Wall time inside `sSdlPresent` per presented frame (the present), and within it the wall time inside `sSdlConvertFrame` (the palette conversion, 8-bit indices through the palette to ARGB8888 words); the game's own work is the frame's wall period minus the present. The frame's wall period is the framelog window's wall time over its frames. Process CPU per frame (all threads, qemu's translation included) is the cross-check against task 69's ~43 ms. Two batches of two scenes each, on the arm32 clang build (default no-`-O` flags) under `qemu-arm -cpu cortex-a7`, SDL dummy video and audio, the game directory mounted read-only, a copy of the BeforeCh1End save; the machine shared with the other lab agent throughout (loads 5.9–13.5).

**The figures** (wall ms per presented frame, per 10 s window; ranges across windows and batches):

| Scene | Frame period (wall) | Present (wall) | — convert | — rest of present | Game's work (wall − present) | Process CPU | Present's share |
|---|---|---|---|---|---|---|---|
| Main menu | 40.7 (paced to 40 ms, 24.5 fps) | 14.1–18.3 | 4.6–5.9 | ~9–12 | 22.4–26.8 | 44.1–45.1 | ~35–45% |
| Rogue Encampment, standing (spawn 4863,5653, level 1) | 41–48 (work-limited, load-sensitive) | 10.1–14.5 | 3.3–4.7 | ~6.8–9.8 | 29–35 | 44.8–51.1 | ~23–33% |
| Entering the game (loading) | ~101–106 | ~12 | ~3.8 | ~8 | ~89–94 | ~105–108 | ~11% |

**What this says.** The present is real and measured: **10–18 ms of wall time per frame**, depending on scene — not the whole of the ~43 ms, and not nothing. The game's own work (logic and drawing into the 8-bit back buffer) is the larger share in every scene: ~22–27 ms in the menu, ~29–35 ms standing in the camp. The present's share is *smaller* in-game than in the menu, both absolutely and as a fraction — which cuts against task 69's inference that a fixed present explains the scene-independence of the total; the totals are scene-independent (~41–48 ms wall, ~44–51 ms CPU) but the split is not. Within the present, the palette conversion (`sSdlConvertFrame`) is 3.3–5.9 ms and the rest (SDL_UpdateTexture, the software renderer's clear and scale, SDL_RenderPresent) is ~7–12 ms. The convert's scene difference (menu ~5 ms, camp ~3.5 ms) scales with pixel count, consistent with a resolution difference between menu and game (not confirmed — the resolution is not logged). The process CPU per frame (44–51 ms) cross-checks task 69's ~43 ms; it exceeds the wall period because other threads (the SDL audio thread above all) contribute CPU the main thread does not wait on.

**What a console pays, and what it does not.** On the console (`__3DS__`) the red build does not present through this path at all. Patch 0005's hook in `sSdlPresent` calls `RedPresent` with the raw 8-bit back buffer and the palette, and returns 1 when it succeeds — before `sSdlConvertFrame`, `SDL_UpdateTexture`, the renderer's clear and scale, and `SDL_RenderPresent`. The entire SDL present measured above — the convert, the texture upload, the render, the present — is **skipped on a console**. What the console pays instead (`src/red/red_present.cpp` → `present::present_frame` in `src/app/ctr_present.cpp`): on the game's thread, a copy of the frame (indices, ~0.5 MB at 640x480) and the palette (1 KB) into the staged buffer, plus the `stage_bottom` hook; on the New 3DS's second core, `draw_staged` — the port's own palette conversion to RGB565 and stretch to the top screen — overlapped with the game's next frame (a frame that arrives while the previous is still drawing is skipped on screen, never waited for). So of the frame's time measured here: **the game's own work (~22–35 ms under qemu) is paid on a console; the SDL present (~10–18 ms under qemu) is not** — it is replaced by the port's own present, whose game-thread cost is the frame copy (a memcpy, ~1–2 ms on the console's native ARM11 by the AOT build's ~0.5 ms figures for the same copy) and whose heavy part runs on core 2 in parallel. How far this reaches the console's own frame cost: the qemu figures rank the work and say what is and is not paid; they are not console milliseconds — the console's ARM11 runs native, without qemu's translation, and the port's own present path has never been timed on a console in this measurement.

**What was run.** All from the task clone on MacBookPro: `WHAT=game CC=clang scripts/docker.sh redivivus-arm32` (540 units, 0 failures), then `redivivus-arm32-run /Users/exile/projects/3ds-d2-u2/dist/game` with `build/redivivus/framelog.on` and `build/redivivus/save-from/` (a copy of the BeforeCh1End save): `SCRIPT=cost-title SECONDS_RUN=130` twice (loads ~13.5 and ~5.9) and `SCRIPT=cost-camp SECONDS_RUN=190` twice (loads ~9.4 and ~7.6). Per-window figures from a one-use analyzer (`build/task71/analyze.py`, not committed) over the runs' `run.txt`, preserved under `build/task71/`.

**What was not checked.** The resolution of each scene (the convert's scene difference is consistent with 800x600 menu against 640x480 game but the resolution is not logged; a one-line addition to the hook would settle it). Walking in the camp (the task asked for menu and standing only). The console build was not re-run (nothing in it changed — the hook is Linux-only). The console's own present cost (the frame copy and `draw_staged`) was not measured on a console or in Azahar; the ~1–2 ms memcpy estimate is from the AOT build's figures, not from this run. The idle-machine regime was not reachable (loads 5.9–13.5 throughout).
