# Drawing on the PICA200: the game's Glide mode through citro3d

Issue #120 asked whether moving drawing to the 3DS's GPU would make the game faster, the way D2Vita does it: run Diablo II in its Glide mode and draw Glide's calls with the console's GPU.

**Recommendation: no-go, as a way to speed the game up.** It works, and the picture is right, but in the crowded scenes it was meant to help it is slower than the software renderer, and the reason is the console's memory, not the backend's code. The experiment is on the branch `feature/pica-120` and can be picked up again from there.

Everything below was measured in the host lane and in Azahar.

**On a console** (New 3DS, build `08e6c4a8f7f2` with `glide=1`, 7 December 2026, by eye): the game runs, visibly slower than the software renderer already in town, and its text is illegible. No figures: the report panel is on the second screen, which this mode does not draw, so no report could be sent. The experiment ended there.

## What was built

- **`glide3x.dll` as shims** ([src/runtime/rt_shims_glide.cpp](../src/runtime/rt_shims_glide.cpp)). Game.exe 1.14d has its Glide renderer in it and asks for 45 calls by name when started with `-3dfx`. The shims count what the game asks for and hand a backend only what it uses.
- **A backend interface** ([src/runtime/rt_glide.h](../src/runtime/rt_glide.h)): paletted textures at addresses, one palette, quads with a state.
- **A software backend** ([src/runtime/rt_glide_soft.cpp](../src/runtime/rt_glide_soft.cpp)), the lane's reference picture: `D2_GLIDE=soft scripts/docker.sh test m4 dist/game <ms> "game.exe -3dfx"` saves frames in the run's `shots/`.
- **A citro3d backend** in the app ([src/app/ctr_glide.cpp](../src/app/ctr_glide.cpp)), on with `glide=1` in `settings.txt`. `glidemem=<KiB>` is the texture memory the game is told of, `glidehalf=0` keeps textures at full size, `glidedump=<n>` writes every n-th frame to the card's `logs/`.

## What the game asks of Glide

Very little, which is why a backend is small:

| | |
|---|---|
| Primitives | Only fans of four vertices: rectangles for sprites, panels and letters, diamonds (160 by 80) for floor tiles |
| Per frame, in play | 250 to 420 quads in quiet scenes, 550 to 750 in a crowded fight, with a change of texture at almost every one |
| Textures | 8-bit paletted only, 8x8 to 256x256, one palette, changed at most every 30 frames |
| Colour | texture times vertex colour (this is the lighting), or one constant colour |
| Blends | opaque, constant alpha, add, multiply |
| Other state | a colour key (black), point or bilinear filter; no depth, no fog |

The lighting question from the issue answers itself: in Glide mode the game does its lighting as vertex colours, and the GPU's picture looks like the software backend's (compared by eye, not pixel by pixel).

## The answers to the issue's questions

### Textures

The PICA200 has no paletted format, so each texture is converted to RGBA5551 when the game downloads it, with the key's colour as alpha 0. That doubles its size, and this is where the approach fails:

- **The game refuses Glide with less than 4 MiB of texture memory** ("Error 23"), and with less than 8 MiB it re-makes textures constantly even in town.
- **VRAM is 6 MiB**, and linear memory has about 200 KiB to spare. 8 MiB of 8-bit textures is 16 MiB as RGBA5551.
- **Keeping textures at half size in both directions** makes it fit: the top screen is 400 by 240 for the game's 640 by 480, so little is lost. At quarter size, VRAM holds at most 11 to 12 MiB of the game's textures.
- **A crowded fight needs more than that.** Every animation frame of every monster becomes several padded power-of-two textures, on top of the 16 MiB sprite cache the game already keeps on the CPU side.

### Submission

A frame's quads are collected as the game makes them and drawn at the buffer swap, with runs of the same texture and state as one draw. In practice almost every quad is its own draw. A draw call costs about 11 µs in Azahar, so 600 quads cost 6 to 7 ms, which is already more than the 5 ms of pixel natives it replaces. An atlas would cut this, but it is not what decides the result.

### What leaves the CPU, and what arrives

The floor queue, the blitters, the light blends and the scaling leave. What arrives instead is the game's own Glide code (building quads, and turning sprite frames into textures) plus the backend. The lane's block counts had suggested about 10% less game code in Glide mode. In the fight on the CIA that did not hold.

### Render size

Not pursued. The game ran at 640 by 480 in play, drawn straight into a 400 by 240 target.

### Relation to AOT

Independent, as the issue says. All CIA runs were the AOT build.

## The measurements

Same AOT build (`08e6c4a8f7f2`), same script (`tests/m4/scripts/coldplains.txt`: the Cold Plains waypoint, then walking loops among the monsters), Azahar at 100% clock.

| Renderer | Texture memory the game is told of | Crowded fight, ms a frame | Downloads a frame in the fight | Notes |
|---|---|---|---|---|
| Software (today's) | n/a | median 42, 9 in 10 within 57 | n/a | 22.1 fps over the fight's 90 s |
| Glide on the GPU | 8 MiB | 97 | 58 to 66 | the texture cache is full |
| Glide on the GPU | 11 MiB (the most that fits VRAM) | 95 to 98 | 52 to 59, three quarters of them textures made before | 14.5 fps over the same 90 s |
| Glide on the GPU | 16 MiB (does not fit) | 78 | 30 | |
| Glide on the GPU | 32 MiB (does not fit) | 58 | 7 | 4,083 textures held |

In quiet scenes (about 200 quads) the Glide path holds the game's 40 ms frame with almost no downloads, the same as the software renderer.

Where the Glide frame's time goes in the fight at 11 MiB: the backend takes about 18 ms (texture uploads 8.5, draw calls 7, vertices 2.7) and the game's own code the rest, 56 ms or more. Even told of 32 MiB, where the backend's share falls to about 11 ms, the frame is no shorter than the software renderer's slow frames.

## Why it does not pay here

- **Memory.** The game's Glide renderer assumes a card with 16 MiB or more of texture memory. The console has 6 MiB of VRAM and an application heap that is already tight (the boss-fight out-of-memory fixes of December 2026).
- **The software path is already cheap.** The port's pixel natives take about 5 ms of a 40 ms frame and the floor 2.3 ms. That is the most a perfect GPU path could give back, and the draw calls alone cost that much.
- **The slow moments are elsewhere.** On the console, most slow windows are file reads and sprite decodes at area changes, which a GPU does not touch.
- **Features would have to be rebuilt.** The second screen's panel view, the automap's capture, screenshots, the zoom and the cinematics all read the 8-bit frame, which Glide mode does not have. None of this was attempted.

## If someone picks it up again

- **Uploads:** 0.3 ms each, most of it waiting for the synchronous texture copy. Writing VRAM directly from the CPU, or batching copies, would cut this. It needs a console to verify.
- **Draw calls:** an atlas by texture size would let consecutive pieces of one sprite share a draw.
- **The game-side cost is the open question.** Nobody has profiled where the game's own time goes in a Glide-mode fight on the CIA. An AOT sampler build would show it.
- **A different route:** keep the software renderer and give the GPU only the port's own draw natives. It meets the same texture-memory wall, for a ceiling of about 7 ms a frame.

## Caveats

- Azahar's timing is for comparing runs with each other, not the console's own figures. GPU time in Azahar means nothing; only the CPU side was measured.
- The fight's scenes are not identical between runs: the monsters differ a little from run to run.
- The runs with 16 and 32 MiB were cut short and cover only the first part of the fight.
