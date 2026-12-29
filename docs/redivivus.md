# The game built from Redivivus' source

[Redivivus](https://github.com/jaenster/redivivus) (MIT, the Redivivus contributors) is Diablo II 1.14d's Game.exe recovered as C++ source that builds. It is the submodule `third_party/redivivus`, at a pinned commit and never changed. What this port changes in it is a series of patches in this repository, applied to a copy at build time (below); nothing else of it is kept here.

Where this is to lead (#197, #206): the game's code as a build of that source for the 3DS, with our own code where we change it, in place of the x86 recompiled to C ([aot.md](aot.md)). The recompiled build is the released one until a build from source runs on a console and is measured beside it.

This page is the steps that build and run that source for the 3DS's processor today, on Linux and under qemu, and what each one shows. The measurements made with them are on #206.

## The steps

All through `scripts/docker.sh`, in images of the repository's `Dockerfile` (`redivivus`, `redivivus-ctr`). Their output is under `build/redivivus/`.

| Step | What it does |
|---|---|
| `redivivus-bridge` | What this port changes in Game.exe, by Redivivus' function and file (#197; [aot.md](aot.md)) |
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
- **A patch is written** by editing the copy and taking `tools/redivivus/source.sh diff`, saved as `patches/NNNN-what.patch`. `source.sh fresh` makes the copy anew (edits in it are lost).
- **Why patches and not a branch of our own of it:** upstream moves fast, and a fork would be forever catching up; and we keep what we change, not the whole of it. Nothing outside these steps depends on the submodule: without it the recompiled build is the game.
- **`0001-32-bit-arm.patch`**: a 32-bit ARM by name (it takes the 32-bit x86's branch wherever a branch is about layout, and `D2_ARCH_ARM32` says where the processor matters), the 32-bit time where the C library's is 64 bits, and the end of a 32-bit address space in the layer's memory.

The files that build it:

- **`arm32-linux.cmake`**, the toolchain file. Redivivus' Linux build stops at a processor's name it does not know and reads the accepted one nowhere else: the name given is `aarch64`, and the compiler says the target.
- **`cc-skip.sh`**, a compiler launcher, with three lists beside it:
  - `skip-units.txt`: units compiled as empty. Two of the OpenGL renderer, which is left out but which the build compiles before the rest (a `va_list` taken for a `char*`).
  - `gcc-units.txt`: units compiled by GCC in a clang build. None now.
  - `noinline-units.txt`: units not inlined in an optimised clang build. D2Game defines three functions `inline` in a header and calls them from units that do not read it.
- **SDL3** is built in the image for 32-bit ARM as a static library with its dummy video and audio: a frame is drawn to memory, and Redivivus' own scripted run (`D2_POSIX_SCRIPT`) saves the ones a script asks for.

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
- **No `.3dsx` of it:** `3dsxtool` refuses ("Unaligned relocation!"). A `.3dsx` loads at any address, so every address stored in the program is listed for the loader, and the format takes only those on a 4-byte boundary; the game's packed records hold addresses that are not. The ELF itself is what Azahar is given, and a console is given a CIA, which is built for one address and lists none (as the AOT build is).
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
- **The frame handed to the port** (2026-12-29, `patches/0005-port-seams.patch`): Redivivus' video driver gives its finished frame, 8 bits a pixel with its palette, to `RedPresent` in `compat.c` before SDL would make 32 bits of it, upload it, scale it and convert it again. For now `RedPresent` draws it on the top screen itself (320×240, a pixel taken for each drawn); it is where the app's own presentation takes the frame (`docs/red-parity.md`, rows B1 to B7). The game's frame counter in Azahar went from 4 to 8 with it (the first figure a new Barbarian in the camp, the second a level 36 Paladin at Kurast's docks, so the scenes are not the same).
- **The port's input into the game, and its turn in the game's pump** (2026-12-29; `tools/redivivus/ctr-compat/include/red_core.h` is the seam's whole list). `red_input_mouse_move`, `red_input_button`, `red_input_key`, `red_input_char` and `red_set_key` (`ctr-compat/red_input.cpp`, compiled with the game since it reads the layer's own header) are to the red build what `rt::input_*` is to the AOT build: a mouse event goes to Redivivus' layer as SDL would report it, a key is queued as its Windows message with the key's state set. `RedPump` is called from the layer's message pump (`0005`) and runs what the port registers (`red_set_pump`): where the controls are sampled and HOME is looked after. Checked with input from a file (`<script>.input.txt` beside a script, read by `red_input.cpp`): `load-input-ctr` enters the character, walks, opens the menu with Escape and saves and exits, every click and key through these calls.
- The unaligned floats, with a toolchain that is GCC.


