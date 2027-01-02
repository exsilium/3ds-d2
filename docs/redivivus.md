# The game built from Redivivus' source

[Redivivus](https://github.com/jaenster/redivivus) (MIT, the Redivivus contributors) is Diablo II 1.14d's Game.exe recovered as C++ source that builds. It is the submodule `third_party/redivivus`, at a pinned commit and never changed. What this port changes in it is a series of patches in this repository, applied to a copy at build time (below); nothing else of it is kept here.

Where this is to lead (#197, #206): the game's code as a build of that source for the 3DS, with our own code where we change it, in place of the x86 recompiled to C ([aot.md](aot.md)). The recompiled build is the released one until a build from source runs on a console and is measured beside it.

This page is the steps that build and run that source for the 3DS's processor today, on Linux and under qemu, and what each one shows. The measurements made with them are on #206.

## The steps

All through `scripts/docker.sh`, in images of the repository's `Dockerfile` (`redivivus`, `redivivus-ctr`). Their output is under `build/redivivus/`.

| Step | What it does |
|---|---|
| `redivivus-bridge` | What this port changes in Game.exe, by Redivivus' function and file (#197, #206; [aot.md](aot.md)). Four files in `build/redivivus/`: `bridge.tsv` and `bridge.md` (the code changes — sites and natives — by function and file, with 'unmapped' and the gap's bounds where no map function covers an address, and each function named where a site's bytes cross several), `data_writes.tsv` (the port's writes to the game's data at fixed addresses, found by scanning `src/`), `ledger.tsv` (every fixed 1.14d address in `src/game`, `src/app`, `src/plugy`, with Redivivus' name where the maps have one) |
| `redivivus-arm32` | Redivivus' headless server (`d2host`) compiled and linked for ARMv6K, hard float, on Linux |
| `WHAT=game redivivus-arm32` | The whole game (`d2_modern`: the client too, on SDL3 and the software renderer) |
| `redivivus-arm32-run <game-dir>` | That build started under qemu with the game's files: the server for a while, or with `WHAT=game` the game by a script, its frames saved |
| `redivivus-ctr` | Every unit of the game compiled with the 3DS's own toolchain, nothing linked: what does not compile |

What chooses a build, for `redivivus-arm32` and its run alike:

- `CC=clang`: clang in place of the cross GCC. The build that plays (below).
- `OPT=-O2` or `-Os`: optimised. Redivivus builds with no optimisation.
- `DEBUG=1`: with debug records. Left out otherwise: one build of the whole game with them is several GB.
- For a run of the game: `SCRIPT=title`, `world` or `fps` (`tools/redivivus/scripts/`), `SECONDS_RUN`.

Each choice has a folder of its own: `build/redivivus/arm32-game-clang-O2/` holds `summary.txt` (what compiled, what did not, the sizes), `build.txt`, and after a run `run.txt` and `shots/`.

```
WHAT=game CC=clang OPT=-O2 scripts/docker.sh redivivus-arm32
WHAT=game CC=clang OPT=-O2 SCRIPT=world scripts/docker.sh redivivus-arm32-run dist/game
```

The second goes from the title screen through the class screen into a new game and saves frames of the Rogue Encampment. The game's files are mounted read-only for the run and copied nowhere.

## The source, and our patches on it

Redivivus knows x86, x86-64, ARM64 and PowerPC, on Windows, macOS and Linux. What it needs to know of a 32-bit ARM and of a 3DS is ours to add, as patches:

- **`tools/redivivus/source.sh`** copies the submodule at its pin into `build/redivivus/src` and applies `tools/redivivus/patches/*.patch` there, in their names' order. Every step builds from that copy. It is made again only when the pin or a patch changes.
- **A patch is written** by editing the copy and taking `tools/redivivus/source.sh diff`, saved as `patches/NNNN-what.patch`. `source.sh fresh` makes the copy anew (edits in it are lost). For an incremental change on top of the patches already applied, `tools/redivivus/source.sh diff --since NNNN` diffs the copy against the state after patch NNNN (the pin with the patches up to and including it applied, in a tree under `build/` removed after), so the patch written from it applies at offset 0.
- **Why patches and not a branch of our own of it:** upstream moves fast, and a fork would be forever catching up; and we keep what we change, not the whole of it. Nothing outside these steps depends on the submodule: without it the recompiled build is the game.
- **`0001-32-bit-arm.patch`**: a 32-bit ARM by name (it takes the 32-bit x86's branch wherever a branch is about layout, and `D2_ARCH_ARM32` says where the processor matters), the 32-bit time where the C library's is 64 bits, and the end of a 32-bit address space in the layer's memory.

The files that build it:

- **`arm32-linux.cmake`**, the toolchain file. Redivivus' Linux build stops at a processor's name it does not know and reads the accepted one nowhere else: the name given is `aarch64`, and the compiler says the target.
- **`cc-skip.sh`**, a compiler launcher, with three lists beside it:
  - `skip-units.txt`: units compiled as empty. Two of the OpenGL renderer, which is left out but which the build compiles before the rest (a `va_list` taken for a `char*`).
  - `gcc-units.txt`: units compiled by GCC in a clang build. None now.
  - `noinline-units.txt`: units not inlined in an optimised clang build. D2Game defines three functions `inline` in a header and calls them from units that do not read it.
- **SDL3** is built in the image for 32-bit ARM as a static library with its dummy video and audio: a frame is drawn to memory, and Redivivus' own scripted run (`D2_POSIX_SCRIPT`) saves the ones a script asks for.

### The build cache (task 82)

A full `redivivus-ctr` build compiles ~540 units at roughly 15 seconds each. Three cases made every run cost that, and two are mended:

- **A second build of the same checkout, nothing changed.** `source.sh` sees the pin and patches unchanged (the `.source-stamp`) and leaves the copy alone; `ctr-build.sh` writes its generated headers only where their content changed and clears the CMake cache only where the flags changed. Ninja then finds nothing to do: the second build compiles no unit.
- **A patch added or changed.** `source.sh` used to remove the copy and make it again from scratch, so every file got a new time and ninja compiled all ~540 units though a patch touched two. The copy is now extracted beside the old and synced over it: a file is copied only where its content differs, and what the new tree does not have is removed. Unchanged files keep their old time, and ninja compiles what the patch really touched.
- **A new clone** (every task of the lab's starts in one). Nothing is there, so everything compiles — unless the compiled objects are kept beside the checkout and keyed by what goes into them. **ccache** (in the `redivivus-ctr` image since task 82) does this: `cc-skip.sh`, the compiler launcher, routes every compiler call through it where `CCACHE_DIR` is set, exec'ing it so ccache sees the real compiler binary as its first argument and hashes it with the flags and the preprocessed source. `ctr-build.sh` sets `CCACHE_NODIRECT=1` — the preprocessor mode, which hashes the preprocessed source and cannot give a stale object where the direct mode's manifest can miss a conditionally-included header. `scripts/docker.sh redivivus-ctr` binds the cache folder at `/ccache`. **Where the cache is:** by default `build/ccache` of the checkout the command runs in, so a person's second build there finds the first's objects. The lab's agent sets `D2_CCACHE_DIR` for everything it starts to a folder under its own checkout's `build/` (`tools/lab/src/agent/main.ts`), so every task clone it starts shares one cache and two agents on a machine each have their own. `D2_CCACHE_DIR` overrides the folder anywhere. A host folder, not a Docker named volume: the container runs as the host user, and a named volume is root's. **Size:** 65 MB after four full builds (ccache's own report, of its 5 GB limit). **To clear it:** remove the folder (`rm -rf build/ccache`, or the folder `D2_CCACHE_DIR` names); the next build starts cold.

## What is known of 32-bit ARM

- **The game's code compiles for it**: all 538 units of the whole game, with the two above set aside.
- **Unaligned floats.** The game's records are packed as the original's are, a float in one can sit at any address, and the source reads it through a plain pointer. x86 and arm64 load that as it is; a 32-bit ARM's VFP load faults. The GCC build stops there, in the sound's positions, on entering a game. clang's `-fmax-type-align=1` takes every pointer as one that may be unaligned, and that build plays. GCC has no such switch.
- **The 32-bit time.** Three units pass a 32-bit time's address where the C library's `time()` is 64 bits, as the 3DS's is: put right by the first patch.

## What a 3DS build needs

From `redivivus-ctr` (devkitARM, newlib, libctru, devkitPro's `3DS.cmake`):

- **SDL3's own 3DS port builds as it is** with the toolchain image.
- **Redivivus' layer under the game (Win32Posix), with newlib and libctru.** All 538 units compile with devkitARM (2026-12-27; nothing is linked yet); what it took:
  - **`patches/0002-newlib.patch`**: newlib's `uint32_t` is `unsigned long` and its `int32_t` is `long`, so the layer's own `u_int` and its second pair of `InterlockedIncrement` for `long` are newlib's and the first pair already; newlib's `<sys/types.h>` brings its `fd_set` to every unit, so Winsock's takes the name the layer's own prelude gives it (`Win32Posix_fd_set`) everywhere; the byte-order calls are the layer's own; the time zone by newlib's names.
  - **`tools/redivivus/ctr-compat/`**, ours and not a patch: the headers a 3DS has not (`sys/mman.h`, `dlfcn.h`, `sys/vfs.h`, `sys/uio.h`), read after the toolchain's own, and `compat.c` behind them (the game's `VirtualAlloc` as zeroed, page-aligned heap memory; no library opened at run time; `statfs` by `statvfs`; `writev` a piece at a time).
  - `ctype.h` read first in every unit (glibc brings `isspace` and the like to units that never ask; newlib does not).
  - **`patches/0003-ctr-layer.patch`**, the layer's own code where a 3DS is another kind of system: libctru's sockets have fewer names than a BSD's (those the mapping reads are given numbers no call answers to, so an option of them is refused as unknown) and no `recvmsg` (`recvfrom`, which cannot say a datagram was longer than the buffer); the two file-time constants newlib keeps behind a POSIX level; no signal handler installed, a 3DS program being sent none.
  - More headers of ours in `ctr-compat`: `sys/sysinfo.h` (the application's memory region, by libctru), `execinfo.h` (no backtrace), `sys/utsname.h`, `sys/ucontext.h`.
- **It links** (2026-12-27): `diablo2.elf`, 5.2 MB of code, 0.3 MB of data, 3.3 MB of zeroed memory, with nothing left undefined. What the link took:
  - `ctr-compat/compat.c` linked in (`ctr-project.cmake`), and more in it: a 3DS program is one process with no users and no children (`getuid`, `getpwuid`, `waitpid`, `posix_spawn`, `pause`), `pread` and `pwrite` by a seek and back, `getpagesize`, `futimens`.
  - No `libdl`.
  - `-fkeep-inline-functions` with a section a function and the link dropping what nothing reaches: the source defines some functions `inline` in one unit and calls them from others, which GCC emits nowhere otherwise.
  - One function named by its symbol in the source, whose name newlib's `unsigned long` spells otherwise (in `0002-newlib.patch`).
- **The relocatable `.3dsx`** needs every pointer relocation on a four-byte boundary. Patch 0014 gives five in-memory tables natural alignment on the 3DS (chat commands, beta screens, NPC speech, NPC menu options and control tabs). The old ELF had 114 unaligned relocations in those tables. The build reports the ELF link and `3dsxtool` separately in `link-summary.txt` and fails if either fails. Azahar runs the ELF and the CIA uses the fixed-address link.
- **It starts in Azahar** (2026-12-27; `tools/redivivus/ctr-run.sh [seconds] [script]` gives the ELF to the project's Azahar and brings back what it printed and the frames its scripted run kept, to `build/redivivus/ctr/run/`). The game's own start runs: it finds the game's files, makes its folders, writes its log ("Diablo II running under Linux", 96 MB of memory, the application's path) and says it is starting its software video drivers. **It runs its menus** (2026-12-28): the scripted run (`tools/redivivus/scripts/title-ctr.txt`) keeps three frames, 800×600, and ends by the game's own quit with nothing faulted: the title, the main menu with its buttons' text, and, after a click on "Single Player", the seven classes round the fire with the Barbarian's lines over them. To there the game reserved 20 MiB of its arena at the most and committed 18, and malloc had 22 MiB in use beside it. **It enters the game** (2026-12-28, `scripts/world.txt`): a Barbarian is named and made, and the frames kept are of the Rogue Encampment with the hero in it and Warriv's greeting over them; the run ends by the game's own quit, the character saved. To there: 32 MiB reserved at the most, 30 committed, of an arena of 58. **It loads and saves a character** (`scripts/load-ctr.txt`, six runs of six): the AOT build's level 36 Paladin is in the list, is entered in Act 3 with its mercenary, walks, and is saved when the game is left by its menu; 35 MiB reserved at the most. What starting took, in `ctr-compat/compat.c` unless said:
  - a name to be started under (`argv[0]`: a 3DS program given to an emulator, or a CIA, has no arguments at all, and the game reads its own name);
  - where things are, as the variables the layer reads on any other system (`D2_MPQ_DIR`, `D2_INSTALL_DIR`, `HOME`): the game's files where the AOT build reads them (`/3ds/3ds-d2/game`), the red build's own beside them (`/3ds/3ds-d2/red`);
  - what it prints kept in files there (`log.txt`, `err.txt`), there being no terminal;
  - paths from the card's root, with no `sdmc:` before them, and `getcwd` answering so (wrapped at the link): the layer knows no devices, puts a `/` before what it is given and takes a colon for a Windows drive's, and newlib's `mkdir` reads outside its table of devices for a device it does not know (wrapped too: such a path is refused and said in the log).
  - **a megabyte of stack for the main thread** (`__stacksize__`): libctru gives 32 KiB, the game was written for Windows' megabyte, and past a 3DS stack's end nothing is mapped, so what is written there is lost.
  - **the game's `VirtualAlloc` as one piece of memory**, the arena. The layer reserves address space (`mmap` with no access), commits pages of it (`mprotect`), and the game makes hundreds of 64 KiB reservations of which it uses little. All of it is one block taken from the C library's heap at the first reservation: a reservation is a run of its pages on a 64 KiB boundary, and committing only notes the page and zeroes it. What the game reserves has to fit, and costs its whole size. The cheaper way was tried first and is why the game's heaps came apart: a page given memory when it was committed, by the kernel's own call at the page's address (`svcControlMemory`). Pages given memory by calls of their own are neighbours in address and not in memory, and **Azahar reads and writes a word that lies across two pages in the memory under the first and whatever follows it there**, so the half of such a word that belonged to the next page went to some other page. Storm's `Decrypt` takes whole words from odd addresses when it unpacks an archive, which is where it showed: a heap's first word changed with no write to its address. (Found by compiling Storm with a call at every function's start and end, `-finstrument-functions`, and looking at the word in each: `RED_UNITS` and `RED_UNIT_FLAGS` in `tools/redivivus/cc-skip.sh` compile chosen units with other flags. Azahar's debugger does not see such a write.) The arena's borders are checked when it is taken, each with a word stored across it, and said in the log if one is not read back. The AOT build keeps the game's memory the same way, for the console's own reason: its kernel maps nothing at an address a program names.
  - **the heap sized to what the program was given**: `compat.c` has the start-up step libctru leaves to a program (`__system_allocateHeaps`): 8 MiB of linear heap, 2 MiB left with the system, the rest the C library's heap, of which 48 MiB are malloc's and the rest the arena (58 MiB of the 124 an ELF has in Azahar).
  - **condition variables that lose no wake-up.** libctru's keeps a count of its waiters in the variable; a waiter whose time runs out puts one back, and can put back another thread's (it was not yet asleep when a wake-up cleared the count, slept all the same, and timed out later). The count then says nobody waits and the next wake-up wakes nobody. The layer waits for everything on one variable, the game's archive thread looks at it four times a second, and the main thread waits on it without limit for each read: the game stopped so while it loaded its fonts. The four calls under `pthread_cond_*` and `std::condition_variable` are replaced at the link (`--wrap`) by ones where the variable counts wake-ups and a waiter sleeps only while the count is what it read under the lock.
  - **a file read at one place by one thread at a time**: newlib has no `pread`, so it is a seek, a read and a seek back, which another thread's read must not come between; one lock is held over these and the layer's `read`, `write` and `lseek` (wrapped at the link).
  - **the free space on the card said as just under 4 GiB at the most** (`statfs` in `compat.c`): the game multiplies free clusters by their size in 32 bits before it makes a character, so free space of a whole number of 4 GiB reads as none ("not enough room on your Hard Disk"), and Azahar's card has exactly 8 GiB free.
  - **the memory at an address, asked of the kernel** (`0003`, with `RedHostRegion` in `compat.c`, by `svcQueryMemory`): the layer's `VirtualQuery` and `IsBadCodePtr` read `/proc/self/maps` on Linux, which a 3DS has not, so every pointer was "bad" and the game halted when it checked its quests' functions on entering a game.
  - nothing printed while the arena's lock is held (the C library's own locks are taken to print, and a thread holding one of them may be waiting for the arena).
  - **a turn given away is a tenth of a millisecond asleep** (`sched_yield`, which the layer's `Sleep(0)` is; wrapped at the link). The game fades its sounds and loops "while one is playing, `Sleep(0)`", and a 3DS gives a yielded turn to threads of the same priority alone: SDL's sound thread, of a lower one, never ran, the sound never ended, and the game stood in that loop after a click in its menus, about one run in three. Found by a fault made on purpose after a time (a thread of our own, for the test only) with Azahar's debugger attached, which then shows every thread. The game's own threads are also made at the priority of the thread that makes them (libctru makes them at the lowest).
  - **the port's one save folder and one log.** The characters are the AOT build's folder's (`sdmc:/3ds/3ds-d2/save/Diablo II/Save`; `D2_SAVE_DIR`, read by `FOG_GetSavePath` in `0003`): a character of either build is there for the other. What the game prints goes to `sdmc:/3ds/3ds-d2/logs/game.log` (and `stderr.txt`), begun and ended by the AOT build's own lines (`session: start <time> build <id>-red version <v>`, `session: closed`), so a red session that does not end in order is found by the AOT build at its next start and offered as a report. The red build's other files (its registry, `D2.ini`, a scripted run's frames) are in `sdmc:/3ds/3ds-d2/red`. The start-up step that says all this runs before the game's own constructors, which read it.
  - **`patches/0004-font-character.patch`**: the font code passed a 16-bit character to its glyph lookup by reading four bytes where the character was (`*(const int*)&tChar`), and on 32-bit ARM the called function takes the upper half as the caller left it: every character was "not Latin-1" and drew as the font's first glyph. The character itself is passed.
  - no text input started when the window is shown (`0003`): on a 3DS that is the system's keyboard, which takes the console until it is answered.
- **A CIA of it** (2026-12-28): `scripts/docker.sh redivivus-ctr-cia` packs the ELF as a title of its own beside the AOT build's: the one the Box86 build had until v0.6.0 (unique id 0xD2D3E; the AOT build's is 0xD2D3D), named "Diablo II LoD 1.14d on the n3DS (RED)", to `dist/cia/3ds-d2-red-<version>-<id>.cia`, 3.2 MB, with the drawn icon and banner and nothing of the game in it. It asks for the New 3DS's 124 MB mode, which needs no restart of the console. `tools/redivivus/ctr-run.sh <seconds> <script> <cia>` installs it in Azahar and starts it as a console does: the new-game run passes from the CIA as it does from the ELF. **It has not been on a console.**
- **What is on the screens** (2026-12-28; `RED_SCREENS=<seconds> tools/redivivus/ctr-run.sh ...` writes the two screens' frame buffers from inside the program and makes pictures of them): the game's 800×600 picture is on the top screen, made 320×240 with a bar either side, and the bottom screen is black. A touch is a place on the whole picture (the layer takes a finger's place as a share of the window), so the bottom screen is touched blind for now. Real touches and buttons have not been tried: every input so far was a script's.
- **A character file it wrote** has the right length and checksum, and differs from the one it loaded in the checksum, the time and one byte of the quests' part.
- **The frame handed to the port** (2026-12-29, `patches/0005-port-seams.patch`): Redivivus' video driver gives its finished frame, 8 bits a pixel with its palette, to `RedPresent` in `compat.c` before SDL would make 32 bits of it, upload it, scale it and convert it again. `RedPresent` drew it on the top screen itself at first; it is where the app's own presentation takes the frame now (below). The game's frame counter in Azahar went from 4 to 8 with it (the first figure a new Barbarian in the camp, the second a level 36 Paladin at Kurast's docks, so the scenes are not the same).
- **The port's input into the game, and its turn in the game's pump** (2026-12-29; `tools/redivivus/ctr-compat/include/red_core.h` is the seam's whole list). `red_input_mouse_move`, `red_input_button`, `red_input_key`, `red_input_char` and `red_set_key` (`ctr-compat/red_input.cpp`, compiled with the game since it reads the layer's own header) are to the red build what `rt::input_*` is to the AOT build: a mouse event goes to Redivivus' layer as SDL would report it, a key is queued as its Windows message with the key's state set. `RedPump` is called from the layer's message pump (`0005`) and runs what the port registers (`red_set_pump`): where the controls are sampled and HOME is looked after. Checked with input from a file (`<script>.input.txt` beside a script, read by `red_input.cpp`): `load-input-ctr` enters the character, walks, opens the menu with Escape and saves and exits, every click and key through these calls.
- **The port's own controls, bottom screen and game readers compile into the red build as they are** (2026-12-29). Their objects in the AOT build were looked at for what they ask of the runtime: `controls.cpp`, `osk.cpp`, `menu_nav.cpp`, `second_screen.cpp`, `auto_target.cpp`, `autoplay.cpp`, `d2_state.cpp`, `d2_units.cpp`, `d2_menus.cpp`, `d2_walk.cpp` and `item_pick.cpp` reach the game through thirteen functions in all (`rt::input_*`, `rt::guest_read`, `rt::guest_call`, `rt::logf`, `rt::now_us`, and four of `src/game`). `src/red/red_rt.cpp` answers those for the game compiled from source: input by the seam above; a read of the game's memory as it is where the address is a pointer the game holds, and by a table where it is a variable's address in Game.exe (`src/red/red_globals.*`: where the source's own variable of that name is; empty until `docs/red-accessors.md` is made, so the readers say "not in a game" for now); a call of a game function by a table too, with the two registers a fastcall takes from a stand-in for the AOT build's CPU type (`src/red/include/runtime/cpu.h`). They are a library of the red build (`redivivus_ctr_port`).
- **The port's reader reads the game compiled from source** (2026-12-29). `src/red/red_globals.txt` pairs a variable's address in Game.exe with its name in Redivivus (from `docs/red-accessors.md`, the list of all 59 addresses the controls' units use; 17 variables are in so far). `ctr-build.sh` looks the names up in the linked game (`nm`; a file's own `static` variables are found too), writes the table and links again; the table's size does not change, so nothing moves, which the build checks. `src/red/red_app.cpp` is the port's side of the game's pump: for now it asks `game::read_game_state()` (the AOT build's own `d2_state.cpp`) four times a second and logs a change. In the `load-input-ctr` run it says: known, in the menus; in a game once the character is entered; panels open when Escape brings the game's menu; in the menus again after save and exit.
- **The app's own presentation draws the red build's frames** (2026-12-29). The presentation was moved out of `src/app/ctr_game.cpp` into a unit that knows nothing of the guest (`src/app/ctr_present.cpp`, 900 lines: the staging of a frame, the scalers, the render thread on the third core, the frame's pacing; the AOT build's lanes pass before and after, and what it asks of the app around it is a list of callbacks). `src/red/red_present.cpp` gives it the frame `RedPresent` receives, with those callbacks answered by nothing yet (the bottom screen's view, screenshots, the 3D mode's depth tags). The top screen then has the game stretched over its 400×240 as the AOT build has it, drawn on core 2. The presentation's own count in Azahar: about 25 frames a second in the menus and 9 to 10 in Kurast's docks.
- **The port's controls and bottom screen run on the red build** (2026-12-29; `src/red/red_app.cpp`). From the game's pump the pad is read and given to the port's own `Controls` and `SecondScreen` (the AOT build's units), which move the cursor, press the buttons and keys, and draw the bottom screen's tabs through the presentation's hooks; the port's `Autoplay` stands in for the pad where there is an `autoplay.txt`, as in the AOT build. This is the short form of what `ctr_game.cpp`'s `poll()` and `apply_pad()` do, until that code stands in a unit both builds use: no 4 ms pad history, on-screen keyboard, item picker, map places, settings file or auto-target's world yet. Three things the controls needed from it, each found by a script that did nothing: the frame's size told at every frame (they count frames by it), their per-pump call, and a clock that starts with the first pump (an autoplay script's times are on it). `pad-ctr` (the autoplay script beside it) passes its 7 checks: the menus by taps, then in the game the bottom screen's tabs by touch, a walk with the circle pad, and the game's menu opened and closed with START. The variables' table has 34 rows and eleven of the game's functions the port calls (`src/red/red_calls.cpp`).
- **The app's own input unit drives the red build** (2026-12-29). The pad's sampling, the controls' turn, the on-screen keyboard's pump and autoplay's stepping were moved out of `src/app/ctr_game.cpp` into `src/app/ctr_input.cpp` (the AOT build's lanes pass before and after: pad, controls, aim, menu, frames, the three m4 runs, the CIA), and `src/red/red_app.cpp` now hands that unit the red build's objects in place of its own short form: the 4 ms pad history on another core, the keyboard's pump, the item picker, the auto-target with the game's world (`game_aim_world`) and the menus' navigation (`game_menu_world`) come with it. `pad-ctr` passes its 7 checks so. What the unit asks of the app is answered with nothing yet for HOME and the settings' save, screenshots, an item's description for PANEL and ZOOM, the map's places and the notices.
- **The INFO tab's figures** (2026-12-29): the game's time, the frames a second with the worst gap, the draw's time and core, the arena's reserved and committed memory, malloc's. Seen on the bottom screen's picture (`RED_SCREENS`, which now writes the bottom buffer the port drew last, the screen having two). The game's own video settings are seeded as the AOT build's app seeds them (640×480 in play, simple lights and shadows, no perspective): about 11 to 13 frames a second in Kurast's docks in Azahar.
- **The bottom screen's map** (2026-12-29; `docs/red-parity.md` row B4). The port's automap (`src/game/automap.cpp`: the map's cells drawn by the port from the game's own data, the units' marks taken from the game's own pass over a corner of its frame) is one file for both cores, with nothing of either in it. What differs is beside it: how the game's memory is read (`game/automap_mem.h`: the AOT build's in `src/game`, the red build's in `src/red/include`, which its build finds first), and how the game's UI pass comes to the capture (`src/game/automap_aot.cpp`: the stub and the unit filter written into Game.exe's slack, moved there as they were; `src/red/red_automap.cpp`: two calls from Redivivus' source, `RedAutomapPass` at the UI pass's automap block and `RedAutomapSkipUnit` at the top of the units' marker, in `0005`). Six more rows of the table and four of the game's functions answer its reads and calls. The MAP tab's picture in Azahar shows the town's map with its NPCs' names and the player's cross.
- **Speed: 25 frames a second in the game in Azahar, the game's own limit, as the AOT build** (2026-12-29; `docs/red-speed.md`). The 9 to 13 measured until then were the scripted runs' own doing: the layer reads its test script again every 200 ms, and on a 3DS every look at the card is a wait, which took two thirds of the game's thread. Found by timing the main thread's parts directly, after a profile by function instrumentation had pointed at the DCC decoder (millions of calls of small functions, each charged its hooks). The re-read is left out on a 3DS (`0003`). Also from this: the game is told the machine has 64 MiB, as the AOT build's app tells its game, so it takes its smallest sprite caches; and `RED_PROF=1` with `RED_UNITS` builds a profile by function where one is wanted (off in a normal build).
- **Cinematics, by the port's own player** (2026-12-29; `docs/red-parity.md` rows E1 and F2). `src/game/cinematics.cpp` (the session: the port's Bink decoder, the frames to the presentation, the sound to its sink, the skip) is one file for both cores; the AOT build's natives behind Game.exe's video entries are `src/game/cinematics_aot.cpp`, moved there as they were, and the red build's way in is `src/red/red_cinematics.cpp`: Redivivus' video driver calls `RedPlayVideo` where it would open a video with Bink (`0005`). `src/red/red_rt.cpp` answers what the player asks of the runtime: where its frames and sound go, a game file's path on the card by the game's name for it, the next key or click for the skip. The video's sound sink is a file of its own for both (`src/app/ctr_video_audio.cpp`, out of `ctr_audio.cpp`). In Azahar the two opening videos play to their end, 367 and 184 frames with none dropped and the sound opened, and a click skips one; the scripted runs skip them with right clicks.
- **The app's shell: settings, the bottom view, the INFO figures** (2026-12-30; `docs/red-parity.md` rows A2, A6, B1). The red build's own stand-ins for these in `src/red/red_app.cpp` are gone: it compiles `src/app/ctr_settings.cpp`, `ctr_bottom.cpp` and `ctr_stats.cpp`, the units the AOT build's `ctr_game.cpp` was divided into, and hands them its objects. `settings.txt` is one file for both builds. A cinematic's open and close, which ended the bottom screen's video panel from `ctr_game.cpp`, moved into the bottom unit (`bottom::video_event`) for both cores: without it the red build's bottom screen stayed on the video panel in play. A scripted run now starts from its own settings (`<script>.settings.txt`) and the card's are put back after; pad-ctr starts with `maphelp=1`, finds the help up, puts it away and its `settings-after.txt` has `maphelp=0`: 8 checks, 0 failed.
- **The session: the log, reports, HOME, the crash handler, screenshots** (2026-12-30; rows A3, A4, A7, A9, B7). `src/red/red_main.cpp` wraps the game's `main` (`--wrap=main`) with the start and end the AOT build's `main` has, from the same unit (`src/app/ctr_session.cpp`, with `ctr_writer.cpp`, `ctr_screenshot.cpp`, `ctr_report.cpp`, `ctr_tls.cpp` and `src/game/report.cpp`): folders, the session's set-up, the log opened with its lines, the screens and the console for the start, a report waiting offered, then the game; at the game's exit the log closed. The layer's own opening of the log (`compat.c`) is gone, and what it has to say at the start and end is said through two calls once the log is there. Standard output is the bottom console before the game, as the app's units expect, and the log while the game runs (a device of the red build's own in front of the console's). The reports' unit is told the build's name (`-red`), version and address by a header `ctr-build.sh` writes; zlib is a copy of the toolchain's with two tables renamed, which the game's own zlib inside Storm also leaves with plain names; the TLS module is packed into the red CIA. Seen in Azahar: every script closes its session as before; a run ended at 45 s was kept at the next start as `reports/<time>-<build>-red`, reason "did not end normally", and the top screen showed the problem-reports list with it to send; pad-ctr's `shot` saved a 640×480 picture of the game in play into the Camera album with the bottom screen. A fault made on purpose (`RED_FAULT=<seconds>` to `ctr-run.sh`, which writes `red/fault.txt` on the card; `compat.c` reads it at the start and makes a thread of the port's own that sleeps that long and then writes to the unmapped IO page at `0x50000000`, inline assembly so the store is one instruction): seen in Azahar, the thread starts and fires and the game stops producing log output at the fault, but no `crash:` lines and no `red: fault:` lines reach the log — Azahar does not deliver the data abort to the handler `threadOnException` registers, so the kept report's reason is "did not end normally" and not "crashed (CPU exception)". Whether the handler runs on a console, where Luma3DS delivers the exception, is not shown. Not shown: a report sent, HOME pressed. `tools/redivivus/ctr-run.sh` puts the last run's log and the card's reports aside for a run (`RED_KEEP_SESSION=1` leaves them, to show the above).
- **Network play: the port's own sockets, one code for both builds** (2026-12-30; `docs/red-parity.md` rows I1 and I4, `docs/red-network.md`). The AOT build's Winsock (`src/runtime/rt_shims_net.cpp`) was divided: everything the port adds (the socket table, the host's own client joined inside the process, the hello beside the game's port, local wireless as a carrier, the count of live sockets) is now `src/runtime/rt_net_core.cpp`, which knows nothing of the guest and waits through a call its core gives it; the AOT glue only reads the guest's arguments and writes results back. The AOT lanes are the same before and after (`test link`, `test net` on Box86 and on the compiled code, `NET_LINK=1`, the play lane's 35 checks), with the two games' socket traces identical. The red build compiles the same core: patch 0010 hands each of the layer's socket calls on the 3DS (`Win32Posix/SocketsBsd.cpp`) to `src/red/red_net.cpp`, which passes it on with a Winsock address read or written and the layer's select entries turned into the core's sets; the wait inside a call is a sleep. The socket service is brought up at the first socket, as in the AOT build. Seen in Azahar (`net-host-ctr`, `nettrace=1`): the TCP/IP menu shows the machine's address, Host Game listens on 4000, `connect 104 -> inside this process (108)`, the character stands in the camp, the game is left by its menu and the sockets closed; the session's hold says sleep and HOME are off for the game and back after. Not shown: a second player joining, local wireless (the UDS carrier `src/app/ctr_uds.cpp` is not the red build's yet), the hello's rows applied.
- **Network play: a join shown both ways, and the hello's rows in a unit both builds use** (2026-12-30; `docs/red-parity.md` rows I1 and I3, `docs/red-network.md`). Shown in Azahar (task 41): the red build joined the AOT lane's hosted game (`net-join-ctr`, the walk of tests/m4/scripts/net-join.txt — Other Multiplayer, TCP/IP Game, Join Game, the address, a new character), both characters in the camp in a picture from each side, the host's game naming the joiner on its leave; and the red build hosting (`net-host-stand-ctr`) was joined by the lane's second game through host.docker.internal (`NET_ADDR`) — Azahar lets a connection in from the machine, Docker Desktop's backend forwarding it to the Mac's loopback where Azahar holds the listener. The hello and the GAMEPLAY rows moved out of `ctr_game.cpp` into `src/app/ctr_netplay.cpp`, a unit of the app that knows nothing of the guest (the hello said from the rows when hosting, the host's read when joined and its rows applied, the big stash's refusal, the wireless want), compiled into both builds, each glue handing it its objects as ctr_settings.cpp's are. The red host now serves its hello — the lane's joiner read `3ds-d2 1 play=-` (the row set empty) where before it read an empty line — and the host's log carries the unit's own `gameplay options:` line. The AOT lanes pass before and after the move (`test net` plain and with `NET_LINK=1`, the play lane's 35 checks, the CIA). Not shown: a hello carrying rows, local wireless (row I2), two consoles.
- **The top screen's modes in one place** (2026-12-30). A review of the integration found the 3D work had copied into the red glue what follows the OPTIONS page's wide and 3D rows (the console's model, the two 2DS checks, the modes into the presentation's options, the lines in the log), and the copies had drifted. It is one unit now, `src/app/ctr_top_screen.cpp`, with the AOT build's behaviour as it was; each core gives it only how it takes the depth tags. stereo-ctr on a fresh fixture: 5 checks, 0 failed, the mode off, wide and on again with the AOT build's own lines.
- **Local wireless: the carrier comes up on the red build** (2026-12-31; row I2). `src/app/ctr_uds.cpp` is compiled into the red build and enabled from its glue as the AOT build's app does, its choice of a game nearby on the bottom screen's notices. In Azahar, with the GAMEPLAY row on (`net-wireless-host-ctr`, `wireless=1`): "net: the game's sockets are streams over local wireless", "wireless: hosting a network on channel 11, this console is node 1", and the hosted game entered; with the row off (`net-wireless-off-ctr`) the same walk goes over TCP/IP and closes its session. Not shown: a second console joining over it.
- **A read that starts in mapped memory and runs past its end gives what is there** (2026-12-31; task 78, proposal 126; the lane checks it on every run since task 80, proposal 127). `src/red/red_rt.cpp`'s `guest_read` refused a read whole when any of its bytes lay outside mapped memory, which hit PlugY's mod-file check: `mod_file_native` (`src/plugy/extras.cpp`, unchanged) reads 63 bytes of a file name through `c.read()`, and on the red build that pointer is the build's own string in .rodata — a string near a segment's end is shorter than 63 bytes, so the read ran past the segment into a gap, was refused, and the name came back empty, silently, for whichever files the link put last. The reader answers such a read now: `readable_prefix`, beside `readable_for_red` and by the same `svcQueryMemory` walk, counts the bytes from the address that are mapped and readable, stopping at the first that is not; the read returns those bytes and zeroes for the rest, and succeeds. A read that starts in memory that is not there is refused and logged as before, and writes are unchanged (`red_cpu_write` and `Cpu::hostptr` keep the whole-range check). Shown in Azahar with the case made on purpose (`RED_READPAST=1` to `ctr-run.sh`, which writes `red/readpast.txt` on the card as `RED_FAULT` writes `fault.txt`; `red_readpast_start` in `src/red/red_rt.cpp`, called from `red_start_say` once the log is open, finds a mapped region whose next page is not mapped, writes a known byte at its last byte and puts it back at once, and reads 63 bytes from there through `red_cpu_read`): before the change, on the region `00783000-00b3d000` ending at a gap, both 63-byte reads (from its last byte `00b3cfff`, and from `00b3cff8` with "READPAST" written there) were refused with the buffer zeroed; after it, the first returned `a5` and 62 zeroes and succeeded, the second returned "READPAST" and zeroes, and a control read from the gap at `00b3d000` was refused as before. `extras-ctr` on a fixture card closes its session with every extras hook run and no "not named" line; the mod-file hook's own log line on a fixture card (`g2-store`, `bigstash-ctr`): "plugy: plugy\tradestash.dc6 is opened from beside the saves", the name read whole through the 63-byte read. The red lane (`tools/redivivus/ctr-lane.sh`) runs the self-test on every pass (RED_READPAST=1 on its title-ctr run) and fails when a 63-byte read comes back REFUSED or the control read from the gap comes back ANSWERED — a link layout that broke the rule fails the lane with the line that shows it.
- The unaligned floats, with a toolchain that is GCC.



### Sound and archive reads on red (#206)

The session loads settings before the first Storm call. `0015-read-path.patch` connects the sound table, load accounting, eviction check and scan to `sound_defer.cpp`. The table and counters are in `red_globals.txt`. The worker marks the start of a read under Storm's lock and clears the flag before its callback. The shared Storm natives decide whether a caller queues, set deadlines and supply Fog's rate. The settings are `sounddefer`, `soundprotect`, `soundkib`, `stormdirect`, `soundfirst` and `stormrate` (KiB/s, 0 restores 256).

The two file layers share the archive ranges, sprite store, background queue and SD delay in `src/runtime/rt_read_core.cpp`. On red, Win32Posix registers read-only MPQs and checks each read against both stores. A synchronous hit advances the descriptor, an overlapped hit leaves its offset alone. The worker uses its own descriptors and a 1 MiB ring. The game thread names reads at SFile, scans nearby tiles and polls monster requests at presentation. Its wait figures cover its own timed MPQ reads only. They omit waits on Storm's thread and locks.

Use `port=-tiles`, `spritesahead=0`, `spritekeep=0`, `spriteheaders=0`, `classahead=0` and `drawmiss=0` to turn those measures off. Red keeps headers in `red-sprite-headers.bin` under the port's folder, keyed to the archives' signature as the AOT build takes it (`src/app/ctr_archives.h`: the .mpq files' sizes and their names' lengths). In Azahar `sdmodel=7000,170,0` models 7 ms plus 170 µs per KiB without jitter. `sdmodel=0` uses emulator timing alone. The delay stays off on hardware.

### Escape, scripted exit and stereo on red (#206)

The Escape menu headers and rows live inside the linked image. The two
mapped globals still point at whichever table the game selected. For the
shared menu reader, red_rt supplies addresses 00fe0000 and 00ff0000 and
resolves them against those live pointers, limiting reads to the first
eight header bytes and the current count of 0x550-byte rows. On a fresh
test card, run `tools/redivivus/ctr-run.sh 180 escape-ctr`. With aimtrace
enabled its log gives the actual blocks at each menu change. Look for
DOWN from row 2 of 3, then UP from row 4 of 5 and DOWN from row 3 of 5.
The two ui9 checks alone only say Escape stayed open.

`tools/redivivus/ctr-run.sh 95 quit-ctr` asks the title window to close.
Patch 0013 traces message dispatch, the application loop and sound
teardown in `stderr.txt`. The game sound thread joins before the driver
closes. SDL then joins its playback thread, which can still be waiting
for a completed buffer. The red build gives that wait a 50 ms timeout
so SDL checks shutdown again. Both title quit and `load-input-ctr` after
save-and-exit reached `red: sound: driver released` and the session
handler. Check `session: closed` in `game.log`.

For the 3D options row, both eye captures and the D2Uni draw hooks, see
[the red stereo map](red-3d.md). The bottom-touch lane's R+SELECT
shortcut uses `skillpad=0` on red.

### Sprite budget and area changes (#206)

On a fresh portable card with the game installed, run
`scripts/docker.sh redivivus-ctr` then
`tools/redivivus/ctr-run.sh 330 memory-ctr`. The script makes Tester.
It assumes a southeast bridge. Check for three successful autoplay
checks, six changes between areas 1 and 2, and a closed session. A
different map or a blocked walk can miss a crossing. The [memory
ledger](memory-budget.md#red-in-the-124-mb-mode-206) gives the control.

Patch 0016 sets the cache budget at creation, including video mode
changes. Red reports 64 MiB to the game and uses the shared 16 MiB
floor in place of its 24 MiB request in play. The measurement setting
`spritemb=1` through `spritemb=64` overrides that starting size.
Remove the script's `spritemb=2` line to exercise the default.

Every ten seconds of presentation the game thread takes the cache
limit, bytes held and removals under the cache lock. The shared
`SpriteGovernor` uses unreserved arena bytes as its free space, with
the 6 MiB reserve and 4 MiB minimum from the port. The 48 MiB kept
outside the arena cannot satisfy a reservation. Free slots within Fog
blocks are invisible here. Red has no separate spare or rescue signal.

In Azahar the 2 MiB run reached 1942 KiB held and 168 evictions with
32564 KiB free in the arena. The governor raised the limit to 10240 KiB.
The walk then crossed into Blood Moor and back three times, passed all
three checks and closed normally. Peaks in KiB were 34384 reserved,
32388 committed and 32842 sampled malloc. This exercised growth.
The walk never forced a cut under arena pressure.

Patch 0019 attaches the monster and player mode pacing (docs/red-parity.md
row D6). The shared `monster_pace.cpp` and `player_modes.cpp` compile
unchanged; their natives are served through the red_native seam. The hooks
are in Gfx.cpp: `RedMonsterMode` in `sPrecacheMonsterModeSprites` before
the `sAsyncLoadMonsterSprites` call (the AOT site at 0x46ff31), `RedPlayerModes`
replacing the `sUpdateNearbyUnitGfx` call in `ProcessGameGfxLists` (the AOT
site at 0x470377), and the walk interval as `RedMonsterPaceInterval` (100 ms
with `monsterpace=` on, the game's 600 off; the AOT site at 0x47036b). The
PlayerModes native's `guest_call` targets (0x470070 `sUpdateNearbyUnitGfx`,
0x46fb60 `AsyncLoadUnitSprites`) are reached through extern "C" wrappers in
the patch and `stash_call` cases in `red_calls.cpp`, since both targets are
static in Gfx.cpp and take arguments in EAX/EBX rather than ECX/EDX. The
knobs are `monsterpace=` (0 off) and `playermodes=` (0 off, 1 the game's
eight modes, 2 fourteen). Shown in Azahar on a fixture card (pacing-on-ctr
and pacing-off-ctr, both from the memory-ctr walk): with the knobs on, the
log carries the install lines and "[rt] monster pace: 22 modes asked for,
22 let through, 489 calls left for later, 98 not paced" plus player-modes
heartbeat lines; with them off, "monster pace: off" and every call "not
paced", and no player-modes lines. Save hashes are identical across the
on/off runs. The memory-ctr walk did not reach the Blood Moor in this run
(autoplay "expect level2" FAILED — the map seed varies); monster mode
requests still came from monster-class units near the camp.

### The memory pool's sites on red (#206, row D5, tasks 99, 100 and 104)

Row D5 of [the parity list](red-parity.md) names three measures the AOT build attaches to the
game's memory pool (`src/game/d2_memory.cpp`, sites in Fog/Memory.cpp): **block size**, **block
rescue** and **release**. What each does on the AOT build, and whether the same thing exists on
red:

- **Block size** (`set_pool_block_size`): the AOT build rewrites the data dword at `0x409fa8`
  that the pool system's block-sizing code reads, so blocks for units of 1 KiB and more are
  128 KiB (`kCtrPoolBlock`) instead of the game's 512 KiB. Smaller blocks fit in a fragmented
  pool and go empty (thus releasable) more often. **Applies differently.** On red the same
  constant (`0x80000`) sits in `InitPoolSystem`'s source (Fog/Memory.cpp): the AOT build patches
  a dword the compiled code reads, the red build patches the source. Attached through patch
  0021 and `src/red/red_memory.cpp`, with a `poolblock=` settings knob.
- **Block rescue** (`pool_block_alloc`, `heap_rescue`): when the pool system's VirtualAlloc
  fails for a new block, the AOT build has the sprite cache let go of little-used sprites and
  retries, then tries the large-block zone, before the game's fatal exit. **Does not apply as
  it is.** The rescue reads the sprite cache at Game.exe addresses (`0x89db60`, its entry lists
  at `+0x14`/`+0x1c`, the let-go call at `0x5ff4a0`); on red the cache is `gSpriteCacheMemory`
  in SpriteCache.cpp, reached only through source hooks. A rescue would be a new hook into the
  cache's eviction logic, not an attachment of the existing measure.
- **Release** (`install_pool_release`, `request_pool_release`): the game gives empty pool blocks
  back only when a game is joined or left; the AOT build adds a stub in front of pool allocation
  that frees them on demand, checking every lock is free first (the game's own release takes the
  manager's lock before each class's, allocation the reverse — taking them would deadlock).
  **Attached as the try-lock variant** (task 104, proposal 155, patch 0023): Redivivus'
  `InitMemoryManagers` (Fog/Memory.cpp) already does the release and the game calls it on join
  and leave, but calling it from the port's thread with blocking enters hits the same lock
  ordering inversion. The patch adds `TryEnterCriticalSection` to the layer (KernelThreads.cpp,
  a `pthread_mutex_trylock` on the section's recursive mutex) and `RedPoolRelease`, a pass over
  every manager that takes the manager's lock and then each class's lock only where it is free
  at that moment, unlinks and frees the empty blocks exactly as `InitMemoryManagers` does, and
  leaves what it cannot take for the next pass. Called from the red glue's 10 s beat behind a
  `poolrelease=` knob (0 off, the default — see the verdict below).

Of the three, **block size** and **release** are attached: block size outright (task 99),
release as the try-lock pass behind its knob (task 104, below); block rescue does not apply as
it is.

**Attached and shown** (task 99, patch 0021-pool-block-size.patch, `src/red/red_memory.cpp`,
`poolblock=` knob, default 128 KiB as the AOT build's `kCtrPoolBlock`). The patch asks
`RedPoolBlockSize(0x80000, nBlockSize)` in `InitPoolSystem` for the block size of each class
whose units are 1 KiB and more; the glue returns the knob's size, clamped to at least one unit
(the AOT build's rule: without the clamp a 256 KiB unit would get a zero-sized block and
`VirtualAlloc` would fail — found by a run that HALTed at `sAllocPoolBlock`). `RedPoolSay`,
defined in the patch for the `D2PoolManagerStrc` type, logs each manager's classes at setup.
Shown on a fixture card (`ctr-run.sh --fixture <game-dir> memory-ctr`): world PASS, memory-ctr
LAYOUT (the walk missed on that seed — the script is layout-marked, not a failure of the
measure; session closed, quit seen). The red log carries, for both the Global and the Client
Pool System: `pool blocks: 128 KiB (the game's own: 512 KiB)` for classes 6-13 (units 1 KiB to
128 KiB), `pool blocks: 128 KiB raised to one unit (256 KiB)` then `pool blocks: 256 KiB` for
class 14 (256 KiB units), and the per-class lines (`red: pool class 6: unit 1024 bytes, 128
units a block, 128 KiB a block, 0 blocks`, …). Classes 0-4 (units under 512 bytes) keep the
game's own 64 KiB blocks; class 5 (512-byte units) keeps its own 128 KiB. The arena's peak in
the same run: 27856 KiB reserved, 26028 KiB committed of 56000 KiB. Before the patch the red
build had no pool measure at all — the game's own 512 KiB blocks for every class of 1 KiB and
more.

**The pool over a session, and what the smaller blocks save** (task 100, proposal 154, patch
0022-pool-state.patch). `RedPoolStateSay`, defined in the patch beside `RedPoolSay`, logs every
manager's state every 10 s from the port's beat in `src/red/red_app.cpp` (`before_stage`, beside
`sprite_beat`): each manager's KiB held, block count and class count, then each class that holds
any blocks with its unit size, block size and blocks held. Manager-level figures are read under
the manager's lock (the game's own `GetMemory` pattern); each class's figures under that class's
lock, taken one at a time and never held together with the manager's — allocation takes
class-then-manager, release takes manager-then-class, and holding both from the port's thread
would deadlock against either. A session's log carries, beside the arena figures:

```
sprite cache: 0 of 2048 KiB, 0 evicted, arena free 44096 KiB
red: pool "Global Pool System": 6273 KiB held in 39 blocks, 15 classes
red: pool class 0: unit 16 bytes, 64 KiB a block, 1 blocks held
```

The comparison, same scripts and same fixture, twice each: `poolblock=512` (the game's own
block size) against `poolblock=128` (the default now), on the world script and on way-out-ctr
(which walks to the Blood Moor by the room links and arrived on every run). All eight runs
PASS. The arena's peak is the highest reserved KiB in the run's log; the pool's held memory is
the sum over both managers (Global and Client Pool System) at a 10 s beat, at its peak and at
the last beat; blocks are the sum of both managers' block counts.

| script | poolblock | run | arena peak KiB | pool held peak KiB | pool held end KiB | blocks |
|--------|-----------|-----|----------------|--------------------|-------------------|--------|
| world | 512 | 1 | 24780 | 22403 | 22403 | 60 |
| world | 512 | 2 | 24652 | 22147 | 22147 | 57 |
| world | 128 | 1 | 24588 | 18181 | 18181 | 136 |
| world | 128 | 2 | 24716 | 18181 | 18181 | 134 |
| way-out-ctr | 512 | 1 | 31564 | 25027 | 25027 | 66 |
| way-out-ctr | 512 | 2 | 34700 | 28163 | 28163 | 73 |
| way-out-ctr | 128 | 1 | 26700 | 20229 | 20229 | 152 |
| way-out-ctr | 128 | 2 | 32908 | 26502 | 26502 | 200 |

**Plain answer: 128 KiB blocks save memory on red.** The pool holds about 4000 KiB less in the
world script (18181 against 22147-22403 KiB, about 18% less) and about 3300 KiB less on average
in the way-out script (20229-26502 against 25027-28163 KiB, about 12% less), because smaller
blocks leave less memory tied up in partially-filled blocks. The cost is block count: 128 KiB
needs about 2.3-2.5 times as many blocks (134-136 against 57-60 in world; 152-200 against 66-73
in way-out), each with its header and usage bitmap. The arena's peak is roughly unchanged
(24588-24780 KiB in world either way; the way-out runs spread wider with the seed-dependent
walk, 26700-34700 KiB, and do not separate the two block sizes). The world runs are very
consistent run to run; the way-out runs spread more (the walk path varies with the map seed),
but the 128 runs sit below the 512 runs in both scripts. The pool's held memory was still
growing at the last beat of every run — the game releases empty blocks only on join and leave,
so "at the end" is the session's high-water mark, not a settled value.

**The pool's empty blocks released during a session** (task 104, proposal 155, patch
0023-pool-release.patch). The patch adds `TryEnterCriticalSection` to the Win32Posix layer
(KernelThreads.cpp: a `pthread_mutex_trylock` on the section's recursive mutex, with
EnterCriticalSection's bookkeeping on success; declared in Win32PosixKernel.h and
d2_platform.h) and `RedPoolRelease` to Fog/Memory.cpp: one pass over every manager, called
from the port's 10 s beat in `src/red/red_memory.cpp`'s `pool_beat` behind a `poolrelease=`
knob (read from settings.txt directly, as `red_app.cpp` reads `sondiag=` — a red-only
measurement knob, not in the settings struct both builds share; 0 or absent off). The pass
takes the manager's lock and then each class's lock **only where it is free at that moment**,
unlinks and frees the empty blocks exactly as `InitMemoryManagers` does (including the
recursive re-entry of the manager's lock inside `sRemoveBlockFromSortedArray` — the layer's
critical sections are recursive pthread mutexes, verified in the devkitARM image:
PTHREAD_MUTEX_RECURSIVE is 1 and honored), and leaves what it cannot take for the next pass.
The locks' order, reasoned in the patch's comment against both sides: allocation takes
class-then-manager (`Alloc` holds the class lock, `sInsertBlockIntoSortedArray` takes the
manager's inside it), the game's own release takes manager-then-class with blocking enters —
called from the beat, that blocking order would deadlock against an allocating thread. The
pass keeps the game's own order but never waits for a lock while holding another, so it cannot
join a wait cycle against either order; a block is freed only with both its class's and its
manager's locks held, and a thread that found the block earlier holds a pointer into it, which
means a set slot bit and a non-zero `nBlocks`, so the block is not empty and is not taken. The
beat runs on the game's main thread (RedPresent ← SdlBlit ← the frame's draw), so join/leave
teardown — which holds no locks while destroying — cannot race the pass; only the game's other
threads allocating can, which is what the try-locks answer. The pass is called every beat when
on, not under an arena-free floor: the arena never fell below 23412 KiB free of 56000 in any
run (the AOT build's 10 MiB floor would never fire here), and a floor high enough to fire in
these runs would fire nearly always; an empty pass costs about 35 us. The glue times each pass
(`present::host_us()`) and logs the cost with the longest seen.

The comparison, same scripts and same fixture as task 100, release on and off, two runs each,
all PASS, with the DSP firmware on the card (sound on, as task 100's runs had; an earlier four
suites without it are kept with the raw logs and corroborate — see below). Arena peak is the
highest reserved KiB in the run's log; pool held is the sum over both managers at a 10 s beat;
blocks released and KiB released are the pass's own log lines summed over the run; longest
pass is the longest `red: pool release pass` cost in the run.

| script | release | run | arena peak KiB | pool held end KiB | blocks at end | blocks released | KiB released | longest pass us |
|--------|---------|-----|----------------|-------------------|---------------|-----------------|--------------|-----------------|
| world | off | 1 | 17100 | 21638 | 159 | 0 | 0 | — |
| world | off | 2 | 17676 | 21830 | 162 | 0 | 0 | — |
| world | on | 1 | 17676 | 21637 | 160 | 1 | 64 | 210 |
| world | on | 2 | 16972 | 21381 | 157 | 1 | 64 | 211 |
| way-out-ctr | off | 1 | 32012 | 25478 | 192 | 0 | 0 | — |
| way-out-ctr | off | 2 | 31628 | 24902 | 187 | 0 | 0 | — |
| way-out-ctr | on | 1 | 29900 | 23494 | 176 | 11 | 1664 | 287 |
| way-out-ctr | on | 2 | 29196 | 22533 | 172 | 15 | 2176 | 319 |

Over the session the held series has the same shape either way — growth through the walk, then
a plateau from the beat the game stands still — and the ON plateaus sit about 2 MiB below the
OFF ones (23494/22533 against 25478/24902 KiB), by about what the pass freed; at the growth
beats the ON series tracks below the OFF series by the same amount. Further PASS runs (kept
with the raw logs) show the same picture: world OFF 17100/21638/159, ON 17804/21766/161 (2
blocks, 192 KiB, 229 us) and 17420/21701/161 (1 block, 64 KiB, 211 us). Three further way-out
runs lost their autoplay to the machine's load (another lab agent's emulators were running;
the FAIL is the autoplay's timeline, and it hit ON and OFF runs alike — the runs themselves
were healthy: session closed, no fault) and their walks did not arrive (arena peak about
17000 KiB against about 30000), so their held figures are not comparable; their release lines
still show 13-15 blocks and 1920-2176 KiB freed. The four earlier suites without the DSP
firmware corroborate: way-out ON held end 23622/21381 against OFF 25990/22725 KiB, 13-14
blocks and 2048-2432 KiB freed, longest pass 318-329 us.

The long run: net-host-stand-ctr (the longest fixture script, quit at 660 s) twice in one
suite, release on, sound on — both **PASS**: session closed at 664 s and 656 s wall, the
script's quit seen, 9/9 shots kept, no `red: fault`, no unmapped access. The heartbeat was
regular through both: 65 beats per ~660 s wall (one per 10 s), 65 release passes each, longest
pass 270-271 us and typical about 35 us, **0 busy skips in every pass of every run** (the
locks were always free at beat time). Each long run freed 11 blocks / 1344 KiB during the
early join churn and then nothing while the game stood still (held flat at 20485 KiB from
beat 8 to beat 65) — the pass gives back what churn leaves empty, and standing still leaves
none.

**Plain answer: the pass works, is safe and cheap, but frees little in these fixtures.** In a
walking session it gives back a measured 1.7-2.2 MiB (11-15 blocks) and the clean ON runs end
about 2.2 MiB below the clean OFF runs, in held memory and in arena peak alike; in the world
script it frees 64-192 KiB, and while the game stands still it frees nothing. **The setting
stays off by default** (`poolrelease=0`): for these sessions that is a measured "not worth
it", and the knob is left for the measurement that would justify flipping it — a long session
with continuous churn, which these short fixtures are not. The counter-argument, for the owner
to weigh: the AOT build releases on demand by default, and the clean way-out pairs do separate
(ON max 23494 against OFF min 24902 KiB held; arena peak ON max 29900 against OFF min 31628),
the gap matching the freed bytes; one word flips the default.

### The fixture suite judges itself (#206, task 87, proposal 132)

`tools/redivivus/ctr-run.sh --fixture <game-dir> <script> ...` runs world first and then the
named scripts on one fresh portable card, and now judges each run itself instead of leaving the
reading of the logs to a person. The judging lives in `tools/redivivus/ctr-judge.sh`, sourced by
`ctr-run.sh` and by the red lane (`ctr-lane.sh`, whose own checks — Azahar's log, the read-past
self-test — stay beside it); `tools/redivivus/ctr-judge-test.sh` checks the log checks against
made-up runs. Each run gets one verdict line and the suite an exit status: **0** where every
script PASSes, **1** where one plainly FAILs, **2** where the runs are only inconclusive.

The cap per run is `FIXTURE_SECONDS` where it is set; otherwise the script's own last step says
how long it needs: that time twice over, plus a minute (`judge_cap` in ctr-judge.sh, proposal
135 — the old flat default of 180 s cut panels-ctr, whose quit is at 185 s, and stereo-ctr,
whose close was still pending at 180 s). The margin's why: the script's clock is the emulated
one (`SDL_GetTicks`), which runs slower than the wall's under load — about 1.2-1.3 to one seen
(net-stash-ctr.txt's header), and task 81 saw a 148 s script still unclosed at 180 s wall and
needed 300 s wall for a 185 s one — and the session close after the quit takes its own time.
The runner prints the cap it gave each script before the run. A script with no step at all
falls back to the old default of 180 s.

A PASS says: the session closed (`session: closed` in game.log) within the cap; the script's own
quit was seen (`Win32Posix: script <ms> ms: quit` in stderr.txt), not the cap; where the script
has an autoplay beside it (`<script>.autoplay.txt`), game.log carries its result line
(`autoplay: script done: N checks, M failed: PASS`) and no `autoplay: FAILED:` line; every
picture the script asks for by name (`<ms> shot <name>.bmp`) was kept; no `red: fault` in
game.log; no unmapped access in stderr.txt. A plain FAIL names what failed. Two verdicts are
inconclusive rather than pass or fail:

- **CUT** — the cap expired first: `cut by the cap at <s> s before its quit at <s> s` (or
  `after its quit at <s> s, before the session closed`, when the quit was seen but the close was
  still pending). ctr-run.sh records in each run's `run-status.txt` whether the cap expired,
  whether the emulator was gone before the session closed (a faulted run no longer sleeps out
  the cap), and the wall seconds the run took.
- **LAYOUT** — a script marked `# fixture-mark: layout` in its own file (memory-ctr,
  stereo-field-ctr, and the two pacing scripts that share memory-ctr's walk) whose autoplay
  failed only on `expect levelN` checks: `walk did not arrive on this layout`. The mark says
  the script's result depends on which of the camp's three layouts the new character drew
  (tasks 68 and 79), so a missed walk is not a failure of what the script is about; any other
  failed check on a marked script is still a plain FAIL. A script whose last step is not a quit
  (cost-moor2.txt) waits for commands appended while it runs; the runner says so instead of
  failing it for a quit it never had.

What a verdict cannot tell: that a kept frame looks right (the check is that the picture was
kept, not what is in it); what Azahar itself logged (the fixture verdict reads the run's own
game.log and stderr.txt, not Azahar's log — the lane keeps that check); which layout a marked
script drew (a LAYOUT verdict says the walk missed, not which of the three it was); and, for a
PASS, that the walk went where a person would have walked.
