# Why the 178 MB memory layout

Issue #187 packages the AOT build for the New 3DS's 178 MB memory layout and gives the extra memory to the sprite cache. This page is the case for it: what the console sessions of December 2026 showed, what was tried inside the 124 MB layout, and why none of that is enough for Act V.

## The short version

- **The game is out of memory, not out of CPU.** In quiet scenes it holds 24 to 25 frames a second. It becomes unplayable when a scene needs more decoded sprites than the cache can hold.
- **Running short of memory turns into reads from the SD card.** A sprite the cache let go of has to be read and decoded again, and the card is the slowest thing in the console. That is the cascade: less memory, more reads, slower frames, and a slow frame asks for more sprites than a quick one.
- **Everything that could be done inside 124 MB has been done.** The fixes of this month stop the game from ending and shave the waits, but each one moves memory from one use to another. None adds any.
- **Act V is end-game content.** More monsters at once, larger ones, more spells and effects. It needs more memory than Acts I to IV did, and it gets worse from here.
- **The 178 MB layout adds 54 MiB**, and costs a restart at the game's start and end and the HOME menu's heavier applets while the game is suspended.

## What the sessions showed

Each row is a console session with its Sentry event; the build is the one that ran.

| Date | Session, build | Where | What happened |
|---|---|---|---|
| 5 Dec | | On the way to Mephisto, 27 min in | The game ended: a 445 KiB block refused with 1.7 MiB free elsewhere |
| 6 Dec | | Between areas after Mephisto, 19 min in | The game ended: 256 KiB refused with 5.4 MiB of the pool free in pieces of 367 KiB at most |
| 9 Dec | `e26e36de`, `c2a2a10bce8a` | The Chaos Sanctuary as Diablo came, 45 min in | The game ended: 256 KiB refused, every free piece of the pool under 124 KiB, 61 MiB of pool in use |
| 11 Dec | `68894145`, `86c87107b740` | Act IV to Diablo's death, 68 min | No crash. The sprite cache full for half an hour; one half-minute at 6 frames a second |
| 12 Dec | `84a81b02`, `e73c5f3ba509` | The siege on Harrogath (Shenk) | Seven minutes at one or two frames a second: the game's sounds freeing each other in its 5 MiB of sound memory |
| 12 Dec | `2999a440`, `eed6f5c52d5c` | The same fight, sounds fixed | A minute at a frame a second: the sprite cache taking and letting go of 1,200 to 1,600 sprites every 10 s |

Three things recur in them:

- **The cache is too small for the scene.** In the siege, 16 MiB held 327 sprites, about 50 KiB each, and a single frame's draw needed more than that. Of every 10 s, 7 to 8 went on decoding.
- **The pool has nothing to give.** The application region had 0.4 MiB free in every session. The game's pool was 59 to 61 MiB with 3 to 7 MiB free, in pieces too small for a 256 KiB block.
- **Each shortage is paid at the card.** In the 68-minute session the frame thread waited 102 s on file reads, 51 s of it on monsters' sprites that the cache had held before. The store that keeps recently read sprite data served 10% of those bytes; it is 768 KiB.

## Where the memory is today

The 124 MB layout, on the console:

| | |
|---|---|
| Application region | 124 MiB, 0.4 MiB of it free in play |
| Ordinary heap | 95 MiB: all the console will map (it refused 99) |
| The guest's arena inside it | 83 MiB |
| The game's pool in the arena | 59 to 61 MiB |
| of which the game's own pool systems | 26 to 28 MiB |
| of which the sprites' decoded frames | 14 to 18 MiB |
| of which the large-block zone and the spare | 3 MiB and 2 MiB, kept back so that a large request has somewhere to go |
| The game's sound memory | 5 MiB |
| Linear memory | 2 MiB, 0.6 MiB free |

There is no slack in that table. Every megabyte a fix gave to one row came out of another.

## What was tried inside 124 MB

| Change | What it did | Why it is not enough |
|---|---|---|
| A zone and a spare for large blocks; rescues that have the cache let go of old sprites (5 to 9 Dec) | The game no longer ends when a block is refused | A rescue frees memory by throwing sprites away, which are then read and decoded again |
| The governor that sizes the cache from the pool's free space | Keeps the pool from running dry | It can only lower the cache when memory is short. Cutting a 16 MiB working set to 9 MiB gave 6 frames a second (11 Dec) |
| The cache allowed past 16 MiB when the pool has room (12 Dec) | Uses what is spare | In the siege 3 MiB was spare; by the cache's turnover the scene wanted 20 MiB or more (an estimate) |
| A sprite missing at its draw loaded in the background (#183) | Fewer frames spent decoding: 18.7 against 13.1 frames a second in one Azahar pair | The load still goes to the card through the game's one read thread, and when the cache thrashes there are more misses than it can carry |
| A larger store of sprite data (#184, measured, not built) | Takes the card off the frame thread | A megabyte does far more in the cache: 23.0 frames a second for 12 MiB of cache against 7.7 and 13.6 for 9 MiB with the difference in the store |
| Sounds no longer freeing each other while they load (12 Dec) | Ended the seven-minute slowdown | The sound memory is still 5 MiB |
| The game's Glide mode on the GPU (#120, not merged) | Works | It wants more than 16 MiB of textures in 6 MiB of VRAM, and was slower |

The pattern is the same each time: the fix removes a failure, and the shortage shows up as the next one.

## What the larger layout gives

The probe (a CIA with `SystemModeExt: 178MB` and nothing else changed) reported the same on the console and in Azahar:

| | 124 MB layout | 178 MB layout |
|---|---|---|
| Application memory | 124 MiB | 178 MiB |
| Ordinary heap | 95 MiB | 95 MiB |
| Linear memory | 2 MiB | 59.8 MiB, 54.6 MiB of it free |
| System region free | 81.6 MiB | 26.3 MiB |

The extra arrives as linear memory, outside the heap where the game's memory is. The plan in #187:

- **The sprites' decoded frames move into it.** The compiled game reaches memory by one fixed offset, so memory above the arena has an ordinary address for it.
- **The cache goes from 16 MiB to about 40**, against the 20 MiB or more the siege seemed to want (an estimate from how fast the cache turned over; nothing measured it).
- **The pool gets 14 to 18 MiB back**, since the frames no longer live in it. The exits of 5, 6 and 9 December were all the pool with no piece large enough.

## What it costs

- **A restart at the game's start and at its end.** The console restarts into the layout and back, so starting and quitting take a little longer.
- **Less room on the HOME side while the game is suspended.** HOME, suspend and sleep work, and Game Notes opens. The browser does not, and other heavy applets may not.
- **The AOT build only.** The x86 build stays at 124 MB; it has no use for more.
- **The 124 MB path is kept.** With `beyondmb=0`, or where the memory is not there, the same build puts the frames back in the pool with a 16 MiB cache and the governor as before.

## What it did

The console in the siege on Harrogath, the 124 MB layout's session against the 178 MB one's (build `9d2e513f0aa2`, session `87d4f41d`):

| | 124 MB (`2999a440`) | 178 MB (`87d4f41d`) |
|---|---|---|
| Sprite cache | 16 MiB, full | 40 MiB, 23.8 MiB in use at the most |
| Sprites out of the cache | about 10,700 | 9 |
| Slowest 10 s | 11 frames | 149 frames |
| Decoding in the worst 10 s | 8.3 s | 1.7 s |
| The pool free at the end | 3 to 7 MiB | 16.7 MiB |

The fight was no longer painfully slow. What is left in it is the processor (the frame thread running 9.9 s of the slowest 10), missiles' and effects' sprites read as they are drawn, and the 5 MiB of sound memory, full.

In Azahar the same scene (`tests/m4/scripts/act5-siege.txt`) shows the cache holding everything (9 to 33 sprites out against some 300) and no difference in frame rate: its 100 s are nearly all first decodes, and it does not reproduce the console's turnover.

## What would show it was not worth it

The experiment is not merged unless it makes the game faster. It would have failed if, in the same crowded fights:

- the frame rate is no better than today's build's,
- the cache still turns over as fast, or
- something that worked stops working: HOME, sleep, a problem report, local wireless, a screenshot.

The measurements go on #187.
