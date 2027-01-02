# The bot and the lab

Issue #189. A bot plays the game in the Linux lane and in Azahar, so that test sessions are long,
life-like and repeatable, and what they measure is kept with the build that made it. The bot is
kolbot, unchanged, run by the lab (`tools/lab`, TypeScript on Node 24, no dependencies).

## The parts

- **The bot port** (`src/game/bot_port.h`): in the game, off unless turned on: the OPTIONS
  page's row "test: bot port, this session only" (its second page), on the console build (TCP 4777; the row's
  note says the address it listens on; it is never saved, so the game's next start has it off),
  `D2_BOT_PORT` in the lane, or `botport=<n>` in `settings.txt` for a measurement's run (the row on
  from the start, with that port). A controller
  reads and writes the game's memory, calls its functions and waits on its clock, over TCP. The
  game is held while the controller has the word; held time is taken out of the game's clock and
  said in the log every ten seconds (`bot port: N requests, … held M ms of the last …`). Nobody is
  asked who they are: a test's setting, never a build's default.
- **D2BS's interface** (`tools/lab/src/d2bs/api`): what kolbot's scripts expect, written again
  from D2BS's C++ over the port. D2BS's own headers give the game's structures and addresses
  (`third_party/d2bs`: they are 1.14d's `Game.exe`'s), read where they stand.
- **The game's events** for scripts (`gamepacket`, `chatmsg`, `gameevent`, `itemaction`,
  `melife`, `memana`): D2BS makes them of the packets the client receives, and so does the lab
  (`tools/lab/src/d2bs/events.ts`). The game shows the port those packets at the client's call of
  its receive, where D2BS has its own hook (`native_sites_table.h`, `bot_packets`); the controller
  asks for them after each of the game's steps, while a script listens. A listener cannot hold a
  packet back, as it can in D2BS: the game has had it by then. The lab's own record counts what it
  hears (`heard` in `events.jsonl`: item actions, notices, life told).
- **A run's pictures.** The port hands over the picture the game last showed (op 14: its 8-bit
  rows from the game's own memory and its palette), and the controller keeps it as a PNG at the
  moments that matter: an area entered, a death, a boss's fight begun and ended, the character
  standing still, and every 30 s of the game's clock. From a death or a boss's fight on, five
  seconds at five frames a second are one animated PNG (a clip; a browser plays it). In the run's
  `shots/`, each named in `events.jsonl` (`kind: "shot"`); `--shots off` and `--clips off` for
  none. The dashboard shows them on a session's page at their moments, large on a click with what
  the bot's record says of that moment, and the newest of a running experiment as it plays. The top
  screen's picture only. A picture is 20 to 200 KiB; a seven-minute run's thirty were 4 MiB.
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
# once, and whenever the game's code changes: the whole game compiled
AOT_CPU=aot D2_AOT_SET=whole AOT_MODE=1 D2_AOT_BUILD=1 AOT_RUNS=bot AOT_PARALLEL=0 AOT_OUT=build/m4-bot \
    AOT_ENV="M4_LAYOUT=ctr-n3 M4_BEYOND_MB=48 M4_SPRITE_MB=38 D2_PLAY=stash M4_FAST=1" \
    scripts/docker.sh test aot dist/game dist/save/BeforeCh1End/save
# then, while that run's game is up (its port is published on 127.0.0.1:4777):
cd tools/lab && node src/run.ts --experiment hammerdin-baal --ms 600000
```

The compiled game's set (`tools/aot/whole.args`) has five functions of the game's that the
interface calls and that nothing in the game calls in a way the recompiler follows; a call of a
function that was not compiled stops the game. The lane needs `M4_BEYOND_MB`: without the sprites'
memory of the 178 MB layout the game runs out of memory in the Throne of Destruction.

Azahar (the console build; its clock is real):

```sh
D2_CIA_CPU=aot D2_AOT_BUILD=1 scripts/docker.sh package-cia dist/game
scripts/measure-smoothness.sh --cia <that CIA> --save DuringCh5Mid --script tests/m4/scripts/bot.txt \
    --seconds 600 --setting play=stash --setting botport=4777 &
cd tools/lab && node src/run.ts --experiment hammerdin-baal --profile azahar --ms 480000
```

A real console on the network (nothing is started here but the controller):

```sh
tools/lab/scripts/session.sh --target console --host 192.168.1.20 [--port 4777] --out build/lab/sessions/n3ds \
    --experiment hammerdin-baal-free --seconds 600
```

On the console: a build that has the bot port, the game started, and on the lower screen's OPTIONS
page (INFO, options, more) the row "test: bot port" turned on (its note then says `listening: <address>:4777`; it is on
for that session of the game only). The game may stand at its main menu (the controller goes in,
with the character the game's list has chosen) or in a game; the character's config is written
under the name found there. The controller tries the address for two minutes. The console's log is
on its card, so the controller asks for it over the port (op 15: the log's first 16 KiB, kept from
the game's start, then the lines written while it is connected) and `game.log` in the session's
folder is what came: the lines between the game's start and the controller's connecting are not in
it. From the dashboard: the Experiments page's target "console", with the address and the port.
Nothing asks who connects to the port, and with `--allow-remote-control` whoever reaches the
dashboard can have it connect to an address of their choosing: both are for a network one trusts.

The dashboard:

```sh
cd tools/lab
node src/dash/ingest.ts <game.log or a folder of them> [--events events.jsonl] [--label …] [--source console|azahar|lane]
node src/dash/server.ts      # http://127.0.0.1:4780/
```

Experiments from the dashboard's page: a profile, the lane or Azahar, held or free, how long and
how many runs, queued and run one at a time by `tools/lab/scripts/session.sh` (which is also the one
command for a session by hand: `--target lane|azahar --out <dir> ...`). The running one is shown as
it goes (the bot's state, its life and what is near, the controller's log) and becomes a session
when it ends. A dashboard that listens beyond the machine only watches, unless it was started with
`--allow-remote-control`.

Tests of the lab itself, without the game: `node test/engine.ts`, `test/headers.ts`,
`test/api-syntax.ts`, `test/events.ts`, `test/dash.ts`, `test/agent.ts`, `test/work.ts`,
`test/kolbot-load.ts`. Of these, engine.ts, headers.ts and kolbot-load.ts read the
submodules (`third_party/d2bs`, `third_party/kolbot`) and cannot run where they are left
out, as in a task clone; the rest need none.

## Two ways of holding the game

- **Held** (the default, and the lane's): the game waits while a script has its turn and runs only
  in the scripts' delays. A script sees one moment of the game for as long as it looks, a run on
  the lane's virtual clock goes the same way each time, and kolbot is at its most reliable. On a
  real clock the waiting shows: in Azahar the game was held 35% of the time.
- **Free** (`--mode free`, for Azahar and the console): a thread of the port's own answers reads
  beside the running game, as D2BS's scripts read beside it. Calls, writes and input wait for the
  game's own thread; what acts on the game in several steps (a click, a shop's action, a look at
  rooms that are loaded for it) holds the game for those steps and no longer. In Azahar the game is
  held 10 to 17% of the time and runs at its own speed (a median of 244 to 251 frames in 10 s, the
  slowest tenth 191 to 219). The price: a read costs 2 ms there while the game moves on, so kolbot
  reacts late. It shops, takes waypoints, walks and fights to the Throne of Destruction; it does
  not yet get its portal to town made there, and dies in the waves.

## A game far away

A console over Wi-Fi answers the smallest asking in 3 ms, sends about a megabyte a second, and a
call waits for the game's own thread: a round trip of 10 to 15 ms where the emulator on this
machine has 2. The first runs against one stood in town: ten to twenty thousand askings for the
town's chores, the game held half the time, and kolbot's walk "retried" for ever. The lab measures
the line at the start (nine small askings and 64 KiB read at once: far over 2 ms or 12 ms; `--link
far|near` says it instead) and then:

- reads memory in 256-byte pieces, up to a thousand again at once: whatever a script looked at in
  the last twelve seconds, sized by what the line carries. With each piece it has, it sends the
  sum of its bytes, and the port answers one that has not changed in a byte (op 16); what goes out
  in parts is sent 16 KiB at a time. A piece not there is read with the 4 KiB around it.
- keeps what was read at least 150 ms, and reads anew after a script has slept (kolbot clicks,
  sleeps 10 ms, and looks whether the character walks).
- sends a write, a hold and an input with the asking that follows, as one batch done at one pump
  of the game's (the port's version 2).
- gives the main script its turn before kolbot's threads beside it, which wait a quarter second at
  the most (the lab's record a second and a half) and sleep as long as their turn took. One script
  runs at a time, and there a turn is long: before this a sleep of 10 ms in the main script lasted
  1.2 to 2.4 s, which is what the walk's retries were.
- with a port of version 4 asks for the pieces by runs under each script's own reader number (op
  17): the port remembers what it sent each reader, so no sums go up. What went up fell from 1.4
  to 2.8 MB a half minute to 0.2 to 0.5.
- sets kolbot's ping delay to 600 ms and fetches the game's log every ten seconds. A picture (at
  half size, one a minute and at the moments that matter) is taken and held by the game and
  fetched 4 KiB at a time, a tenth of a second apart (ops 18 and 19); a clip is eight pictures a
  second apart at a quarter of the size.

- with a port of version 5 keeps what the scripts read in one place for all of them, one reader to
  the port, and is sent of a changed piece only the quarters that changed (op 20). The port finds a
  piece's record among eight slots: with one slot a piece, two pieces of the same slot took it
  from each other at every reading and each came down whole every time, which was two thirds of
  what came down. `LAB_VERIFY=1` compares what is kept with the same pieces read plainly, the game
  held: 133,077 pieces, none differing.

What crosses the line is in the lab's log every half minute ("the line: ... KiB up, ... KiB down",
with the kinds of asking that brought most): 13 KB/s up and 43 to 52 KB/s down in the made-up
slow line's runs (145 down before the port's version 5), nearly all of it the scripts' reading. (A reading held back to once a frame of
the game's, 40 ms, was tried: the walk's retries came back and the game was held twice as long.)

A slow line can be made up against the emulator, which is how this was worked on: `LAB_LAG_MS=3
LAB_LAG_KBS=1200` (each answer that much later, and by its size) gives a round trip of 16 ms. There
the bot leaves town in two minutes and a quarter, walks without retries and is held 15 to 25% of
the time; it is still several times slower than beside a near game. The lab's log says every half
minute whose turns the time went to. Not yet run on a console with all of this.

## kolbot-SoloPlay: a character from the game's start

kolbot's scripts each do one thing with a character that is there (a Baal run). kolbot-SoloPlay
(`third_party/kolbot/d2bs/kolbot/libs/SoloPlay`, kolbot's own nested submodule, GPL v3; fetched
with `git -C third_party/kolbot submodule update --init d2bs/kolbot/libs/SoloPlay`) plays one from
level 1: quests, levels, skills and stats, gear, the mercenary, the acts in their order.

- **A profile with `"solo"`** (`profiles/solo-paladin-hammerdin.json`: the final build, the
  character's name) runs it. SoloPlay's starter logs in through D2Bot# and keeps the profile's
  data; here the lab enters the game, and its stand-in for the starter
  (`tools/lab/kolbot/D2BotSoloPlay.dbj`) makes that data with the build named. kolbot's
  `default.dbj` then loads SoloPlay because a script of that name runs. The profile's name in the
  game's scripts is as SoloPlay reads one (`SCNL-PAL-LABPAL`). The game runs as it was made: none
  of the port's gameplay options.
- **A character of the lab's own** (`session.sh --character <name> [--fresh]`, the lane's so far):
  `build/lab/chars/<name>/` holds its save folder, SoloPlay's record of it and `char.json` (class,
  build, level, runs, time played). A run starts from the save and leaves it for the next. With no
  save there, or `--fresh`, the save is an empty one and the lab makes the character in the game's
  menus (the class's figure, the name, Enter); `--fresh` puts what was there aside under its date.
- **In the dashboard:** the Experiments page lists SoloPlay's classes and builds from its own
  files, makes profiles (a SoloPlay character, or kolbot's scripts with settings: names of the
  config and values that are data, no lines of script), and offers each character to go on with
  or to begin anew.
- **So far:** a new paladin, in the lane: the Den of Evil, the cave, Blood Raven, the Dark Wood's
  tree and into Tristram in one game of 25 minutes without a death, level 7, 160 things picked up.

## Other machines: agents

A second machine with a checkout of this repository, Docker, Node 24 and its own game files in
`dist/game` can run the lab's work (#195, #210):

```sh
# on the lab's machine: the dashboard, reachable from the other one
node tools/lab/src/dash/server.ts --host 0.0.0.0 --port 4780 --allow-remote-control
# on the lab's machine, once for the other machine: a token of its own, under its name
node tools/lab/src/dash/agent-token.ts <its name>
scp build/lab/agent-tokens/<its name> <it>:<its checkout>/build/lab/agent-token
# on the other machine
node tools/lab/src/agent/main.ts --server http://<the lab>:4780 --name <its name>
# on the other machine, with OpenAI Codex as its coding agent instead of Mistral Vibe:
npm install -g @openai/codex     # or: brew install codex
codex login                      # an account of its own; the model is its own configuration's
LAB_WORKER=codex node tools/lab/src/agent/main.ts --server http://<the lab>:4780 --name <its name>
```

- **What a machine's agent brings itself at its start:** the bot's submodules (`LAB_FETCH_SUBMODULES=0` leaves them out, as a test's spawned entry does in a worker clone), the game's files and the saves from the lab where it has none, and on a Mac GNU sed (`brew install gnu-sed`, where Homebrew is there; `LAB_INSTALL_GNU_SED=0` leaves it uninstalled, as a test's spawned entry says — a test must not install a package), which the emulator's script needs. Homebrew, Node, Docker and the coding agent are the owner's to install.
- **Two agents on one machine.** A machine with cores and memory to spare can run a second agent: a second checkout in a folder of its own, a name and a token of its own, started the same way. Each agent's Docker images carry its name as their tag (`D2_IMAGE_TAG`, read by `scripts/docker.sh`), so neither builds over the other's nor ends the other's containers, and each has its own Azahar and its own card under its checkout. Lanes on the real clock and measurements of speed are given to one of them while the other is idle: a build beside them changes what they measure. Nothing is ended by its name: a session ends only what it started, by the process ids (and the lane's container id) it noted when it started them — asked first, killed if still there after a few seconds, checked gone (`tools/lab/scripts/session.sh`, `scripts/measure-smoothness.sh`, `scripts/run-game-azahar.sh`; on macOS `open` starts Azahar outside the script's process tree, so `run-game-azahar.sh` notes it by a snapshot around its own start — the processes on this run's title file, in this checkout's own card, that were not there before — one run of a title at a time, as before). A leftover of a crashed earlier session is said, not ended: at its start, `session.sh` notes a lane container of this checkout already running (matched by this agent's image tag, as its own discovery is) or an emulator of this checkout already running (matched by this checkout's own `build/azahar` path, with its pids), so that a run that fails on a taken bot port or card says why (proposal 64).
- **The lab not reached while a run goes on** (task 84): the agent keeps calling every 1.5 s as
  before — the work must not wait, and a cancel must arrive soon after the lab is back — but it
  writes the first failure, then one line a minute with the count and how long, and one line when
  the lab answers again, with how long it was gone.
- **A token a machine, a session a start** (#224). A machine's token is made on the lab's machine
  for its name (`build/lab/agent-tokens/<name>`, the owner's alone) and copied to it by hand, once.
  It is never committed and never printed: the command prints a fingerprint, and an agent whose
  token is refused prints its own to set beside it. An agent shows the token once, at its start,
  and the lab gives it a session with a token of its own; every call carries the session's, and
  another is asked for by itself when one ends (after twelve hours, or when the lab starts
  again). Nothing is done by hand for a session.
  - *From the page:* the dashboard's **Agents** page shows each machine (whether it is heard
    from, its session, its checkout, what it can run, the coding agent it has with its kind and
    version, its token's fingerprint) and has the steps for a new one, with **Make its token**,
    **New token**, **Rename** and **Put it out**: from the lab's own machine alone, and never
    showing a token. The lab's own machine is not listed among the agents: it is shown as the
    lab's **host**, in a block of its own apart from the agents' list — that it is the host, the
    folder the lab runs from, its checkout's branch and commit, the address and port it serves,
    and what it does for the lab (the lanes (tests), Azahar runs and experiments, sending to a
    console). The block says plainly that it takes no tasks; no coding agent is named for it
    (nothing can be given to it there), and it has no "asks for work" or task status. Where a
    lane or an experiment is given to a machine (the Experiments page's form) the host is still
    among them; where a task is (the Tasks page's form) it is not.
  - *Who calls is what the token says.* A name in a call that is not the token's own is refused:
    one machine cannot take another's work, write in its threads or end its tasks.
  - *What a session did says so:* a message in a thread, a task and an experiment each record the
    session that wrote or took it, and the pages show it.
  - *A machine out:* remove its file on the lab's machine; its sessions are refused at its next
    call. *Another token for it:* the command again, and the copy; the old one is out at once.
  - *A machine renamed:* **Rename** on its card in the Agents page, from the lab's own machine
    alone, gives it another name, and everything the lab keeps under the old one goes with it:
    its experiments, test jobs, sessions, tasks, messages and proposals, the labels made from
    the name (`baseline of <name> at ...`), its own package's texts and its kept sessions. Its
    token's file is renamed with it, so that the agent started again on that machine with the
    new `--name` is let in (the token's text is unchanged; the lab knows it by the file's name),
    and its live sessions end. One transaction: all of it or none. Refused while the old name
    has work running (an experiment, a tests job, a task being worked on; queued and offered
    work goes with the name), for the lab's own machine, and for a name that is not an agent's.
    Where the new name is an agent already, the two are one machine: the old one's history moves
    to it, which keeps its own baseline if it has one and the earlier of the two first-seen
    dates, and the old record is removed — its token's file removed where the new name has one,
    renamed where it has none. Free text that mentions the old name is left as it is.
  - *An agent on the lab's own machine* beside the lab (`--name` other than the machine's) reads
    its token where the command wrote it: nothing to copy.
  - *From before this:* the one token every machine had (`build/lab/agent-token` on the lab's
    machine) opens nothing any more. Each machine is given its own, once.
  - *What it does not do:* a machine's token file can be read by whatever runs on that machine,
    its coding agent too (the package forbids it; nothing prevents it), and a copied token works
    from anywhere until its file is removed. What is limited is how far one goes: a machine, not
    the lab.
- **A job is words, never a command line:** a profile's name, a target, a time, a character, a
  commit, the names of lanes. What each word runs is the agent's own checkout's to say.
- **What the lab gives an agent:** the save folders and `dist/dspfirm.cdc` where it has none, a
  character for a run, a profile made in the dashboard (checked again there).
- **The game's files:** a machine that has none in `dist/game` is given the lab's at its agent's
  start (1.9 GB; each file checked against its sum, a copy broken off goes on). Only a session
  of a machine that has a token is given them, and they are in no log, thread, cache or folder
  of the lab's. The calls are plain HTTP: the lab is reached over a private network (Tailscale)
  or not at all. `--no-give-game` on the server: the lab gives none; `LAB_FETCH_GAME=0` for an
  agent: it asks for none. An agent sends the game's files nowhere. With a hosted-model coding
  agent (Codex), reading a file sends its contents to the vendor as part of the request: the
  coding agent is not to open the game's files or the saves at all — it gives their paths to a
  lane that asks for them and copies nothing out. Codex's own settings cannot forbid reads
  outside the task's clone where it runs with full access (Docker needs it), so the package's
  rule is what keeps them out; a machine that wants a hard boundary can use Codex's permission
  profiles in its own configuration.
- **Figures belong to the machine they were measured on:** the comparison says better or worse
  only between runs of one machine.

### A commit's test lanes on an agent

The lanes the cloud's CI runs take about 45 minutes on one machine, and its sources can't be
edited meanwhile. The **Tests** page asks another machine for them: a pushed commit's hash and the
lanes by name (`tools/lab/src/lanes.ts`: `fresh`, `host`, `x86`, `cpu`, `m3`, `release`, `report`, `governor`, `gameexe`, `frames`, `pad`, `pool`, `link`, `settings`, `aim`, `menu`, `controls`, `tls`,
`m4-touch`, `m4-act4`, `m4-act4-queue`, `net`, `aot`, `cia`).

- The agent checks the commit out in a clone beside its checkout and runs
  `tools/lab/scripts/tests-at.sh` there: each name is one command of that script, with the
  machine's own game files and saves. A name it does not know is refused.
- The clone is one folder for every commit (`build/lab/agent/checkouts/tests`): the commit is
  checked out over the one before, what was built stays, and only what the commit changed is
  built again. `fresh` among the lanes makes the folder anew first, for a run that owes nothing
  to an earlier one, as the cloud's CI always is; it is not among the usual ones.
- The package the `cia` lane builds is the commit's: a session asked for that commit on the same
  machine takes it and does not build one (`tools/lab/scripts/package-at.sh`).
- Every lane asked for is run, whatever the ones before it did. Each shows as waiting, running,
  passed, failed or not run, with its result line; its output is a click away.
- The commit has to be one the agent can fetch. Work that is not pushed can't be tested this way.
- From a shell: `curl -X POST http://127.0.0.1:4780/api/tests -H 'content-type: application/json'
  -d '{"agent":"<name>","commit":"<hash>","lanes":["host","aot"]}'` (no `lanes`: the usual ones,
  all but `tls`), then `GET /api/tests/<id>` and `GET /api/tests/<id>?lane=aot`.
- The lab's own machine takes no tests job: it is the one the lanes are taken away from.
- A job whose agent is not heard from for two minutes is **quiet**, as a task is (above): not
  failed — the run may be going on — and back to running at the agent's next call that says the
  job is still running; the chief is told once each way. A job that was running when its machine
  started again is failed with "its machine started again".
- **A branch followed:** started with `--follow development` (and `--follow-agent <name>`,
  `--follow-every <seconds>`, 300 unless said), the server asks the repository's remote where the
  branch is and queues each new commit's lanes by itself, chosen by the files that differ from
  the last commit tested — the one table in `tools/lab/src/lanes.ts` (proposal 88): a commit of
  the red build's files alone (`src/red`, `tools/redivivus`, their documents) is given the red
  lane and `cia` alone, one of the lab's own files or the documents alone is given none, and one
  that changes anything else is given the usual lanes, as before; a mixed commit gets everything.
  Only the newest waits: a queued job overtaken by a newer commit is replaced by one for it, set
  against the last commit actually tested, so one run covers both; a job that has started is left
  to finish. The why is kept with the job and shown beside it on the Tests page. A job of the
  branch is set against the one before it on the same machine, and a lane that came out otherwise
  (passed and now fails, or the other way) is named beside it. Nothing in the repository's CI
  knows of the lab.
- **And played:** with `--follow-play <seconds>` each commit is also played in Azahar on the agent
  (the Baal run at the game's own speed, with the commit's package, built there once). Its frames
  per 10 s are set against the run of the commit before on the same machine, beside its status
  in the Experiments list. Off unless asked: it opens the emulator on that machine.
  It is better or worse only past 10%: the same package played five times in a row on one
  machine (five minutes each) had medians 219.5 to 238.5 frames per 10 s, the furthest two 8.7%
  apart, so a smaller difference is not a change that one run shows (`PLAY_NOISE_PCT` in
  `tools/lab/src/dash/metrics.ts`). The difference is shown either way.

### A machine's baseline

The same five minutes on every machine: the Baal run in Azahar at the game's own speed, with the
package of a commit that is named, so that every machine runs the same one. The Machines table
has it (frames per 10 s: the median, and the tenth and ninetieth of its windows) beside the one
core's fixed work, with a button to measure it; `POST /api/agents/<name>/baseline {"commit":"<hash>"}`
does the same. It says what the machine is, beside its results: it corrects none of them. When
the machine's Azahar, processor, system or graphics is another, the table says the baseline is of
what the machine was. The lab's own machine has one too: a commit named for it is built beside
its checkout as on an agent.

### The package: what an agent is given before any work

The lab is to give development work to a coding agent on a registered machine (#224). The first piece of that is the package: what such an agent has to know and how it is expected to work.

- **Two texts.** The common one, for every agent, and one of an agent's own beside it where a machine needs it. A change is a new version; all are kept.
- **Where it is read and changed:** the dashboard's **Package** page: the text in force, its versions, which versions each agent was last given, an agent's own. It is changed from the lab's own machine, as an experiment is started. A text that holds the lab's token is refused.
- **How an agent gets it:** when it asks for work and there is none, the lab tells it the versions in force. If they are not the ones it has, it asks for the texts and keeps them in `build/lab/agent/package/`: `common.md`, `own.md`, and `PACKAGE.md`, the two as the one text a worker is started with.
- **The texts are the lab's alone.** They are in its database, not in the repository. A lab that has none takes its first from `build/lab/package/common.md` if its machine has that file (never committed, as all of `build/`), or has none until one is written on the page.
- `GET /api/package`, `POST /api/package {scope?, text, note?}` (no scope: the common one; an agent's name: its own), `GET /api/package/common/<version>`.

### Tasks: work for a machine's coding agent

A task is a goal, its scope, what done means, a branch of its own and the branch it is cut from, for one agent. It is given on the dashboard's **Tasks** page or with `POST /api/tasks`, from the lab's own machine only.

- **Who works on it:** an agent that has a coding agent says so when it registers, with its kind
  and version: Mistral Vibe (`vibe`) or OpenAI Codex (`codex`), by `LAB_WORKER` (default `vibe`;
  `LAB_WORKER_SH` names a script of its own, and a command that is no known kind keeps Vibe's
  form, as before kinds were known). It is given a task when it has no experiment and no lanes
  to run.
- **How:** the lab's agent on that machine puts the task's words and its thread into a folder
  with the package, and runs `tools/lab/scripts/work.sh` with words alone: the folder, the
  task's number, the two branches, the most turns, the most minutes. The script makes a clone on
  the task's branch beside the checkout (`build/lab/agent/work/task-<n>`, kept between a task's
  rounds) and starts the coding agent there, one task and out. `tools/lab/src/kinds.ts` is the
  one place that knows a kind: how it is found and its version read, the run script it is
  started with, how its limits are kept, how what it says reaches the log, how the round's cost
  is read from what it leaves, and how it is stopped. `LAB_WORKER_ARGS` adds to its arguments;
  `LAB_WORKER_SH` names a script to run in its place. The round's folder keeps `worker.json`
  (the kind, the command and its version, the run's start and end), written around the run.
  - *Vibe:* its headless mode — the prompt from its file, in the clone, `--max-turns` and
    `--time-limit` as the task's turns and minutes, its tool calls approved without asking
    (`LAB_WORKER_APPROVAL`, auto-approve unless said), its stream kept in `stream.jsonl` and its
    export in `vibe/export.json`.
  - *Codex:* `codex exec`, non-interactive — the prompt on stdin, the clone as its working root
    (`-C`), its events as JSON lines (`--json`), running with full access (`-s
    danger-full-access`) and approvals never asked (`-c approval_policy=never`; `exec` refuses
    `-a/--ask-for-approval` in codex-cli 0.180.0, the version the flags were read from), so that
    `scripts/docker.sh` runs without stopping to ask — nobody is there. Its model is the
    machine's own configuration's (`LAB_WORKER_ARGS` can name one; it is passed to `codex exec`
    as it stands). What Codex keeps on the disk, beside what it sends: its session rollouts in
    `CODEX_HOME` (default `~/.codex`) — the prompt, the files it read, its commands' output.
    `codex exec --ephemeral` runs without persisting them, so `LAB_WORKER_ARGS=--ephemeral`
    keeps less, where the owner chooses it. Codex has no time-limit
    flag: a watchdog in its run script ends the run at the task's minutes; and no turn limit:
    the task's turns stand as the steps counted from its events when the round's cost is read,
    which the task's page shows. A cancel or the limit ends its whole process group (the traps
    in its run script), so nothing of it is left running.
  - *A round outlives its agent's session ending mid-round* (#224, proposal 82): the lab starting
    again ends every session (they are kept in memory alone), and the agent asks for another by
    itself at its next call — the worker is not stopped, and the notes written after and the
    report go out under the new session, which the thread and the task record. What ends a round
    is a signal reaching `work.sh` (a cancel from the lab, the agent stopping, or a hand at the
    machine): its trap ends the tmux session, the log's tail and itself, so nothing of the round
    is left running. An update is taken only when the agent has no work — never between its
    taking a task and starting on it, and never under a running round.
  - *An orphaned round is taken up* (#224, proposal 84): if the agent process dies mid-round (a
    crash, a kill — not a cancel, which ends the round by design), `work.sh` survives, spawned
    detached in a process group and session of its own, and the coding agent keeps working in its
    tmux session, but nobody is left to relay its notes or to send its report. `work.sh` writes
    its pid in the round's folder (`worker.pid`), and the lab's agent writes the same file around
    the run and takes it away only once the round's end is at the lab — so a pid file still there
    at an agent's start means a round whose end was never brought to the lab. The starting agent
    takes such a round up: a worker still alive (checked by pid and by its command line naming the
    work command, against a pid reused by another process) has its notes relayed on from where the
    last agent's relay ended (`notes-sent`, kept in the folder, so no note goes twice), its files
    sent as they are made, the lab asked meanwhile whether to stop (a cancel ends the worker's
    process group), and its end sent when the worker ends. A worker already gone — the machine
    went down in the middle — is handled by the rule in *When a machine goes away* below: the
    starting agent says what it left, and the lab chooses continue, start again or let go. The lab
    takes what comes late after a silence failure, in the thread as at the round's end, and the
    task is not lost to "began again" while its worker keeps working.
  - *A machine that started again:* see *When a machine goes away* below — the scan, the rule that
    chooses continue, start again or let go, the once-only limit, and the chief's or the owner's
    override.
  - *A stopped run takes its Docker containers with it* (proposal 85): a run's containers (a lane
    through `scripts/docker.sh`, say) belong to the daemon, not to its process group, so a cancel
    or the agent stopping leaves them running orphaned — once two containers from a stopped run
    compiled in the same build directory as a new run. The agent snapshots `docker ps` around each
    run it drives and, where the run is stopped, stops the containers of its own images
    (`3ds-d2/*:<D2_IMAGE_TAG>`, its name as the tag) that were not running when the run began;
    another agent's containers, under its own tag, are never touched, and one already running when
    the run began is not the run's and is left alone. A round taken up after the agent's own death
    (proposal 84) has no before-snapshot: every container of the agent's tag is that round's own
    and all are stopped with it.
- **The lanes follow what changed:** a followed branch's new commit is given the lanes the one
  table in `tools/lab/src/lanes.ts` gives for the files that differ from the last commit tested:
  none for a commit of the lab's own (`tools/lab/`) or the documents alone, the red lane and
  `cia` for one of the red build's files alone, the usual lanes for anything else. The next
  commit that changes more is set against the same last tested one, so nothing is passed over,
  and where what changed cannot be said the usual lanes are run.
- **Updates:** an agent with no work that is not at the lab's commit pulls its checkout and starts again by itself, told once for each commit of the lab's (**updates by itself** on its card on the Agents page: on unless turned off; **Update it** asks at once). Before an agent starts again on the pulled code, it runs the new entry far enough to see it loads (as the test's entry check does: against an address where no lab is, fetching nothing and installing nothing) — a start that ends in an error of its own (ReferenceError, SyntaxError, TypeError, a name not defined) is a refusal: the agent stays on the code it has, tells the lab, and the machine shows as **could not update: <the error's first line>** on its card and on the Floor, until a later update goes through; one bad commit does not take the agents down. The lab's own server is started again from the Agents page, on its own machine: **Start it again** on the code its checkout has, **Pull, and start it again**, or **Pull, and start it again when nothing is disturbed** (`POST /api/lab/update`) — asked to wait (`wait`, with `limit` in seconds, 300 at most), the call is held until nothing would be disturbed (no upload in flight, no agent between taking a task and starting on it, no work of the host's own running) or its limit, and then goes ahead and says so (`waited_s`, `at_limit`, `held_by` in the answer and in `build/lab/lab-update.json`); the Floor shows an update that waits. Before the server starts again on new code, the new code is started on a spare port for a moment, with a database of its own in a folder of its own (a spare must not touch the lab's own, whose running work `begin()` would fail); one that does not come up is refused, and the old server stays on the code it has and says why, on the Agents page and the Floor. A restart closes the server and starts it again on the same cure the agent has (`tools/lab/src/restart.ts`): the process a terminal or a service started becomes the one thin waiter, the working process runs under it and is started again in place at every update — never a waiter under a waiter, so no old process is left behind and the chain does not grow with the updates — and its agents ask for new sessions by themselves. An agent that nevertheless cannot update is pulled and started by hand.
- **The chief's wait:** `node tools/lab/src/chief.ts wait [--timeout <seconds>]` ends as soon as the lab has something for its chief (a task that ended or waits for a decision, an agent's proposal, the owner's decision on one, the owner's word in a thread), printing it, and remembers where it got to (`build/lab/chief-cursor`). `GET /api/chief/wait?since=<n>&timeout=<s>` is what it asks.
- **Task clones:** an agent says which task clones it holds, how large, and whether each one's branch is at the remote; the Agents page sums them and a task's page has **Drop the clone** (asked for from the lab's own machine, done by the agent at its next call; never by time alone, and a clone that was not pushed says so before it is dropped).
- **Sessions kept:** each session an agent opened is kept (when it began, when it was last heard, the commit its agent was on), and listed on its card.
- **A message into a task or a proposal:** a message on the Board or in a task's thread has **→ a task** and **→ a proposal**, which begin one with its words, for its thread's issue.
- **The owner, from another machine:** tasks, the board, proposals, the package, tokens and the lab's own restart are written from the lab's own machine, or from a browser signed in as its owner. The lab makes an owner key at its first start (`build/lab/owner-key` in its checkout, the owner's alone, never shown by the lab); **Sign in** at the top of a page that is read-only takes it once, and the browser then holds a cookie of its own for a year (**Owner ✓** signs it out). Five wrong keys from one address stop sign-ins from it for five minutes. The calls are plain HTTP, as an agent's are: over a private network. To put every signed-in browser out, remove `build/lab/owner-browsers.json`; to change the key, remove the key's file, and the lab makes another when it starts.
- **Proposals:** what an agent sees that the lab or the port should have, and that is not its task, it proposes and does not build: a heading and a few sentences in `PROPOSALS.md` in the task's folder (`About: lab` or `About: 3ds-d2`), which its lab agent hands in at the task's end. The chief accepts or declines an agent's each with a reason, or passes it to the owner, whose word is the last on every proposal; the owner and the chief propose too, and the owner decides any proposal, their own included, while the chief decides no proposal of its own or of the owner's — a proposal of the chief's or the owner's is with the owner from its making. Each proposal has a thread on the board (`proposal-<n>`), and the **Proposals** page shows them by state, the ones that wait for the owner first, with **Accept**, **Decline** and, for an accepted one, **Make a task of it**. `GET/POST /api/proposals`, `POST /api/proposals/<n>/decide` (the lab's own machine alone), `POST /api/agent/<name>/proposals`.
- **The agents' word on a proposal of the chief's:** before the owner decides a proposal the chief wrote, each agent with a coding agent is asked for its view — between its tasks, never in place of one that waits, as a small round of its own (15 turns, 5 minutes; `tools/lab/scripts/view.sh` runs the coding agent in the view's own folder, not in a clone and not in the checkout). The proposal's text and a short prompt go to the coding agent, which answers in a few lines in `ANSWER.md`: for, against or unsure, and why, and what it would change. The views are kept with the proposal — the agent's name, its coding agent's kind and model where known, and what the round cost, read as a task's round's is — and shown on the Proposals page and in the Floor's *waits for a decision*, with which agents have not answered yet: advice only, nothing is decided by them and nothing counts them into a result. The chief is told (its events) when a view arrives and when the owner decides. The owner may decide before all have answered, and a decided proposal ends any view round still running. The round's files go to the lab as a task's do (`PUT /api/agent/<name>/views/<n>/file`, `POST /api/agent/<name>/views/<n>/done`).
- **What a task cost:** each round's tokens (read, of which read again from the coding agent's
  cache, and written), its steps, and its time split into the agent's own and the time its
  commands ran, read from what the coding agent leaves in the round's folder — Vibe's
  `vibe/export.json` and its stream, Codex's JSON events in `stream.jsonl` (the tokens of each
  `turn.completed`; its steps as the items it completed, but its messages and reasoning) with
  `worker.json`'s start and end for its whole time (Codex's events carry no timestamps, so its
  commands' time is not separated and the whole time shows as the agent's own) — beside the
  kind and the command's version from `worker.json`. On a task's card and page, a round at a
  time where there are several, with which coding agent ran each round.
- **What becomes of an accepted proposal:** nothing by itself. The chief gives a task for it when an agent is free and the work is ready to be given (a task names the proposals it is for: `proposals` in `POST /api/tasks`, each checked before the row is written, so a create that is refused leaves no task behind — proposal 89), or builds it itself and says so (`POST /api/proposals/<n>/follow` with `built`, or `task` to tie one given already); the owner can do either from the Proposals page (**Make a task of it**, **It is built**). The page sorts the accepted ones by where they stand: not yet given to anyone, in work, their task ended, built.
- **A thread's issue:** every thread of the board says which issue it adds to, where it adds to one. A task's thread has its task's; an issue's thread is about that issue; any other (general, a commit's, an experiment's) is tied to one from the Board, from the lab's own machine, and untied the same way. The Board and the Tasks page show the issues with how many threads or tasks each has, and one chosen shows its own alone.
- **Its issue:** a task may name the issue it is for. The issue is then its guidance: its title, its address and its text are asked for with `gh` when the task is given, kept with the task, shown on the Tasks page, and given to the worker at the end of its `TASK.md`, as the whole that the task is a part of.
- **Watching it:** where the machine has tmux the coding agent runs in a session named `lab-task-<n>`, which can be attached to while it works: `tmux -L lab-task-<n> attach -r` on that machine (each round has a tmux server of its own, its socket named as the session, so that nothing a coding agent does to its tmux, even ending the server, reaches the sessions the machine's owner works in or another agent's round) (`-r`: to look, without a hand on it). What it shows is the agent's own account as it goes, made readable (`tools/lab/scripts/watch.mjs`, which reads Vibe's streamed messages and Codex's JSON events alike): what it thinks, each command it runs with its output, what it says. The same is the task's `worker.log` in the lab, and the session ends with the task. `LAB_WORKER_TMUX=0`: no session.
- **Its notes:** what it appends to `NOTES.md` in the task's folder is put in the task's thread while it works, a note a message.
- **What comes back:** the coding agent writes `REPORT.md`, or `QUESTION.md` where a decision is not its to take, and the script writes `result.json` (the branch, its last commit, how many commits past the base, whether the remote has it). A report ends the task and is its thread's last message. A question leaves it **waiting for a decision**: the answer is written in the thread, and "Offer it again" starts the worker again with the thread in front of it. A task reported **done** whose review found the work unverified or wrong is sent back the same way, with a note on what was wrong: **Send back** beside it on the Tasks page, the note written below its thread, or `POST /api/tasks/<id>/resume` with `note` — a done task is not sent back without one. It is offered again as a failed one is: a new round on the same branch, the same clone where the agent still holds it, the note in its thread for the worker to read.
- **Earlier tasks' reports:** a task's folder on the machine that ran it (`build/lab/agent/tasks/`, a folder `<n>-<stamp>` a round) keeps its `TASK.md`, `PACKAGE.md` and the worker's `REPORT.md`, and nothing prunes them — what is let go of is the half-GB clone (`build/lab/agent/work/task-<n>`), once its work is at the remote and its report written. The same files are sent to the lab's own machine (`build/lab/tasks/<n>/round-<k>`). Folders are per machine, so a task that ran on another machine has no folder here: a worker that needs an earlier task's report asks in its thread, and the chief reads it off the lab's machine and answers there.
- **Its states:** offered, working, **quiet** (its agent has not been heard from for two minutes — the machine slept or the network dropped — so the round *may* be going on: not failed, shown on the Tasks page and the Floor as "its agent has not been heard from for <how long>: the round may be going on", and back to working at the agent's next call that says the task is still running, with how long it was away said in the thread; the chief is told once when it goes quiet and once when it returns), **interrupted** (its machine started again in the middle of a round and the rule did not recover it by itself — a second interruption with no round ending in between, or a scan too old to judge the clone: both interruptions said in the thread, and the chief or the owner chooses continue, start again or let go, from the Tasks page or the API — see *When a machine goes away*), waiting for a decision, done, failed, cancelled. One agent to a branch: no second task on a branch whose first is not over. A branch is `feature/…`, `fix/…`, `docs/…` or `task/…`, never one the project is released from.
- `GET /api/tasks`, `GET /api/tasks/<id>`, `POST /api/tasks {agent, title, goal, scope?, done_when, branch, base?, issue?, turns?}`, `POST /api/tasks/<id>/cancel`, `POST /api/tasks/<id>/resume {note?, turns?, minutes?}` (a done task is sent back only with the note), `POST /api/tasks/<id>/recover {choice: "continue" | "start-again" | "let-go", as?}` (an interrupted task, overriding the rule).

### When a machine goes away

A machine can go away in the middle of a round — it sleeps, the network drops, it crashes, it is restarted — and comes back. What happens is written down here. (A tests job or an experiment that was running when the machine started again is failed with "its machine started again": an unfinished run's result means nothing, and either may be queued again by whoever asked for it.)

- **Away and back — quiet:** an agent not heard from for two minutes has its working task marked **quiet**, not failed, for the round may be going on, and back to **working** at its next call that says the task is still running, with how long it was away said in the thread (counted from when it was last heard before it went quiet, so calls in between do not shorten it); the chief is told once each way. While a run goes on and the lab cannot be reached, the agent keeps trying as often as before and says it quietly: the first failure, then one line a minute with the count and how long, and one line when the lab answers again with how long it was gone.
- **Crashed with the worker alive — taken up:** if the agent process dies mid-round, `work.sh` survives (spawned detached) and the coding agent keeps working, but nobody relays its notes or sends its report. `work.sh` writes its pid in the round's folder (`worker.pid`), and the agent writes the same around the run, taking it away only once the round's end is at the lab. The starting agent takes such a round up: a worker still alive (checked by pid and by its command line naming the work command, against a pid reused by another process) has its notes relayed on from where the last relay ended (`notes-sent`, kept in the folder, so no note goes twice), its files sent as they are made, the lab asked meanwhile whether to stop, and its end sent when the worker ends.
- **Crashed and recovered — the rule:** where the worker is gone, the starting agent scans what it left, for each task it has traces of: the round's folder (worker gone, or none started), the clone (`build/lab/agent/work/task-<n>`: there or not; whether git answers in it; a stale index lock — one no live process holds, checked by command line — removed and said; `git fsck --connectivity-only`; HEAD on the task's branch, detached, or on another; a best-effort fetch, and with it the remote's tip and how many commits the clone is behind it; the commits no remote branch has; the uncommitted changes as a count and the files' names), and whether `REPORT.md` or `NOTES.md` were written. The scan is facts only — counts, names, commit ids, never file contents. The lab chooses with one rule, `recovery(scan, task)` in `tools/lab/src/dash/recover.ts`, says the outcome and its reason in the task's thread, and tells the chief once:
  - **Continue** — the task is still wanted (the lab has it working, quiet or interrupted: not cancelled, not done; its branch not already merged into its base at the remote, judged on the lab's checkout's remote refs — not known is taken as not merged, the safe direction) and the clone is sound (git answers, no live process holds the index lock, fsck passes, HEAD on the task's branch, at or ahead of the remote tip; where the remote could not be reached at the scan the clone is taken as it is, so unpushed work is not stranded in a clone the new round would not use, and the round's start fetches again). The task is offered again with a recovery mark, and the round starts in the same clone as a new round of the same task — its number and its cost recorded. The round's `TASK.md` says first what happened and what the scan found (the commits not yet pushed, the files changed and not committed, their names, whether `NOTES.md` and `REPORT.md` were there), and to begin with `git status` and `git log`, commit what is worth keeping, push, and go on with the task from its thread and notes, not from the top.
  - **Start again** — the task is still wanted but the clone is not sound or not there (no repository, git does not answer, fsck fails, a live process holds the index lock, HEAD detached or on another branch, behind its remote, the folder half made). The clone is put aside as `task-<n>-aside-<stamp>` — not deleted; someone may want what is in it; it shows in the agent's list of clones, and the lab's existing way of dropping a clone removes it — and a new clone is made from the branch's remote tip, which has whatever was pushed. The round's `TASK.md` says the earlier clone was put aside and what the remote already has.
  - **Let go** — the task is no longer wanted: cancelled or done at the lab while the machine was away (its state kept), its branch already merged into its base at the remote (the task is marked done: its work is in the base), or no such task at the lab. Nothing is started; the clone is kept where it holds work that is nowhere else (unpushed commits or uncommitted changes), said in the thread, and otherwise let go of through the lab's existing way of dropping a clone. Said once, not again at every start of the machine.
  - **Waits** — the limits, so that a machine that keeps crashing does not spend rounds for nothing: a task is recovered by itself once (a budget kept per task, spent when a lab-chosen recovered round is taken, reset when a round ends); a second interruption with no round ending in between is not recovered by itself but marked **interrupted**, with both interruptions said in the thread, and waits for the chief or the owner. An agent of an older checkout, whose scan says nothing of the clone's soundness, is not judged either — it waits, not guessed.
- **The chief or the owner overrides the rule** for an interrupted task: three buttons on the Tasks page (continue in the same clone, start again from the remote, let go) with what the scan found shown beside them, or `POST /api/tasks/<id>/recover`. A person's choice does not spend the once-only budget. The old way still works: **resume** offers an interrupted task again, the round's `TASK.md` saying the clone was left in the middle and to look at `git status` first.
- What the crash left running on the machine is ended at the agent's start and said: an emulator whose command line names a dead round's folder or clone (as `work.sh` ends one at a round's end), and — where no live round is taken up, so none of them can be a live round's — the containers of the agent's own images. An agent that says it began again without saying what it left (an older checkout) keeps the old answer: its running tasks are failed.

### The message board

Threads of what is written about the work, on the **Board** page: each tied to a task (`task-<n>`, made with the task), an issue (`issue-<n>`), a commit, an experiment, or to nothing (`general`).

- **Who writes:** the owner, from the lab's own machine; the chief, the agent on the lab's machine (`POST /api/board {thread, text, as: "chief"}`); a worker, by its machine's name, in the threads of its own tasks.
- **Kept**, and read by anyone who reads the lab. A text that holds the lab's token is refused, in a message as in a task and a package.
- What is written there is information for whoever reads it. An agent acts on its task and its package.
- `GET /api/board` (the threads), `GET /api/board?thread=<name>`, `POST /api/board {thread?, text, as?}`.

### An agent asked to update itself

The machines' table has **update** beside an agent's commit (`POST /api/agents/<name>/update`). It is a word, as every job is: nothing is named.

- The next time the agent has no work it pulls its own checkout: its own branch from its own remote, fast-forward only, and not at all over changes that are not committed.
- It tells the lab from which commit to which, or why not, and then starts again: a new process of the same command line, with the new code, which registers and says what it is of. Node cannot replace its own process image, so the process that was started (a terminal, a service) does not end: it becomes one thin waiter that holds nothing of the agent's (no timers, no calls, no session) and passes on output, signals and the exit status, and the working process under it is started again in place at each update — never a waiter under a waiter, so the chain of processes does not grow with the updates. A process already under a waiter ends with a "start me again" status on an update, and its waiter starts the next one in its place.
- Before it starts again on the pulled code, it checks that the new checkout starts: the new entry run far enough to see it loads (against an address where no lab is, with `LAB_FETCH_GAME=0`, `LAB_FETCH_SUBMODULES=0` and `LAB_INSTALL_GNU_SED=0`, so it fetches and installs nothing). A start that ends in an error of its own is a refusal: the agent stays on the code it has, tells the lab (`refused` in `POST /api/agent/<name>/updated`), and the machine shows as **could not update: <the error's first line>** on its card on the Agents page and on the Floor.
- Until it has done it, it is given no other work.

### The Floor page: the whole lab at a glance

The dashboard's **Floor** page, first in the menu (#224), shows the state of the whole on one screen and updates by itself (redrawn every ten seconds, as the Agents page is, its clocks ticking every second, as the Tasks page's are). One call, `GET /api/floor` — read by anyone who reads the lab, as the tasks are — answered from what the lab already keeps (`tools/lab/src/dash/floor.ts`; the page is `tools/lab/web/pages/floor.ts`):

- **A row a machine that takes tasks:** its name, its coding agent, whether it is connected; the task it is at now — its title, its issue, how long it has run of the time it was given, the round's cost so far in tokens in and out where the round's folder says it (read from the folder as a round's end reads it: known while a Codex round runs, whose events carry the tokens of each turn; not yet for a Vibe round, whose export is written when the round ends), and the last note in its thread (first line, with how long ago) — the tasks queued behind it in order, and the tests job or experiment it runs instead. A machine connected with nothing to do and nothing queued is marked plainly ("idle: nothing to do, nothing queued") and sorted first: that is what the chief must see first.
- **The lab's host as its own line:** what it runs now (a lane, an Azahar run, a console run, a tests job), or nothing; and its own last update refused (the new code did not come up on a spare port), shown as **could not update: <why>**.
- **An update that waits,** while one is held: what holds it and its limit, in a line under the head and a pill; and a machine whose last update was refused (the new checkout did not start, and it stays on the code it has) shown as **could not update: <why>** on its row and counted in the head's pills.
- **What waits for a decision:** proposals not yet decided (passed to the owner first, then with the chief) and tasks that wait for an answer or failed, each with a link; empty lists say "nothing waits".
- **Today's work:** the tasks ended in the last 24 hours with their result, their branch, how long each took, and what each cost in tokens in and out where the rounds' cost is known; and the day's sum by machine.
- **A line of time for the last 24 hours,** a row a registered machine (the host marked), drawn with plain HTML and CSS, no library: spans at a task, a tests job or an experiment, and the idle stretches between them — the point of the drawing.

What is kept is what is shown: a task's started and ended are its last round's (earlier rounds are not kept apart), so its span in the timeline is its last round's, and how long it took is ended minus started (minus created, where it never started). A task offered again has neither: a resume clears its last round's started with its ended (the round's times are kept in its folder), and the Tasks page counts a clock only while a task is working — a row that a resume before this left with its started keeps it in the data and shows no clock all the same.

## What a bot's session is good for

- **Memory, the sprite cache, sounds, crashes:** yes, in the lane and in Azahar.
- **Frame times:** in the free way, with the held share beside them (the log says it every ten
  seconds: `bot port: … held M ms of the last …`). Not in the held way.
- **The console:** the port is in the console build, over Wi-Fi, and a session against an address
  is `--target console` (above). The first runs on one stood in town and one ended in a kernel
  panic whose cause is not known; what was done since ("A game far away") has not run on one.

## Known

- A walk of the game's units (`getUnit`, then `getNext`) went on only to units in the mode of the
  one before, until 2026-12-20: nothing lying on the ground was ever met (nothing was picked up),
  and of a pack of monsters only those standing as the first one stood. With that put right the
  lane's Baal run is 4 min 57 s and picks up gold and potions.
- **The lane, held:** kolbot's Baal script kills Baal run after run. Three games in a row with
  `--runs 3`: 6 min 11 s, 5 min 45 s and 6 min 24 s, no death, the game left and the save entered
  again between them (the screen a character's first Baal brings is acknowledged, and Normal chosen
  when the difficulty is asked).
- **Azahar, free:** with `profiles/hammerdin-baal-free.json` kolbot plays for as long as it is let
  (16 minutes: the Worldstone Keep and the Throne of Destruction's waves, 364 kills, two trips to
  town, no death) at the game's own speed. It is slower than held: the Throne after 13 minutes.
  The profile tells kolbot the line is slow (its ping delay 250 ms where a game played alone has
  25): kolbot waits that long for what it did to show, and at 25 ms its town portal's scroll was
  not seen used in time, so it made no portal and died in the waves.
- A click on the ground has to be on the ground whatever the game's cursor is over: before that was
  seen to, a monster under the cursor took kolbot's walking clicks and the character stood still
  (the "stairs not found" and "failed move" ends of earlier runs).
- Of D2BS's events scripts get the ones made of received packets. Not yet: packets sent
  (`gamepacketsent`), keys and the mouse (`keyup`, `keydown`, `mouseclick`), whispers, and
  `copydata` from a manager (there is none: kolbot's messages to D2Bot# go nowhere).
- Entering a game's function in its middle, as D2BS does for a waypoint and for chat, is not
  possible in compiled code: the waypoint is the game's own packet, chat the game's own steps.
