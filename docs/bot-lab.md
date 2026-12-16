# The bot and the lab

Issue #189. A bot plays the game in the Linux lane and in Azahar, so that test sessions are long,
life-like and repeatable, and what they measure is kept with the build that made it. The bot is
kolbot, unchanged, run by the lab (`tools/lab`, TypeScript on Node 24, no dependencies).

## The parts

- **The bot port** (`src/game/bot_port.h`): in the game, off unless a port number is given
  (`D2_BOT_PORT` in the lane, `botport=` in `settings.txt` on the console build). A controller
  reads and writes the game's memory, calls its functions and waits on its clock, over TCP. The
  game is held while the controller has the word; held time is taken out of the game's clock and
  said in the log every ten seconds (`bot port: N requests, … held M ms of the last …`). Nobody is
  asked who they are: a test's setting, never a build's default.
- **D2BS's interface** (`tools/lab/src/d2bs/api`): what kolbot's scripts expect, written again
  from D2BS's C++ over the port. D2BS's own headers give the game's structures and addresses
  (`third_party/d2bs`: they are 1.14d's `Game.exe`'s), read where they stand.
- **The engine** (`tools/lab/src/d2bs`): a thread and a JavaScript world for each script kolbot
  loads, one running at a time; the game moves on only when all are in a `delay`.
- **kolbot** (`third_party/kolbot`): untouched. Its setup files and the character's config are
  placed at run time; the config is kolbot's own template for the class with an experiment's
  settings (`tools/lab/profiles/*.json`).
- **The lab's own threads** (`tools/lab/kolbot`): `threads/LabTelemetry.js` says each second where
  the character is, its life, monsters near, kills and deaths (a run's `events.jsonl`);
  `LabInspect.dbj` shows a save's character.
- **The dashboard** (`tools/lab/src/dash`, `tools/lab/web`): sessions with their build in a
  database under `build/lab/data`, and pages to look at one and compare several.

## Running

kolbot and D2BS are submodules of about 160 and 65 MB that only the lab reads, so an ordinary clone
and the cloud's builds leave them out (`update = none` in `.gitmodules`). For the lab:

```sh
git submodule update --init --checkout third_party/kolbot third_party/d2bs
```

The lane (the compiled game on Linux, its clock virtual: a run is the same each time):

```sh
# once, and whenever the game's code set changes: the game compiled with the bot's set
AOT_CPU=aot D2_AOT_SET=bot AOT_MODE=1 D2_AOT_BUILD=1 AOT_RUNS=bot AOT_PARALLEL=0 AOT_OUT=build/m4-bot \
    AOT_ENV="M4_LAYOUT=ctr-n3 M4_BEYOND_MB=48 M4_SPRITE_MB=38 D2_PLAY=stash M4_FAST=1" \
    scripts/docker.sh test aot dist/game dist/save/BeforeCh1End/save
# then, while that run's game is up (its port is published on 127.0.0.1:4777):
cd tools/lab && node src/run.ts --experiment hammerdin-baal --ms 600000
```

`D2_AOT_SET=bot` (`tools/aot/bot.args`) is the whole list and the game's functions the interface
calls that nothing in the game calls in a way the recompiler follows. The lane needs
`M4_BEYOND_MB`: without the sprites' memory of the 178 MB layout the game runs out of memory in
the Throne of Destruction.

Azahar (the console build; its clock is real):

```sh
CIA_AOT_SET=bot D2_CIA_CPU=aot D2_AOT_BUILD=keep scripts/docker.sh package-cia dist/game
scripts/measure-smoothness.sh --cia <that CIA> --save DuringCh5Mid --script tests/m4/scripts/bot.txt \
    --seconds 600 --setting play=stash --setting botport=4777 &
cd tools/lab && node src/run.ts --experiment hammerdin-baal --profile azahar --ms 480000
```

The dashboard:

```sh
cd tools/lab
node src/dash/ingest.ts <game.log or a folder of them> [--events events.jsonl] [--label …] [--source console|azahar|lane]
node src/dash/server.ts      # http://127.0.0.1:4780/
```

Tests of the lab itself, without the game: `node test/engine.ts`, `test/headers.ts`,
`test/api-syntax.ts`, `test/dash.ts`.

## Two ways of holding the game

- **Held** (the default, and the lane's): the game waits while a script has its turn and runs only
  in the scripts' delays. A script sees one moment of the game for as long as it looks, a run on
  the lane's virtual clock goes the same way each time, and kolbot is at its most reliable. On a
  real clock the waiting shows: in Azahar the game was held 35% of the time.
- **Free** (`--mode free`, for Azahar and the console): a thread of the port's own answers reads
  beside the running game, as D2BS's scripts read beside it. Calls, writes and input wait for the
  game's own thread; what acts on the game in several steps (a click, a shop's action, a look at
  rooms that are loaded for it) holds the game for those steps and no longer. In Azahar the game is
  held 10 to 16% of the time and runs at its own speed (a median of 244 to 251 frames in 10 s, the
  slowest tenth 191 to 219). The price: a read costs 2 ms there while the game moves on, so kolbot
  reacts late and is less sure of itself. It shops, takes waypoints and fights, slower than held;
  one run ended with its portal to town failing.

## What a bot's session is good for

- **Memory, the sprite cache, sounds, crashes:** yes, in the lane and in Azahar.
- **Frame times:** in the free way, with the held share beside them (the log says it every ten
  seconds: `bot port: … held M ms of the last …`). Not in the held way.
- **The console:** the port is in the console build, over Wi-Fi; not tried.

## Known

- kolbot's Baal script kills Baal in the lane (7 min 35 s, 379 kills, no death), not every time:
  a run can spend a quarter of an hour in the Throne's waves, or end where kolbot does not find the
  stairs' tile of the Worldstone Keep Level 3 after failing to walk to it, or on an error in its
  attack where a monster's unit is gone between two looks. A unit that is gone is said in the log
  with who asked.
- `--runs N`: a new game after a run (the game left, the save entered again by the menus). Tried
  with a short script, not yet over whole runs.
- Scripts get none of the game's events yet (packets, chat, items dropped).
- Entering a game's function in its middle, as D2BS does for a waypoint and for chat, is not
  possible in compiled code: the waypoint is the game's own packet, chat the game's own steps.
