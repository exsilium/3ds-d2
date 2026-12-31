# The 3D mode on the red build: what the AOT build does and where it attaches, mapped

Issue #206, row B3 (docs/red-parity.md:57). A map made by reading the code, as docs/red-accessors.md
and docs/red-plugy.md were for the controls and PlugY. Every claim carries its file and line; the
Redivivus side is `third_party/redivivus` (MIT), named through its `.cpp.map` files (function starts,
exact) and by reading the source at the address the map gives. Confidence marks follow
red-accessors.md: **confirmed** (the `.cpp.map` name plus the source read agree), **probable**
(semantics and one other evidence agree; the exact address pairing is not provable from source
alone), **uncertain** (best candidate, not verified). Data roots have no name in the `.cpp.map`
files (they name function starts only), so they are marked by the same layout/usage/order evidence
as red-accessors.md.

## What the red build uses

The numbered map below records the original investigation. Its line numbers
and its proposed hooks refer to the tree before attachment. One correction
matters when following it. The GDI table in §2 is in the Windows branch of
the selector. The **POSIX** branch of D2GFX.cpp (329–337) selects
`UniFunctionTable` at index 2. That is the table in D2Uni/Src/uniCore.cpp,
including the empty POSIX scale callback. The SDL surface in sdlCore.cpp
is passed to the tile helpers by `nfpFillYBufferTable` and to the port by
`RedPresent`. Its base, width, height and pitch are `gpUniBackBuffer`,
`gnUniScreenWidth`, `gnUniScreenHeight` and `gnUniBackBufferWidth`.
No GDI address or inferred executable data address is needed.

* At each present, `src/red/red_app.cpp` reads the shared settings, checks the
  model and sets the presentation options. The shared input and presentation
  units handle panel fading and the slider. `red_present.cpp` hands the frame
  and tags to the shared scaler.
* `src/red/red_depth.cpp` installs T1–T13 only when that table is current and
  the mode needs tags. Each wrapper forwards to its saved function. Leaving
  the mode restores the slots. The two scale calls in ViewDraw2 bracket the
  world. The five sprite slots set the foot, the two shadows clear it, the
  two walls use the tile columns, the floor slot also handles roofs, and the
  two rectangle slots cover labels. Wall2.cpp identifies type 0xf as a roof.
  D2Uni allocates tile data inside the draw (uniEngine.cpp and uniSprite.cpp),
  so the wrapper walks the cached subtiles on return. The diamond offsets
  and widths come from D2gfx's ground tile row tables.
* Patch 0011 provides T14–T16. Both cel table lookups in CelCmp.cpp dispatch
  format zero to DecompressRLEDispatcher. The hook runs after its argument
  checks, skipping the fallback selected by gbCodecUseFallbackDecompressor.
  Scoped markers cover DrawHireableIcons and both DrawImage paths through
  DrawBubbles, including early returns.
* `src/game/depth_writer.h` contains the walks formerly in d2_native.cpp.
  Each core supplies a byte lookup for a 32-bit draw address. The tag
  pictures, clipping, foot rules and stereo scaler stay shared. The
  separate PANEL item-description lookup (B5) is outside the stereo path.

Use `tools/redivivus/ctr-run.sh 235 stereo-ctr` on an isolated empty
emulated card with the slider up and `RED_SCREENS=105` (adjust for the host).
The script creates Tester and cycles the top-screen row. The captures
`screens-top.bmp` and `screens-right.bmp` are the left and right eye
before the same swap. Only stereo has the right file. Compare the log's
steady frame windows away from captures, menu transitions and loading.

## 1. What the AOT build does, part by part

### 1.1 The picture, the tags, the two eyes (the shared code)

- **The modes** (`src/game/stereo.h:21-30`): flat check (0, both eyes the same picture, drawn each —
  the screen's mode and the cost, no depth), tilt (1, the ground leaning away), cut-outs (2, the
  default: what stands on the ground upright at its foot's depth, the HUD and text on the glass),
  full (3, what is drawn over the world at its own row's depth too), tags shown (4, the tags in
  colour over the picture). `stereo_uses_tags` (stereo.h:31) is true for modes 2-4 — the game's
  thread writes tags only then.
- **The depth of a row** (`stereo_apart`, stereo.h:45-52): the frame has no depth of its own, so it
  comes from where a row is on the screen — a row higher up is further away; the HUD's strip (47
  rows, `kStereoHudRows` stereo.h:40) is on the glass, so the world meets the HUD without a step.
  The most the eyes' pictures are apart is 4, 8 or 12 screen pixels (`kStereoMax` stereo.h:35).
- **The tags** (`src/game/depth_tags.h:1-40`): beside the frame, a picture half its size each way
  (a tag for 2x2 pixels) saying what a pixel belongs to: the ground (0, nothing written), something
  standing on it (the row its foot is on, in 240ths of the frame's height, `stereo_tag_of_row`
  stereo.h:61-66), or the glass (255, the HUD and what is drawn over the world). Two pictures: the
  one the game's thread writes and the one handed to the render thread with the last frame
  (`depth_tags_take`, depth_tags.h:63, depth_tags.cpp:117-133).
- **The scaler** (`src/game/stereo_draw.h`): `stereo_draw` (stereo_draw.h:142-291) makes an eye each
  of 400x240 from the one flat frame; platform-neutral, all in the header, one caller a program
  (stereo_draw.h:24). Without tags every pixel of a row moves together; with them a tagged row
  is made a pixel at a time (`stereo_row_shifts`, stereo_draw.h:50-127): each screen pixel takes
  the shift of the nearest thing that lands on it, and a pixel nothing lands on repeats the ground
  at its edge (stereo_draw.h:13-16).

### 1.2 Where each depth tag is taken (the AOT sites)

All the game's drawing goes through its renderer's table, the pointer at `0x7c8cc0`
(`kRendererTable`, src/game/d2_native.cpp:2460) — the same table the renderer guard waits in
(depth_tags.h:10-12). While tags are wanted, each drawing entry holds a native that sets the tag of
what the call draws, then goes on to the renderer's own function (d2_native.cpp:2476-2480). The
sites are `kDepthSlots` (d2_native.cpp:2488-2502), placed and removed at each present by
`depth_tags_present` (d2_native.cpp:5109-5177) — note they are **not** `native_sites_table.h`
sites: the table is written directly (`std::memcpy(H(table + off), &g_depth_native[k], 4)`,
d2_native.cpp:5162), which is why the red build cannot answer them with `apply_sites` (which
red_native.cpp:26 makes succeed without writing code).

| # | Table entry (offset, Game.exe fn) | What the game is drawing there | The native (d2_native.cpp) |
| --- | --- | --- | --- |
| T1 | `+0x54`, `0x6c8030` | the world's draw: called at its start from `0x4f65c0` and at its end from `0x4f65f0`, inside the world's draw `0x476bc0` (d2_native.cpp:2489); the software renderer's own function here is a bare `ret` | `depth_slot` kSlotWorld (d2_native.cpp:2697-2712): `world_begin` at the start (the frame buffer, size and pitch read from `0x7c9154`/`0x7c9138`/`0x7c913c`/`0x7d544c`, d2_native.cpp:2482, 2706), `world_end` at the end; after it, draws are over the world |
| T2 | `+0x7c`, `0x6c95d0` | a floor tile: the ground, nothing written; a roof tile (kind 15 at tile+`0x14`): a level surface its roof height above the ground | kSlotNone (d2_native.cpp:2749-2758): clears the tag; a roof is tagged from its own blocks by `tag_roof` (d2_native.cpp:2562-2595), each row as the ground row its roof height (`tile+4`) below it |
| T3-T7 | `+0x80` `0x6c8910`, `+0x84` `0x6c84b0`, `+0x88` `0x6c85a0`, `+0x8c` `0x6c86a0`, `+0x98` `0x6c8750` | a cel at (x, y): ecx the cel, edx x, `[esp+4]` y (d2_native.cpp:2491-2496); in the world y is the unit's, object's or missile's place on the ground — the foot row | kSlotCel (d2_native.cpp:2713-2721): `g.cur = tag_at(y)`; the pets' portraits forced to the glass; the weather's splashes forced to the ground (below) |
| T8 | `+0x90`, `0x6c87e0` | a unit's shadow: lies on the ground, nothing written | kSlotNone (d2_native.cpp:2493, 2749-2758) |
| T9-T10 | `+0x9c` `0x6c94b0`, `+0xa0` `0x6c93a0` | a wall tile at (x, y): ecx the tile, edx x, `[esp+4]` y; its foot runs along an edge of its cell | kSlotWall (d2_native.cpp:2722-2733): `wall_columns` (d2_native.cpp:2518-2559) makes a tag for each of the tile's 80 columns from its 25 sub-cell flags (`tile+0x28`), then `tag_wall` (d2_native.cpp:2600-2617) tags the tile's own blocks by column — from the tile and not from the copies that draw it, because a wall lit unevenly is drawn by shaded copies no native sees (d2_native.cpp:2597-2599) |
| T11 | `+0xa4`, `0x6c9290` | a tile's shadow: nothing written | kSlotNone (d2_native.cpp:2495, 2749-2758) |
| T12-T13 | `+0xb8` `0x6c8a60`, `+0xbc` `0x6c8c00` | a rectangle: ecx x0, edx y0, `[esp+4]` x1, `[esp+8]` y1; over the world (a label's box), tagged whole | kSlotRect (d2_native.cpp:2734-2748): `tag_over`/`tag_at`, then `depth::rect`; the `0xb8` entry also keeps the largest pop-up box of the frame while `tip_rect` is wanted (d2_native.cpp:2736-2742, `kTipSlot` :2668) — the item description the bottom screen shows whole (depth_tags.h:66-73) |
| T14 | the cel-kinds table `0x6e3688` (slot holding `0x608540`) | every cel's pixels: whichever of the fourteen copies (plain, blended, remapped; each whole or clipped at the view's sides) draws them (d2_native.cpp:2618-2624) | `depth_cel` (d2_native.cpp:2628-2657): walks the frame's RLE stream itself (`tag_dc6` :97, `tag_dc6_clipped` :118) and tags the runs the copy will write, then resumes `0x608540`; refused while `[0x8f03c8]` is set (:2634) and unless the cel stands on its foot row (`depth::stands`, depth_tags.h:150-157) |
| T15 | return addresses `0x494020`..`+679` on the stack | the mercenary's and pets' portraits at the frame's top, with names and life bars: the game's interface, on the glass in the full mode too | `pets_draw` (d2_native.cpp:2678-2690) walks 160 stack words looking for a return address in `DrawHireableIcons`' extent (`kPetsDraw`/`kPetsDrawEnd` :2675); called from the cel and rectangle sites (:2715, :2746) |
| T16 | return addresses `0x4f64a6` / `0x473bd5` | the weather's particles (rain's splashes), drawn from `0x473bd0` through the thunk `0x4f6480`: they lie on the ground | the kSlotCel check at d2_native.cpp:2717-2719 (entry `+0x84` only) |

The tag a draw gets (`tag_at`, depth_tags.cpp:67-84): in the world, the row's own (written down to
the foot row and 6 rows past it, `kFootPast` depth_tags.cpp:22 — what a sprite draws below its foot
lies on the ground); over the world, the glass, or at level 2 above the HUD the ground's
(`tag_over` depth_tags.cpp:86-95). The level (1 cut-outs, 2 full) is set by `depth_tags_want`
(d2_native.cpp:5099) from the mode (ctr_game.cpp:676).

### 1.3 How tags reach the presentation

1. The shell reads the option rows each present and calls `game::depth_tags_want(level)`
   (ctr_game.cpp:676), then `game::depth_tags_present()` (ctr_game.cpp:747) — which places or
   removes the table's natives while the renderer guard is off (d2_native.cpp:5109-5177; the guard
   is armed later, at staging, ctr_present.cpp:810).
2. The game draws; the natives set `depth::g.cur` and write runs into the picture being written
   (`depth::span`, depth_tags.h:98-124; the pictures are two `Picture`s of at most 400x300 tags,
   depth_tags.cpp:16-21).
3. At `present_frame`, the `take_depth_tags` hook (wired at ctr_game.cpp:760 to
   `game::depth_tags_take`, depth_tags.cpp:117-133) hands the finished picture to the staged frame
   with it (`st.has_tags = g_hooks.take_depth_tags(st.tags, true)`, ctr_present.cpp:801; a skipped
   frame hands none, :767; a YUV frame none, :770).
4. `draw_staged` passes the tags to `draw_stereo` (ctr_present.cpp:601-607, :223-230), which calls
   `game::stereo_draw` (stereo_draw.h:142) with them.

### 1.4 How the two eyes are made

- `draw_staged` switches the top screen to 3D (`gfxSet3D(true)`, ctr_present.cpp:536-539) and takes
  both eyes' framebuffers (`GFX_LEFT` and `GFX_RIGHT`, :542-543; libctru's top screen is 400
  columns, 800 or 3D, one of the three, :530-533).
- The 3D slider is read each draw (`osGet3DSliderState`, ctr_present.cpp:553), eased by half a
  frame (:554 — it is a potentiometer), and the depth is `stereo_max * slider * share / 256` in
  1/256 of a pixel (:560), where `share` eases to nothing over five frames for a menu, a panel, a
  cinematic or the 1:1 view, so the world does not jump (:557-559); `stereo_world` says the frame
  is the world with no panel over it (ctr_present.h:42, set at ctr_input.cpp:123).
- With no depth (the slider down, a menu) one picture is drawn and copied to the other eye
  (ctr_present.cpp:603-607); the flat check draws each eye, to cost what a depth does (:601-602).
- `stereo_draw` shifts each row's sampling by `stereo_shift8(stereo_apart(...))` (stereo_draw.h:222,
  stereo.h:53-58): the left eye's picture is sampled that far to the right, the right eye's to the
  left, which puts the row behind the glass (stereo.h:53-58). The screen's buffer is column-major,
  pixel (x, y) at `[x * 240 + 239 - y]` (stereo_draw.h:16).

### 1.5 The options that steer it

- **settings.txt**: `port=…,stereo` — `kPortStereo` (src/game/port_options.h:69) is the wide row's
  second state (`kPortOptions`' wide row, port_options.h:91-92: "top screen: 800 wide, then 3D",
  alt name "stereo"); `stereomode=` and `stereomax=` (src/app/ctr_settings.cpp:158-161, written
  back at :72-73). The mode is clamped to the modes and the max to the nearest of `kStereoMax`
  (src/game/second_screen.cpp:565-582).
- **The bottom screen's rows**: the OPTIONS page's wide row steps off, wide, 3D, off
  (`port_option_tap`, port_options.h:173-182); under it the 3D experiment's two rows — which depth
  and the most of it — joined to that row by lines and grey unless it is at 3D
  (src/game/second_screen.h:209-217, :125; taps at second_screen.cpp:1013-1022).
- **The 3D slider**: the console's own potentiometer (ctr_present.cpp:553-556), read on the render
  thread; the log line at each change gives mode, max and slider (ctr_game.cpp:666-668).
- **The console**: `stereo_possible` (ctr_game.cpp:317-320) — neither 2DS has a 3D screen; asked
  for on one, the mode falls back to 400 columns with a log line (:657-659).
- **The level of tagging**: `depth_tags_want(stereo && stereo_uses_tags(mode) ? (mode == full ? 2 :
  1) : 0)` (ctr_game.cpp:676) — cut-outs and tags-shown write level 1, full writes level 2.

### 1.6 Its cost, as the documents record it

- docs/controls.md:12: "3D costs three to four times the drawing of a frame" (issue #193) — the one
  recorded figure; it is the drawing's cost on the render thread, both eyes made from the one frame.
- The flat check mode exists to measure that cost without depth (stereo.h:21; ctr_present.cpp:601-602).
- The draw log counts stereo frames apart from wide ones (ctr_present.cpp:35, :55-56) and the
  heartbeat's window carries `draw_stereo`, `stereo_mode`, `stereo_max`, `stereo_slider`
  (ctr_present.cpp:887-891; `ScreenWindow`, ctr_present.h:88-101), so the cost is readable in
  game.log's `screen:` lines (ctr_present.cpp:33-35's comment).
- On the game's thread, while tags are wanted, every tagged draw costs a second walk of its RLE
  stream (d2_native.cpp:88-94's comment; `tag_dc6` :97-116) plus the wall and roof tiles' own
  blocks (`tag_wall` :2600, `tag_roof` :2562) — the tags' own cost, separate from the drawing's.
- docs/hardware-test.md:634 records `0x608540` (the cel dispatcher, T14) as the dispatcher in front
  of the DC6 blitters whose own clipped loops run only with `[0x8f03c8]` set — the toggle the tag
  walk refuses on (d2_native.cpp:2634).
- The two tag pictures cost at most 2 x (400x300 + 300) bytes (depth_tags.cpp:16-21).

## 2. Each site mapped to Redivivus

Code addresses are named through the `.cpp.map` files (address to function, file, namespace —
exact, no inference; mid-function addresses attributed to their containing function by nearest
preceding start, as red-accessors.md does). The Redivivus source line is the function's definition
in `third_party/redivivus/Source/`. The renderer table's struct is `D2RendererFunctionsStrc`
(Source/D2gfx/D2gfx.public.h:77-132), whose field offsets match the port's table offsets exactly;
the software renderer's table is `D2Gdi::Renderer::Windowed::WindowedFunctionTable`
(Source/globals/D2Gdi.cpp:543, declared Source/D2Gdi/D2Gdi.globals.h:84), selected for video mode 1
in `RENDERER_RenderedFunctionsSelector[1]` (Source/D2gfx/Src/D2GFX.cpp:325).

| # | Game.exe address | Redivivus function, file:line | Confidence | What the hook there must hand over |
| --- | --- | --- | --- | --- |
| T1 | table `+0x54` fn `0x6c8030`; callers `0x4f65c0`/`0x4f65f0` in `0x476bc0` | the slot is `nfpUpdateScaleFactor` (D2gfx.public.h:99); the function `D2Gdi::Renderer::Windowed::UpdateScaleFactor`, Source/D2Gdi/Renderer/Windowed.cpp:274 (an empty body — the bare `ret`); the callers `D2gfx::D2GFX::UpdateScaleFactor` Source/D2gfx/Src/D2GFX.cpp:1351 and `SetDefaultScaleFactor` :1360, called in `D2Client::GAME::View::ViewDraw2` Source/D2Client/Game/View.cpp:758 (at :770 and :835) | confirmed (.map + source) | at the world's start: the frame buffer base, width, height and row pitch (the port reads `0x7c9154`/`0x7c9138`/`0x7c913c`/`0x7d544c`, d2_native.cpp:2482, 2706 — on red: `gpRenderBackBufferBits`, `RENDERER_nWindowWidth`/`RENDERER_nWindowHeight`, `gRenderBufferPitch`, below); at its end: nothing. On red the natural hook is `ViewDraw2` itself, not the scale-factor slot |
| T2 | `+0x7c` fn `0x6c95d0` | `nfpDrawGroundTile` (D2gfx.public.h:109); `D2Gdi::Renderer::Windowed::DrawGroundTile`, Source/D2Gdi/Renderer/Windowed.cpp:503 | confirmed | the tile record (`D2TileLibraryEntryStrc*`), x, y; for a roof: its height (`nRoofHeight` +0x04, D2TileLibraryEntryStrc.h:26) and its sub-tile blocks (`nSubTiles` +0x50, `pSubTiles` +0x54, :42-43, 0x14-byte records with x,y at +0/+2, flags at +8, pixel data at +0x10) — the port's offsets match `D2TileLibraryEntryStrc` (Source/D2Common/D2TileLibraryEntryStrc.h:24-46) field-for-field: **confirmed (layout)**; the roof test reads +0x14, which Redivivus declares `nOrientation` (:31) — see §5 |
| T3-T7 | `+0x80` `0x6c8910`, `+0x84` `0x6c84b0`, `+0x88` `0x6c85a0`, `+0x8c` `0x6c86a0`, `+0x98` `0x6c8750` | `nfpDrawPerspectiveImage`/`nfpDrawImage`/`nfpDrawShiftedImage`/`nfpDrawVerticalCropImage`/`nfpDrawClippedImage` (D2gfx.public.h:110-116); `DrawPerspectiveImage` Source/D2Gdi/Src/gdiSprite.cpp:296, `DrawImage` :161, `DrawShiftedImage` :185, `DrawVerticalCropImage` :214, `DrawClippedImage` :229 (all `D2Gdi::Renderer::Windowed`) | confirmed | the cel (`D2GfxDataStrc*`), x, y — y is the foot row in the world; the hook sets the tag, then lets the original draw |
| T8 | `+0x90` fn `0x6c87e0` | `nfpDrawShadow` (D2gfx.public.h:114); `DrawShadow`, gdiSprite.cpp:259 | confirmed | nothing — the tag is cleared (the ground) |
| T9-T10 | `+0x9c` `0x6c94b0`, `+0xa0` `0x6c93a0` | `nfpDrawWallTile`/`nfpDrawTransWallTile` (D2gfx.public.h:117-118); `DrawWallTile` Source/D2Gdi/Renderer/Windowed.cpp:466, `DrawTransWallTile` :431 | confirmed | the tile record, x, y; the 25 sub-cell flags (`abSubTileFlags` +0x28, D2TileLibraryEntryStrc.h:36) for the per-column foot, and the tile's own blocks for the pixels (as the AOT native does, d2_native.cpp:2597-2599) |
| T11 | `+0xa4` fn `0x6c9290` | `nfpDrawShadowTile` (D2gfx.public.h:119); `DrawShadowTile`, Windowed.cpp:398 | confirmed | nothing — the tag is cleared |
| T12-T13 | `+0xb8` `0x6c8a60`, `+0xbc` `0x6c8c00` | `nfpDrawSolidRectEx`/`nfpDrawSolidRectAlpha` (D2gfx.public.h:124-125); `DrawSolidRectEx` Source/D2Gdi/Src/gdiDebugFont.cpp:88, `DrawSolidRectAlpha` :145 | confirmed | x0, y0, x1, y1; for the `0xb8` entry also the pop-up box test (black, drawn through, at least 60x20 — d2_native.cpp:2667, 2736-2742) while the description is wanted |
| T14 | the cel-kinds slot `0x6e3688`, holding `0x608540` | the slot is `gaaCelDrawFuncTable[0]` — `static fpCelDrawFrameByFormat gaaCelDrawFuncTable[2] = { &DecompressRLEDispatcher, nullptr }`, Source/D2CMP/Src/CelCmp.cpp:49, called through the table at CelCmp.cpp:2138 and :2203; the function `D2CMP::SRC::FastCmp::DecompressRLEDispatcher`, Source/D2CMP/Src/FastCmp.cpp:1048, which skips rows with `SkipRLERows` (:173, = `0x606d10`) and dispatches to the fourteen `DecompressRLE*` copies at FastCmp.cpp:1155-1200 | confirmed (.map + source) for the function; **probable** for the slot's address pairing (usage exact — the slot holds `0x608540`, which the AOT build verifies at run time, d2_native.cpp:5151 — but data roots are not in the `.cpp.map` files) | the frame (`pImageHeader`), the destination, x, clip left/right, pitch, start row, row count — `DecompressRLEDispatcher`'s own arguments (FastCmp.h:54); the walk needs the frame's width/height/flip and its RLE data at +0x20 (`DC6Block`, Source/D2Win/DC6Block.h:20, layout confirmed in red-accessors.md's automap section); refused while the fallback toggle is set (below) |
| T14's refusal | `[0x8f03c8]` | `gbCodecUseFallbackDecompressor`, Source/D2CMP/Src/FastCmp.cpp:44, set by `ToggleLowQuality` :1040 (= `0x608520`, .map-confirmed); docs/hardware-test.md:634 records `[0x8f03c8]` as the toggle `0x608520` sets, off in play | probable (usage + the hardware record; address pairing not provable from source) | the flag's value — on red the hook reads the global directly |
| T15 | `0x494020`..`+679` | `D2Client::UI::Hireables::DrawHireableIcons`, Source/D2Client/UI/Hireables.cpp:819 (= `0x494020`), with `sHirelingDrawPortraitIcon` :720 (= `0x493ce0`) | confirmed (.map); the +679 extent is the port's own measurement (d2_native.cpp:2675), not re-verified here | on red: nothing — a hook inside `DrawHireableIcons` knows it is the pets' pass and tags its draws glass; no stack walking |
| T16 | `0x473bd0` (call), through `0x4f6480`; return addresses `0x4f64a6`/`0x473bd5` | the call is inside `D2Client::Draw::Weather::DrawBubbles`, Source/D2Client/Game/Env.cpp:963 (start `0x473a70`, .map), which draws rain splashes (`DrawBubbles(pEnvironmentSplashes, DC6_UncompOverlays_Rain)`, Env.cpp:1020) through `D2gfx::D2GFX::DrawImage`, Source/D2gfx/Src/D2GFX.cpp:1315 (= `0x4f6480`, .map), itself calling `nfpDrawImage` (D2GFX.cpp:1316) | confirmed (.map, nearest start) for the containing functions; which of `DrawBubbles`' two `DrawImage` calls (Env.cpp:999, :1011) is `0x473bd0` is not isolated — both are splashes, so a hook covers both | on red: nothing — a hook at `DrawBubbles`' `DrawImage` calls tags them ground; no stack walking |

**The data roots the tag code reads** (all become named globals on red, as red_globals.txt rows;
confidence per the rules above):

| Game.exe address | Port name (d2_native.cpp) | Redivivus name, file:line | Confidence |
| --- | --- | --- | --- |
| `0x7c8cc0` | `kRendererTable` (:2460) | `RENDERER_CurrentRenderedFunctions`, Source/D2gfx/Src/D2GFX.cpp:92 — the pointer every renderer call goes through (e.g. :1316, :1497, :1501) | probable (usage exact; pairing not provable) |
| `0x74c4a8` | `kGdiTable` (:2481) | `D2Gdi::Renderer::Windowed::WindowedFunctionTable`, Source/globals/D2Gdi.cpp:543; video mode 1 selects it (`RENDERER_RenderedFunctionsSelector[1]`, D2GFX.cpp:325) | probable (usage+order) |
| `0x6e3688` | `kCelKinds` (:2625) | `gaaCelDrawFuncTable` (element 0), Source/D2CMP/Src/CelCmp.cpp:49 | probable (usage exact) |
| `0x8f03c8` | `kCelDrawOther` (:2625) | `gbCodecUseFallbackDecompressor`, Source/D2CMP/Src/FastCmp.cpp:44 | probable (usage + docs/hardware-test.md:634) |
| `0x7c9154` | `kGdiBuffer` (:2482) | `gpRenderBackBufferBits`, Source/D2gfx/Src/D2GFX.cpp:108 — Source/D2Gdi/Renderer/Windowed.cpp's `AllocDIBSection` comment names the pointer `ppvBits_007c9154` | confirmed (the source's own address comment) |
| `0x7c9138` / `0x7c913c` | `kGdiWidth` / `kGdiHeight` (:2482) | `RENDERER_nWindowWidth` / `RENDERER_nWindowHeight`, D2GFX.cpp:100-101, set in `AllocDIBSection` (Windowed.cpp:113-114) | probable (usage+order) |
| `0x7d5448` / `0x7d544c` | `kFbBase` / `kPitch` (:61-62) | `pRenderSurfaceBuffer` / `gRenderBufferPitch`, D2GFX.cpp:129-130 — declared adjacent, 4 bytes apart as the addresses are; the tile blitters draw into `pRenderSurfaceBuffer + gaYBufferRowOffsets[y]` with rows `gRenderBufferPitch` apart (D2GFX.cpp:2118) | probable (order+usage) |

Note what is **not** a site: `+0x94` (`nfpDrawImageFast`, D2gfx.public.h:115) draws a cel with a
flat palette index and is not in `kDepthSlots` (d2_native.cpp:2488-2502) — its draws keep whatever
tag is current. Lines and the automap keep the tag of what is under them (depth_tags.h:33-34).

## 3. One code, two cores: the files

The red build's unit list is `tools/redivivus/ctr-project.cmake:26-40`; the AOT build compiles the
whole of `src/`. Against the package's "One code, two cores":

**The port's own, compiling into both builds as they are:**

- `src/game/stereo.h`, `src/game/stereo_draw.h` — platform-neutral headers (stereo.h:13,
  stereo_draw.h:24), already compiled into the red build: `ctr_present.cpp` includes
  `stereo_draw.h` (ctr_present.cpp:9) and `ctr_present.h` includes `stereo.h` (ctr_present.h:19),
  and `ctr_present.cpp` is in the red list (ctr-project.cmake:32).
- `src/app/ctr_present.cpp` / `ctr_present.h` — the presentation, knowing nothing of the guest
  (ctr_present.h:1-14); the whole two-eye path (§1.4) is here and shared. The seam is `Hooks`:
  `take_depth_tags` (ctr_present.h:76-79) is the one hook the 3D mode needs answered per core.
- `src/game/second_screen.h` / `second_screen.cpp` — the bottom screen's rows (§1.5); in the red
  list (ctr-project.cmake:26).
- `src/game/port_options.h`, `src/app/ctr_settings.cpp` — the settings.txt rows; `ctr_settings.cpp`
  is in the red list (ctr-project.cmake:38-39).
- `src/app/ctr_input.cpp` — sets `stereo_world` (ctr_input.cpp:123); in the red list
  (ctr-project.cmake:33).
- `src/game/depth_tags.cpp` — the two pictures and what a tag is (depth_tags.cpp:1-144): it
  includes only `depth_tags.h` and works on its own pictures and the `State`; nothing in it reads
  guest memory or calls by address. It is **not** in the red list today (ctr-project.cmake:26-40)
  but nothing in it is AOT-specific — it can join the shared list as it is. (`depth_tags.h`'s
  inline `span`/`run` work on guest addresses — `g.fb`, `dst` — see the red glue below.)

**Glue to the AOT core (stays beside the AOT build):**

- The depth natives in `src/game/d2_native.cpp`: `kDepthSlots` and `depth_slot` (:2488-2502,
  :2692-2758), `depth_cel` (:2628-2657), `wall_columns`/`tag_roof`/`tag_wall` (:2518-2617), the RLE
  walkers `tag_dc6`/`tag_dc6_clipped`/`tag_rle_clipped` (:97-176), `pets_draw` (:2678-2690),
  `depth_tags_present`'s table writes (:5109-5177), and the registration (:4872-4878). They read
  guest memory at fixed addresses (`H`/`U32`/`I32`, d2_native.cpp:56-58) and resume the original
  function by address (`resume_original`).
- The wiring in `src/app/ctr_game.cpp` (the AOT shell; the red shell is `src/red/red_app.cpp`):
  `depth_tags_want`/`depth_tags_present` at each present (ctr_game.cpp:676, :747), the
  `take_depth_tags` hook (:760), `item_tip_hook` (:813-818), the option rows (:654-676).
- `src/game/depth_tags.h`'s declarations as the natives use them (the `depth::State` with guest
  addresses, depth_tags.h:77-95).

**What the red build's glue would be:**

- `src/red/red_present.cpp`'s `take_depth_tags` hook — today `[](game::StereoTags &, bool) {
  return false; }` (red_present.cpp:31), the row B3 "nothing" (docs/red-parity.md:57). It would
  answer with `game::depth_tags_take` once the red side writes tags.
- Source hooks in Redivivus at the functions of §2, as lines in `tools/redivivus/patches` — the
  pattern patches 0005 and 0006 already use (`#if defined(__3DS__)` blocks calling `extern "C"`
  port functions: 0005's `RedPresent`/`RedAutomapPass`, 0006's `RedSave`/`RedLoad`).
- An answer for the guest-address reads: on red the frame buffer is a real pointer
  (`gpRenderBackBufferBits`), the tile records and cel frames are real structs, and there is no
  guest arena (`aot_guest_base()` returns nullptr, red_rt.cpp:226, as red-accessors.md records).
  The shared tag code works on guest addresses (`depth::span`'s `dst - g.fb`, depth_tags.h:100-101),
  so the red glue either translates addresses at the boundary (as `red_globals.txt` rows do for
  data roots) or the tag code is parameterized by a base — a decision for the attach task, not
  settled here.

**Does the PlugY seam serve?** Partly. What `src/red/red_native.{h,cpp}` and patch 0006 give: a
source hook calls a port callback registered by name (`rt::native_entry`, red_native.cpp:15-23)
through a private faked CPU frame with scratch stack (`red::Frame`, red_native.h:7-19,
`Frame::invoke` red_native.cpp:25-39), so a port native written against `d2rt::Cpu` runs unchanged
— that is how the stash's S-sites kept `src/plugy` and the guest helpers unchanged (red-plugy.md's
"Single-player stash on red"). For the 3D sites this fits only in part:

- The **shape** serves: a patch line at the mapped function calling an `extern "C"` port function,
  with the original draw left to run after it — exactly what the depth natives do (set the tag,
  then `resume_original`, d2_native.cpp:2759-2760).
- The **faked CPU frame does not serve** for the draw sites: the depth natives read registers and
  stack slots (`c.reg(R_ECX)`, `c.arg(0)`) only because the AOT build intercepts a call by address;
  a hook inside the source has the typed arguments in hand (the tile pointer, x, y —
  `DrawGroundTile`'s own signature, Windowed.cpp:503), and `red_calls.cpp`'s wrappers (declaring
  the Redivivus function as its source declares it, red-accessors.md's round-2 addendum) are the
  established shape for that. Building a `red::Frame` to re-fake registers the hook already has
  would be work for nothing.
- What the seam does not answer at all: the guest-address reads (§above) and the
  place-and-remove-at-each-present lifecycle (`depth_tags_present` writes the table while the
  guard is off, d2_native.cpp:5144-5146) — on red there is no table to write, so the hooks are
  simply always in, and the level (`depth_tags_want`) gates whether they write tags, which is
  already how `depth::g.level` works (depth_tags.cpp:35-36).

So: the patch-line seam of 0005/0006 serves as the shape; `red_native`'s registry serves only if a
site truly needs a Cpu-shaped callback, which the draw sites do not.

## 4. An order to attach it in, with the Azahar checks and sizes

Sizes as docs/red-parity.md gives them (S, M, L). Each step's check is a scripted Azahar run with
`RED_SCREENS=<seconds> tools/redivivus/ctr-run.sh ...` (tools/redivivus/ctr-run.sh:6, :48), which
writes the two screens' frame buffers from inside the program (tools/redivivus/ctr-compat/compat.c:462-484).

**What a picture can show of the two eyes:** `red_screens` reads
`gfxGetFramebuffer(screen, GFX_LEFT, ...)` (compat.c:477) — the **left eye only**; the right eye's
buffer (ctr_present.cpp:543) is not written. A top-screen picture in 3D therefore shows one eye's
400x240 image: enough to see the tilt and the cut-outs (a character upright at its foot's depth
leans against the ground behind it), not enough to see the pair apart or to catch a right-eye-only
fault. Showing both eyes needs compat.c to write `GFX_RIGHT` as a third raw — proposed in
PROPOSALS.md, not built here.

1. **The options, and tilt with no tags (S-M).** Wire the mode rows into `present::Options` as
   ctr_game.cpp:654-676 does (stereo, stereo_mode, stereo_max, stereo_world), in red_app.cpp's
   settings answer. Mode 1 (tilt) needs no tags at all — `stereo_draw` works from the frame alone —
   so this step already puts a leaning ground on the screen. Check: a RED_SCREENS top picture in
   game with the slider up shows the ground leaning; the log line at ctr_game.cpp:666-668's shape
   says the mode. No game hook yet.
2. **The world bracket and the cel tags (M).** Hooks at `ViewDraw2` (View.cpp:758; or at the
   `UpdateScaleFactor`/`SetDefaultScaleFactor` calls :770/:835, the AOT build's own bracket) for
   `world_begin`/`world_end` with the frame buffer's base, size and pitch, and at
   `DecompressRLEDispatcher` (FastCmp.cpp:1048) — or at `gaaCelDrawFuncTable`'s call sites
   (CelCmp.cpp:2138, :2203) — for the cel runs, handing the dispatcher's own arguments. Check: mode
   2 (cut-outs), a picture with a character in it — the character stands upright at its foot's
   depth against the leaning ground; the tag view (mode 4) shows the tags in colour over the
   picture (stereo.h:27, stereo_draw.h:265-278), which is the fastest way to see what is tagged.
3. **Walls and roofs (M).** Hooks at `DrawWallTile`/`DrawTransWallTile` (Windowed.cpp:466, :431)
   and `DrawGroundTile` (:503) with the tile record; the layout matches `D2TileLibraryEntryStrc`
   field-for-field (§2, T2). Check: a picture beside a wall and under a roof — the wall's columns
   each at their own foot, the roof a level surface above the ground.
4. **Rectangles, and the description's box (S-M).** Hooks at `DrawSolidRectEx`/`DrawSolidRectAlpha`
   (gdiDebugFont.cpp:88, :145); the `0xb8` pop-up test keeps `tip_rect` for PANEL/ZOOM (B5,
   ctr_game.cpp:813-818). Check: a label over the world tagged whole; with PANEL on an item, the
   bottom screen shows the description alone (second_screen.cpp:706-719).
5. **Pets and weather (S).** No stack walking on red: a hook inside `DrawHireableIcons`
   (Hireables.cpp:819) tags its draws glass; a hook at `DrawBubbles`' `DrawImage` calls
   (Env.cpp:999, :1011) tags them ground. Check: a picture with the mercenary's portrait — on the
   glass in full mode; rain splashes lying on the ground.
6. **The presenter side (S).** `red_present.cpp:31`'s hook answers `game::depth_tags_take`; the
   render thread then draws both eyes (already shared, §1.4). Check: with the slider up, the top
   picture changes as the slider moves (the left eye's shifts change); the heartbeat's `screen:`
   line carries `draw_stereo` and the slider (ctr_present.cpp:887-891).
7. **The cost check (M, with J4/B2).** Compare the draw time against the flat check (mode 0 draws
   each eye to cost what a depth does, ctr_present.cpp:601-602) and against the recorded three to
   four times (docs/controls.md:12); the game-thread cost of the tag walks shows in the frame trace
   (ctr_game.cpp:727-745) if it is turned on.

## 5. What I am least sure of

1. **The data-root pairings that rest on usage and order alone** (§2's table): only `kGdiBuffer`
   has an explicit address comment in the Redivivus source (Windowed.cpp's `AllocDIBSection`
   comment names `ppvBits_007c9154`). `kRendererTable` → `RENDERER_CurrentRenderedFunctions`,
   `kGdiTable` → `WindowedFunctionTable`, `kCelKinds` → `gaaCelDrawFuncTable[0]`, `kCelDrawOther`
   → `gbCodecUseFallbackDecompressor`, `kFbBase`/`kPitch` → `pRenderSurfaceBuffer`/
   `gRenderBufferPitch`, `kGdiWidth`/`kGdiHeight` → `RENDERER_nWindowWidth`/`Height` are probable,
   not confirmed: the `.cpp.map` files name function starts only, so no source evidence can prove
   a data address pairing. A wrong row would silently answer zeros or wrong data (the failure
   red-accessors.md warns of).
2. **The world bracket.** The AOT build hooks the `+0x54` slot because `ViewDraw2` calls
   `UpdateScaleFactor`/`SetDefaultScaleFactor` through it (View.cpp:770, :835). That every world
   draw passes through `ViewDraw2` — with panels open, in the 1:1 view, in every screen mode — is
   not verified here; the tags' whole world/over-world split rests on it (depth_tags.cpp:67-95).
3. **The roof test.** The port reads tile+`0x14` and calls 15 a roof (d2_native.cpp:2753-2756);
   Redivivus declares that field `nOrientation` (D2TileLibraryEntryStrc.h:31). That 15 means roof
   in the source's terms is not verified against any enum here.
4. **Which `DrawImage` call is `0x473bd0`** inside `DrawBubbles` (Env.cpp:999 vs :1011) — not
   isolated; both draw splashes, so a hook at both covers the AOT behavior either way, but the
   exact site is unproven.
5. **The pets' extent.** `kPetsDrawEnd = kPetsDraw + 679` (d2_native.cpp:2675) is the port's own
   measurement of `DrawHireableIcons`' size in Game.exe; not re-verified here, and not needed on
   red (the hook is inside the function) — but the AOT behavior it mimics rests on it.
6. **The fallback refusal.** The cel walk is refused while `[0x8f03c8]` is set (d2_native.cpp:2634);
   on red the same global (`gbCodecUseFallbackDecompressor`, FastCmp.cpp:44) selects the
   dispatcher's inline fallback loop (FastCmp.cpp:1063). Whether that toggle is ever on in the red
   build (it is the game's own low-quality toggle, `ToggleLowQuality` FastCmp.cpp:1040) is not
   checked.
7. **The slider under Azahar.** `osGet3DSliderState` (ctr_present.cpp:553) is read the same way in
   both builds; whether Azahar models the 3D slider at all is not determined from this code — if
   it reads as 0, every Azahar 3D picture is the flat one and the checks in §4 need the slider
   forced another way.
8. **The guest-address answer** (§3): whether the red glue translates addresses at the boundary or
   the shared tag code is parameterized by a base is a design decision this map does not take;
   `depth::span`'s arithmetic (depth_tags.h:98-124) is written against guest addresses.

For the field, `RED_SCREENS=148 tools/redivivus/ctr-run.sh 210 stereo-field-ctr`
loads the first test character and walks southeast across the bridge.
The route depends on the map seed. Require both the level 1 and level 2
checks before using a picture as Blood Moor evidence. This route uses a
saved character on the emulated card. The runner clears Tester at start,
so give the character a different name.
