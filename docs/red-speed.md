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

The red build today sets no `-O` flag (`tools/redivivus/ctr-build.sh` sets none; the arm32 measurements used `-O2`). The game's own code — the DCC decoder's bit loop, the DC6 blitters, the floor drawers — is compiled at `-O0`. The AOT build's equivalent code is compiled at `-O2` by the AOT recompiler's output.

**What it would take:** add `-O2` (or `-Os`) to `CXXFLAGS` in `ctr-build.sh`. The arm32 build already proved the whole game compiles at `-O2` with clang; the 3DS build uses GCC, which needs `-fmax-type-align=1`'s equivalent for the unaligned floats — the docs record that GCC has no such switch, so this needs either clang for the 3DS (the toolchain has it) or the 944 unaligned-float sites put right in the source. **Cost: medium** — a toolchain change (clang against devkitARM's libraries) or a large patch series. **Gain: likely the largest single win** — the difference between `-O0` and `-O2` on bit-manipulation inner loops is typically 2–4x, which alone could close most of the 2.2x gap.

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

**The measure.** Host CPU seconds per presented frame. The red build runs as the whole game compiled from Redivivus' source for 32-bit ARM (ARMv6K, hard float, Linux) under `qemu-arm -cpu cortex-a7` user emulation (the default in `tools/redivivus/arm32-run.sh`; its armhf system libraries are ARMv7's, so the 3DS's ARM11 model cannot be used on this side), with SDL's dummy video and audio and the software renderer. A measurement hook (`tools/redivivus/patches/0011-framelog.patch`, off unless `D2_FRAMELOG` is set in the environment, Linux only) logs from the frame's present (`sSdlPresent` in `Source/D2Uni/Src/sdlCore.cpp`) every 10 s the frames presented so far and the process's own CPU (`times()`: utime + stime — under qemu's user emulation guest and emulator are one process, so this is the host CPU the whole run cost, the translation included), and from the UI's draw (`DrawUI` in `Source/D2Client/UI/ui.cpp`) the level's id and the player's tile, so scenes can be told apart and walks followed in the log. The build is the default one — no `-O` flag, as `tools/redivivus/ctr-build.sh` builds; the AOT side of the comparison is compiled at `-O2`, which the next section's trust notes weigh. (Round 3 repeated this side at `-O2` — the last section — and the figures did not move.)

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

**The figures.** Host CPU per presented frame. Three build columns, each headed by its compiler and optimisation (the full flag lines are listed under the table); the ratio is red/AOT from the `-O2` column, the optimisation-matched pair. The machine is shared — the other lab agent's builds and a long-running Azahar move either figure by up to ±40% — so each figure carries the load it was taken at, and the ratios are bounds, not pins.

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
- **The optimisation is matched in the `-O2` column, and it changed nothing measurable.** Round 3 (the last section) rebuilt the red side at `-O2` and re-ran the three scenes: every figure sits inside round 1's no-`-O` ranges within the load noise, so the ratios are not an artefact of round 2's mismatch. Which comparison is like-for-like depends on what is matched. Matching optimisation level: the red `-O2` column against the AOT column — the same table within noise. Matching the console build's actual configuration: that build today is gcc with no `-O` (`ctr-build.sh` passes no build type, Redivivus' `CMakeLists.txt` forces it empty — "no -O" — and devkitPro's `-O2` comes only with a Release build type), and it cannot be measured in game at all because it faults on entering (SIGBUS, the unaligned floats); the nearest measurable proxy for it is the no-`-O` clang column. Both give the same table.
- **The machine is shared.** Run-to-run variance at the same load is ~20%, and load itself moves figures by ±40% (standing measured 37.5, 38.7 and 53.1 in three runs at loads ~4.5, ~4.9 and ~8.6). Every figure above carries its load; the ratios are bounds.
- **Both sides leave out** the real screen (the AOT lane presents to memory; the red side uses SDL's dummy video), sound (dummy audio on the red side; the lane's own sound path), the SD card (MPQs from the machine's disk through read-only mounts), the second core's worth of console-specific work, and the console's hardware entirely. These are host CPU costs under qemu: they rank the work per frame and say whether the builds are in the same range — they are not console milliseconds.
- **The Blood Moor was not reached on either side** (blind and driven holds wedged in the camp on the red side; the lane's scripted routes stayed in level no. 1), so the walking row is camp walking. The menu row's size (~9x) against the in-game rows (~1–2x) is the finding to weigh: in the game world the two builds are in the same range of per-frame work on this host, while the red build's menu loop is far dearer per frame under emulation.

## The red build at -O2: gcc faults on entering a game, clang measures the same (2026-12-31, task 51, round 3)

Round 2's table compared the red build compiled with no `-O` flag against the AOT lane's `-O2` and said so in its trust notes. This round rebuilds the red side at `-O2` (`OPT=-O2` in `scripts/docker.sh redivivus-arm32`, a folder of its own per `tools/redivivus/arm32-build.sh` and `arm32-linux.cmake`) and re-runs the same three scenes with the same instruments, to say whether the mismatch moved any figure.

**The builds.** Two compilers, both clean (every unit compiles; the link and the gc-sections relink succeed):

- **gcc** (the default, `arm-linux-gnueabihf-gcc`): `-march=armv6k -mtune=mpcore -mfpu=vfp -mfloat-abi=hard -marm -O2 -fkeep-inline-functions -ffunction-sections -fdata-sections`, link `-Wl,--gc-sections`; 538 units, text 6,007,333 bytes.
- **clang** (`CC=clang`): the same arch flags plus `-D_FILE_OFFSET_BITS=64 -fmax-type-align=1 -O2 -ffunction-sections -fdata-sections`; 540 units, text 6,966,364 bytes — the issue's "7.0 MB of code at `-O2`". (Verified in `build.ninja`: `-O2` and `-fmax-type-align=1` are on the units' compile lines.)

**gcc cannot be measured in game.** Its menu runs (44.5–45.1 ms/frame at 24.5–24.6 fps, load ~12.7), but entering a game kills the process with `[CRASH] signal 7` — SIGBUS, the unaligned-access signal, faulting address 0xb1135f, not 4-byte aligned — immediately after the character-screen click, the game's crash report written. This is the blocker `docs/redivivus.md` records ("The GCC build stops there, in the sound's positions, on entering a game … GCC has no such switch"), confirmed first-hand at `-O2`. The optimised red build that plays, and can be measured, is clang's; the console build's gcc configuration is not measurable in game on any host yet.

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

**What this says.** Matching the optimisation changes none of the red-side figures measurably under qemu's user emulation. The menu is the same across three builds (no-`-O` clang, gcc `-O2`, clang `-O2`) and across loads 3.5–12.7 — 43.0–45.1 ms/frame — insensitive to both, unlike the in-game scenes, which this round measured moving ~15% between load 6.2 and load 3.4 on the same build and scene, and within one run as the load eased. Standing and walking sit inside round 1's no-`-O` ranges within that noise; loading is modestly cheaper (114–117 against 126–134 ms/frame, one window per run, low trust). A small in-game gain (under ~10%) cannot be excluded across rounds, because round 1's loads are not matched to this round's; a matched-load A/B (rebuild the no-`-O` binary and run both at one load) would settle it. What can be said plainly: **the optimisation mismatch did not inflate round 2's ratios** — the like-for-like table (both builds at `-O2`) is the same table within noise, and the no-`-O` column is the console build's actual optimisation level today (see the trust notes above). Why `-O2` does not show under qemu is not measured here; the hypothesis to test is that the per-frame cost is dominated by qemu's translation and execution of the renderer's memory traffic, which `-O2` does not reduce. This contradicts, on this measure, the estimate in the section "Compile the red build with optimisation" above ("likely the largest single win … typically 2–4x"); the console's native measure, without qemu, is untested and may differ.
