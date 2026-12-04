# How PlugY's code is carried over

Decisions made while reading PlugY's source against this port (issue #175). They hold for every feature; a feature's own notes are in its source file.

## Where PlugY's data lives

- PlugY enlarges the game's `PlayerData` and keeps its own `PYPlayerData` at its end, and allocates each `Stash` with `malloc`. Here both are **host objects**, kept by the guest address of the player's `PlayerData` (the server's and the client's units each have their own, as in PlugY). So the game's allocation is not enlarged (PlugY's site at the `D2AllocMem` call is not needed), and the entry goes when the game frees the `PlayerData` (the site at 0x6220dd).
- What must be guest memory stays so: an item is a game unit, and a page's items are chained through the items' own `ItemData` link, the head kept by the host as a guest address.
- Buffers handed to a game function (a save buffer, a packet) are guest memory, from the game's allocator.

## How a site is written

PlugY's stubs are called from the patched site and often change their return address to skip code, or pop it and jump. Compiled code cannot follow that: a call returns to the instruction after it. So a site here is one of:

1. **The operand of a call** (most of PlugY's sites): the call goes to a native instead (`e8 {Native}`), and the native calls the game's function itself where PlugY's stub does. No stub in the game's code.
2. **Instructions replaced in place** by a call of a native and no-ops, where the native can do what they did and return to the next instruction.
3. **A jump to a stub and a jump back** (`e9 {=stub}`), where the patch changes which way the code goes: the stub is straight-line x86 in `.text`'s slack that calls natives and jumps to one address or another. Where PlugY hooks after a call to test its result, the call's operand is taken instead (form 1) and the game's own test left as it is.

Every native asks whether its feature is on (`src/game/play_options.h`) and, when it is not, does what the game's bytes did.

Four more forms came with the features:

4. **A stub that reads a byte of the port's**, for an option PlugY turns on by writing other bytes: the site is compiled either way, so the stub goes the game's way or PlugY's by a byte the server's frame writes (`0x6cbfe0` on).
5. **A native in the place of an instruction that stores a call's result**, where PlugY takes the call itself and the call is a long one: the three tables are changed after the game's compiler returns, by a native that does the game's store and calls nothing. A native that calls a long routine of the game's is cut short by Box86 where the routine waits; compiled, it runs to its end.
6. **A function's own bytes**, where the function does nothing in 1.14d and PlugY replaces it through a table (the Pandemonium portals, the three uber AIs).
7. **A stub that leaves by the function's own way out**, where PlugY's stub pops its return address and returns past its caller (the stash's click handlers, the charm rule).

The stubs are in `.text`'s zero slack from `0x6cbd40` to `0x6cbfe0`, after the sprite frames' byte map; little of it is left (a few bytes at `0x6cbf7b`, `0x6cbf86`, `0x6cbfc4` and `0x6cbfea`).

## Single player and network games

The single-player paths are `LoadSPCustomData` at 0x53447a and `SaveSPPlayerCustomData` at 0x5324ec. A network game's (issue #178) are PlugY's seven sites for a character's `.d2x` sent in packets to the host and back: `SendSaveFiles` 0x47807d, `ReceiveSaveFiles` 0x53f114, `LoadMPCustomData` 0x534572, `SendSaveFilesToSave` 0x532398, `ManageNextPacketToSend` 0x52e13e, `ReceivedSaveFilesToSave` 0x44c70c, `SaveMPPlayerCustomData` 0x45c565, and `handleServerUpdate` at 0x54bd29 for the commands. The shared stash's file is not sent.

Two things these sites taught:

- **A native answers in eax alone.** A register a native sets otherwise does not reach compiled code after the call. Where PlugY's stub leaves a value in ebx, ecx or edi, the stub here moves it there from eax (`8b c8`, `8b f8`), or loads it itself before the call.
- **Stubs go in the padding after functions.** `.text`'s zero slack is used up; the fifteen `int3` after a function's `ret` hold a stub of up to fifteen bytes, chained by jumps where one is not enough. The recompiler follows the jumps and compiles them into the function.

## The stash's client and server

As in PlugY: the server's unit holds every page's items; the page shown is in the unit's inventory (page 4), the others in host-kept chains. A page is chosen on the server, which swaps the items and tells the client with PlugY's message (0x9d); the client then swaps its own copies. Where PlugY's client sends its command as the game's button packet (0x3a), the port's client puts it in a queue (`stash_ask`). In single player the server's frame takes the queue, both being one process; in a network game the client's frame sends it as PlugY does (`stash_client_frame`) and the server's handler of 0x3a asks `PlugyServerUpdate` with the sending player's unit. An argument past one byte and a text go in packets of the port's own (0x34 to 0x36 before the command; a character a packet), kept by player on the server.

## PlugY's interface

Its buttons and pages are drawn in the game's panels with its own pictures, as in PlugY (`stash_ui.cpp`, `panel_ui.cpp`, `pages.cpp`; `ui.h` is what they share). The pictures are carried in the program (`.incbin` from the submodule) and written beside the saves in a `PlugY` folder, where Storm opens them from the disk by PlugY's own `isModFile` way. The file shims keep what they found at a path, so a file the port writes itself is told to them (`rt::host_path_changed`).
