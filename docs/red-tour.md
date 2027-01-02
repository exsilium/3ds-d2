# The red build beyond Act I: a tour of the five acts, measured

Issue #206, task 127. Every scripted run of the red build before this one stayed in Act I
with a new character; task 125 reached the waypoint panel once from the DuringCh5Mid save
and found a three-minute pause at an act change (fixed on this branch by patch
0021-preset-automap). This page is the tour that looks at the rest the same way: for each
act, from that save, arrive in its town by waypoint, get into an outdoor level, stay and move
there two minutes fighting, and come back to town — on the red build and, as the reference
column, on the AOT CIA with the same save and inputs. Act I walks out through the gate (the
Rogue Encampment to the Blood Moor); acts II-V take the waypoint to an outdoor level the save
has (the task allows it), because the pad script's `leave` cannot walk the towns' gates — its
target is the closest point of the next level's coordinate rectangle, not the exit tile, and
in Lut Gholein that point lies inside the town (the stalled attempt is kept in the findings).
It measures and reports; it fixes nothing.

## How the tour runs

- The save is the lab's DuringCh5Mid fixture (mid Act V, Normal); nothing of it is committed
  and the character is named nowhere here. Each run starts from a fresh copy of it, so every
  act's run begins in Harrogath with the same character state.
- Red runs: `tools/redivivus/ctr-run.sh <cap> tour<N>-ctr` (the ELF, in Azahar on one of the
  lab's machines), with the scripts `tools/redivivus/scripts/tour<N>-ctr.{txt,autoplay.txt,settings.txt}`.
  The `.txt` is the Win32Posix layer's script (it enters the game, as task 125's waypoint-ctr
  does, and quits at a fixed step — the layer reads its script once on a 3DS, patch 0003, so
  nothing can be appended during a run); the `.autoplay.txt` is the port's pad script (the
  tour); the `.settings.txt` is the run's settings (`sdmodel=0`, `padcontrols=1`, `maphelp=0`).
- AOT runs: `scripts/measure-smoothness.sh --cia <aot-cia> --save DuringCh5Mid --script
  tools/redivivus/scripts/tour<N>-aot.txt --seconds <n> --setting sdmodel=0 --setting
  padcontrols=1 --setting maphelp=0`, the same tour as one autoplay file (the AOT runner has
  no layer script), with the profiler's frame trace and sound options on (`profile
  frames,sound` in the script).
- Both builds read the same settings lines, so the columns compare like with like. Azahar is
  slower than the console per guest instruction, so its figures compare the builds with each
  other, not the console's own. The machine is shared: the load beside each run is noted in
  the run's `load.txt`.
- The waypoint panel interaction is task 125's proven one: a timed circle-pad walk to
  Harrogath's waypoint, `tapobject 429 ui20` (Harrogath's waypoint object class), then the
  act's tab (the panel's top row, y<30; x centres 32/96/160/224/288 for acts I-V) and row 0
  at (110,75) — the town waypoint, the first activated entry in every act. The panel opens on
  the act the player is in, so the same-act hops (town to outdoor level, and back) need no tab
  tap: `seek Waypoint` (it walks the hero to the waypoint and waits until within 8 subtiles)
  + `tapobject last ui20` (it re-taps the waypoint until the panel opens) + the row tap —
  row i sits at (110, 75+36i) inside its hit box, and every row in this save's panels is
  activated (drawn white; the current level's row is blue and untappable). The waypoint
  object's class differs per town (119 in the Rogue Encampment, 156 in Lut Gholein, 429 in
  Harrogath), which is why the return legs use `seek` + `tapobject last`, not a hardcoded
  class. Act V's run hops straight from Harrogath to the Frigid Highlands (the save has that
  waypoint; proven on this save by tests/m4/scripts/act5-siege.txt) and back.
- Pictures: the pad script's `shot` steps save the session's screenshot pair (the game's
  640x480 frame into the DCIM album, and the bottom screen as its own JPEG under
  `3ds/d2/screenshots/`, whose file name carries the wall time) plus the scripted run's
  `auto-NNN.bmp`. They are kept with the run's output, not committed: the character's name
  shows in the game's own UI.

## What the red log gives, and how each number is read

The red log's lines carry no timestamps, so each number says how it was read:

- **Time from the tap to the first frame in the new area.** The pad script logs each event
  with its script time (`autoplay 48500 tap 110 75`), and the first frame in a new area logs
  `red: area <level> reserved ... committed ... malloc ... KiB`. The area line follows the tap
  within one ~10 s frames window; that window's `red: frames:` line gives the longest frame
  gap in it. Where the travel stalls frames, that gap is the load; where it does not, the
  area line simply follows the tap and the gap bounds the wait. The AOT column reads the same
  moment exactly from its frame trace (`logs/frames.trc`).
- **Longest frame gap and where it fell**: the `red: frames:` line every ~10 s (`fps`, draw
  ms, longest gap), read per window against the pad script's events around it.
- **Frames per second standing and moving**: the same lines, segmented by the script's phases
  (a ~12 s standing phase after each arrival, then the two minutes of pushes).
- **Arena peak and free memory at the lowest**: `red: the game's memory: ... KiB reserved ...`
  at each new 8 MiB peak and the exit line (`red: ended; ... at most X KiB reserved and Y KiB
  committed of an arena of Z KiB`), plus `sprite cache: ... arena free N KiB` every 10 s for
  the lowest free.
- **Sprite cache evictions**: `sprite cache: <held> of <limit> KiB, <evicted> evicted, arena
  free N KiB` every 10 s, and `sprite cache limit ...` when the governor moves the limit.
- **The pool's held memory**: the red build has no hook into Fog's memory pool (parity row
  D5), so what the log gives is malloc beside the arena (`red: area ... malloc N KiB`,
  `red: peak sampled malloc beside arena N KiB` at exit) and the sound pool
  (`[rt] sound loads: ... the sounds held X of Y KiB at most`).
- **Sound**: the red build's own lines are `[rt] sound loads: ...` (loads for a play, median
  and longest, how many over 250 ms and 1 s, ahead of a play, and the sounds held). The
  `sondiag` lines (mix peaks, clipping) are the AOT build's profiler option; the red build
  has no sondiag line yet (parity row F3), which is itself a finding.
- **Faults, unmapped accesses, stall watcher lines, refusals**: `red: fault:`/`crash:` lines,
  unmapped-access lines in stderr.txt, and `red:` refusals (`red: no room in the arena ...`,
  `red: a read of Game.exe's ... not named in the red build yet`, ...). The stall watcher is
  an AOT-side worker; the red build has no stall watcher line yet (parity row D8).

## The table

One row per act and build; the red column is measured, the AOT column is not reached (see
below). "Tap → first frame" is the entry load's long frame gap and, for each hop, the
longest gap in the ~10 s frames window the area line fell in (the log lines carry no
timestamps; the window is the bound). fps are the `red: frames:` windows segmented by the
script's phases. Arena figures are KiB of the 55872 KiB arena.

| Act | Build | Route (how into the outdoor level) | Tap → first frame | Longest gap, where | fps standing / moving | Arena peak reserved; free min | Sprite cache peak; evictions | Sound | Faults / refusals |
|---|---|---|---|---|---|---|---|---|---|
| I | red | Rogue Encampment → Blood Moor, **walked out** through the gate (`leave 2`) and back | entry load 2499 ms (one window, fps 1.1); the waypoint travel's area line inside one window (gap 109 ms) — no stall | 281 ms walking out; 141–167 ms fighting | 23.1 standing / 8.6–12.2 fighting; 21–24 back in town | 45200 reserved, 43356 committed at exit; free min 10932 | 11386 of 16384; **0** | load medians ≤ 382 ms; held ≤ 3994 of 5120 | none |
| I | AOT | same, walked out | not reached — see below | | | | | | |
| II | red | Lut Gholein → Dry Hills, **waypoint** (panel row 2) and back | entry load 2431 ms; each of the three hops' area line inside one window (gaps 100–147 ms) — no stall | 183 ms idle in town after the tour (the refusal window) | 17.6–19.4 standing / 14.8–18.9 fighting; 20.3 back in town | 52172 reserved, 50212 committed at the return; free min 3764; then `no room in the arena for 320 KiB` | 16344 of 16384, governor shrank the limit to 4096; ~895 evicted | held ≤ 5119 of 5120; town load medians up to 1717 ms | arena refusal, fatal SFILE.CPP 4668 after the tour completed |
| II | AOT | same, waypoint | not reached — see below | | | | | | |
| III | red | Kurast Docks → Spider Forest, **waypoint** (panel row 1) and back; full loop PASS (11 checks) | entry load 2509 ms (one window, fps 1.1); each of the three hops' area line inside one window (gaps 91–108 ms) — no stall | 2509 ms at entry; 94–157 ms during the pushes; 966 ms in the final window (the crash below) | 18.1–18.8 standing in town / 15.1–19.9 fighting; 17.9–22.0 back in town | 52620 reserved, 50344 committed at exit (printed by the crash handler); area lines climb to 52108 at the return; free min 3636 | governor shrank the limit to 4096; 1746 evicted in total (up to 807 in one beat); working set 15252 | held ≤ 4989 of 5120; town load medians up to 1795 ms | no refusal line; **[HALT] line 1316, call site 0x117ee8** during the idle after the tour, before the scripted quit could fire — inside `SpriteCache::sLoadAndCacheDC6` by the ELF's own symbols; crash report written, the exit handlers closed the session (wall 325 s, not capped) |
| III | AOT | same | not reached — see below | | | | | | |
| IV | red | Pandemonium Fortress → City of the Damned, **waypoint** (panel row 1) and back; full loop PASS (11 checks), ended by its scripted quit (360011 ms), clean exit | entry load 2501 ms (one window, fps 1.2); hops' area lines inside one window each: 113 ms (fortress), 225 ms (the City), **1067 ms on the return hop** — the first hop over 1 s | 2501 ms at entry; 335–684 ms during the City pushes; 1067 ms on the return hop | 19.9 at arrival / 9.8–11.8 standing / **2.0–3.7 during the City pushes**; 19.7–25.7 back in the fortress | 50828 reserved, 48784 committed at exit; area lines to 50636 at the return; free min 5172 | filled to 16357 of 16384; governor trimmed the limit once to 15831; 384 evicted in total (max 83 in a beat) | held ≤ 5119 of 5120; load medians up to 1106 ms | none — clean quit, orderly exit |
| IV | AOT | same | not reached — see below | | | | | | |
| V | red | Harrogath → Frigid Highlands, **waypoint** (panel row 1) and back; full loop PASS (8 checks), ended by its scripted quit (360038 ms), clean exit | entry load 2439 ms (one window, fps 1.2); the way out's area line fell in the window with a **1340 ms** gap — the tour's biggest travel stall; the return hop's window gap 117 ms | 2439 ms at entry; 1340 ms on the way out; 195–223 ms during the pushes | 15.5 at arrival / 5.9–6.8 during the pushes; 17.0–18.6 back in Harrogath | 45260 reserved, 43168 committed at exit — the lowest peak of the tour; area lines 14208 → 20044 → 34892 → 45068; free min 10676 | never filled; **0** evicted | held ≤ 3564 of 5120; load medians up to 1283 ms | none — clean quit, orderly exit |
| V | AOT | same | not reached — see below | | | | | | |

Each act's run is its own fresh start of the game — a fresh process and a fresh copy of the
save, so every act's run begins in Harrogath with the same character state. One run cannot
hold more than one act's tour (acts II and III hit the arena wall during or after theirs),
so the five acts are five runs, not one session; the AOT rows are marked not reached for the
reason given below.

## Findings, ordered by how much a player would feel them

(All five acts measured on red. Each finding rests on the lines named; a cause is named
only where the lines show it.)

1. **The arena never gives memory back across area changes, and a session that changes area
   enough times fatal-exits.** In act II's run the reserved KiB climb at every area change and
   never come down: 14208 at boot, 20044 in Harrogath, 35020 on the waypoint travel, 37580 in
   Lut Gholein, 40524 in the Dry Hills, 52172 back in Lut Gholein — of the 55872 KiB arena
   (`red: area <n> reserved ...` lines, the run's game.log). After the tour completed, idle in
   town, a 320 KiB request failed — `red: no room in the arena for 320 KiB: 52044 KiB of its
   55872 KiB are reserved (50208 KiB committed)` — and the game fatal-exited (stderr.txt:
   `SFILE.CPP(4668) : error 8: Not enough memory resources`, "Press OK to terminate"); the run
   sat on the dialog until the cap ended it. The town-hopping probe died the same way at the
   third town (Kurast Docks): `no room in the arena for 128 KiB: 52112 KiB ... reserved`,
   `SCOMP.CPP(1147)`. Act III's run reached the same wall a different way: no refusal line,
   but `[HALT] line 1316, call site 0x117ee8` during the idle after the tour — inside
   `SpriteCache::sLoadAndCacheDC6` by the ELF's own symbols — at 52620 KiB peak reserved; the
   crash report was written and the port's exit handlers closed the session before the
   scripted quit could fire. Act IV's run stayed under the wall (50828 KiB peak reserved at
   its clean exit — its levels are smaller) but its area lines climb the same way
   (14208 → 20044 → 34316 → 36364 → 39116 → 50636). Each act reached from a fresh start
   works (the one-town-per-run probes, all PASS), so the wall is the cumulative area changes
   in one session, not any one act. Act V's run is the contrast that shows it: the fewest
   area changes of the tour (four area lines: boot, Harrogath, the Frigid Highlands, back),
   the lowest peak (45260 KiB reserved at a clean exit), free never below 10676 KiB, and
   zero sprite evictions. A player who waypoints between acts would crash in Act II-III;
   this is the decisive number for #206's "memory in play within the console's budget" row.
2. **Act IV's City of the Damned runs at 2-4 fps with half-second frame gaps.** During the
   two minutes of pushes there the `red: frames:` windows read fps 2.0-3.7 with the longest
   gap 335-684 ms (act IV's run, win09-win18); even standing after the arrival was 9.8-11.8
   fps, against 19.9 in the arrival window and 19.7-25.7 back in the fortress. Act V's
   Frigid Highlands fight was also slow (5.9-6.8 fps, gaps 195-223 ms), like act I's Blood
   Moor (8.6-12.2); the other outdoor levels ran 14-20 fps. A player would feel the City
   one immediately: that fight is a slideshow on the red build in Azahar. (Azahar is slower
   than the console per guest instruction; the AOT column is the reference once its runs
   complete.)
3. **The sprite cache fills mid-fight and the governor shrinks it, evicting hundreds of
   sprites.** In the Dry Hills fight the cache reached 16344 of 16384 KiB and the governor
   stepped its limit down 16384 → 14336 → 12288 → 10240 → 8192 → 6144 → 4096 KiB (`sprite
   cache limit ... (arena free ... working set 15543 KiB)` lines), 895 evictions in total,
   arena free bottoming at 3764 KiB; the sound pool filled to 5119 of 5120 KiB. The Spider
   Forest fight did the same, worse (limit to 4096 KiB, 1746 evictions in total, up to 807
   in one beat, working set 15252 KiB, free min 3636 KiB), and act III's ending halt sits
   inside the sprite loader itself (`SpriteCache::sLoadAndCacheDC6`). Act IV's City fight
   was milder (384 evictions, the limit trimmed once to 15831 KiB, free min 5172 KiB).
   Evicted sprites are re-loaded when next drawn, so a fight stutters and the stutter grows
   through the session.
4. **Entering the game from the save stalls frames for ~2.5 s.** The first frames window
   after the entry shows fps 1.1-1.2 with the longest gap 2499 ms (act I), 2431 ms (act II),
   2509 ms (act III) and 2501 ms (act IV) — the load into Harrogath. The AOT column gives
   the reference once its runs complete.
5. **Waypoint travels do not stall frames on the red build, with two exceptions over 1 s.**
   Nearly every hop's `red: area` line fell inside one ~10 s frames window whose longest gap
   was 91-225 ms (acts I-V); the load's cost shows in the read path and the `[rt] sound
   loads` lines instead. The two exceptions are both big levels: act IV's return hop out of
   the City of the Damned (window gap 1067 ms) and act V's way out to the Frigid Highlands
   (window gap 1340 ms — the tour's biggest travel stall). This is the contrast with task
   125's three-minute act-change pause, fixed on this branch by patch 0021-preset-automap.
6. **Outdoor frame rates on red in Azahar are low.** Blood Moor: 6.6 fps walking out, 8.6-12.2
   fighting; Dry Hills: 17.6-19.4 standing, 14.8-18.9 during the pushes; Spider Forest:
   15.1-19.9 during the pushes, 18.1-18.8 standing in Kurast Docks; Frigid Highlands: 5.9-6.8
   during the pushes; the City of the Damned is finding 2 above; towns 17-26 standing.
   Azahar is slower than the console per guest instruction, so these figures compare the
   builds with each other, not the console's own; the AOT column is the reference.
7. **Sound loads run late in town.** The `[rt] sound loads` lines in Lut Gholein show a median
   of 1717 ms for a play while the waypoint panel opens, in Kurast Docks 1795 ms, in act IV's
   run up to 1106 ms and in act V's up to 1283 ms, with loads over 1 s; outdoors the medians
   stay under ~400 ms. A player hears town sounds late. The pool itself filled to 5119 of
   5120 KiB in acts II and IV, and stayed low (3564 of 5120) in act V's shorter run.
8. **The red build has no sondiag lines and no stall watcher** (parity rows F3 and D8), so the
   sound gaps and clipping this tour asks for cannot be read on red the way the AOT build
   gives them; only the `[rt] sound loads` lines exist. The absence is itself a finding for
   #206's parity list.

## Pictures

Each run's pictures are kept with its output under `build/runs/tour<N>-red/` (not committed:
the character's name shows in the game's own UI). One pair per `shot` step: the game frame as
`dcim/100NIN03/HNI_NNNN.JPG` and the bottom screen as `shots/<wall-time>_bot.jpg`, mapped in
`shots/pairs.txt`; the scripted run's own kept frames are the `auto-NNN.bmp` beside them.

- Act I (`tour1-red`, HNI_0006–0010): the Rogue Encampment waypoint scene, and the Blood Moor
  walked into through the gate — "ENTERING THE BLOOD MOOR", the warp circle under the
  character, dirt, grass, the stone wall and a torch; palette and tiles correct, no black
  floor. The bottom screen's MAP tab shows the automap revealed round the camp gate after the
  pushes.
- Act II (`tour2-red`, HNI_0017–0021): Lut Gholein and the Dry Hills waypoint arrival — sand,
  rocks, the waypoint circle, an NPC nearby; correct. The bottom screen's automap is black
  except the character marker immediately after a waypoint arrival and fills in as the
  character moves (seen on red in acts II and III alike; the AOT column compares it once its
  runs complete).
- Act III (`tour3-red`, HNI_0022–0026): Kurast Docks — stone docks, the glowing waypoint,
  "KURAST DOCKS WAYPOINT" — and the Spider Forest — jungle canopy, trees, "SPIDER FOREST
  WAYPOINT"; both draw correctly. The bottom screen's MAP tab shows the jungle revealed round
  the waypoint after the pushes.
- Act IV (`tour4-red`, HNI_0027–0031): the Pandemonium Fortress — dark stone plaza, columns,
  burning braziers, "THE PANDEMONIUM FORTRESS WAYPOINT" — and the City of the Damned — dark
  cavern floor, red-lit burning walls, rubble, "CITY OF THE DAMNED WAYPOINT"; both draw
  correctly (the City is dark by its own look, not a palette fault).
- Act V (`tour5-red`, HNI_0032–0035): the Frigid Highlands — rocky highland ground, torches,
  the waypoint circle, "FRIGID HIGHLANDS WAYPOINT", an NPC nearby — and back in Harrogath
  ("HARROGATH WAYPOINT", the shrine, torches, NPCs); both draw correctly.

## What could not be reached, and why

- **The AOT reference column.** No AOT CIA exists on this machine — only the red one
  (installed on the card under its own title ID) — and the reference runs need
  `scripts/docker.sh package-cia dist/game` first: the full hardware pipeline (the Rust
  recompiler over Game.exe, the ARM compile, the link, the packaging), which this round did
  not start on the shared machine. The five AOT scripts
  (`tools/redivivus/scripts/tour<N>-aot.txt`) and their `measure-smoothness.sh` commands are
  ready in their headers; proposed in the task's thread as its own task.
- **The pool-release extra measurement** (the chief's round-2 ask). Not cheap: the pass
  exists only on `task/red-integrate-6`, whose patch series diverged before
  0021-preset-automap, so a tour built from that branch would re-introduce the three-minute
  act-change stalls task 125 fixed and confound the memory measurement; rebasing that patch
  stack onto this branch is patch work with `tests/patch-offsets/run.sh` to keep PASS, not a
  switch. Proposed in the task's thread as its own task.
- **Act II's exit-time peak line.** Its run fatal-exited on the arena refusal while idle
  after the tour and sat on the dialog until the cap; the peak marks and the area lines
  carry the numbers (52172 KiB reserved at the return), but the `red: ended` line is missing
  for act II. Acts I, IV and V exited cleanly by their scripted quit; act III's exit line
  was printed by the crash handler.
- **Walked walk-outs for acts II-V.** The pad script's `leave` cannot walk the towns' gates
  (its target is the closest point of the next level's coordinate rectangle, not the exit
  tile; the stalled attempt in Lut Gholein is kept in the round-1 run data), so acts II-V
  enter their outdoor level by waypoint, as the task allows. Only act I's Blood Moor was
  walked out through the gate.
- **Sound gaps and clipping (sondiag) on red, and the stall watcher on red.** The red build
  has neither line yet (parity rows F3 and D8); only the `[rt] sound loads` lines exist.
- **On-console figures.** Everything here is Azahar on one of the lab's machines, under the
  other agent's load (noted in each run's `load.txt`); the console's own numbers are not
  measured by this tour.
