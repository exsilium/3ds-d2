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

## What a bot's session is good for

- **Memory, the sprite cache, sounds, crashes:** yes, in the lane and in Azahar.
- **Frame times:** not yet. In Azahar the bot holds the game about 7 s for every 10 s of the
  game's clock (a round trip there is 2 ms); the log says how much, each ten seconds.
- **The console:** the port is in the console build, over Wi-Fi; not tried.

## Known

- kolbot's Baal script reaches the Throne of Destruction and fights its waves; Baal is not yet
  killed. A run can end on an error in kolbot's attack where a monster's unit is gone between two
  looks.
- No new game after a run: one run a start.
- Scripts get none of the game's events yet (packets, chat, items dropped).
- Entering a game's function in its middle, as D2BS does for a waypoint and for chat, is not
  possible in compiled code: the waypoint is the game's own packet, chat the game's own steps.
