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

## Single player first

PlugY's sites for a character's files in a multiplayer game (the extra files sent in packets to the host and back: `SendSaveFiles`, `ReceiveSaveFiles`, `LoadMPCustomData`, `SendSaveFilesToSave`, `ManageNextPacketToSend`, `ReceivedSaveFilesToSave`, `SaveMPPlayerCustomData`) are left until the port plays over a network. The single-player paths (`LoadSPCustomData` at 0x53447a, `SaveSPPlayerCustomData` at 0x5324ec) come first.

## The stash's client and server

As in PlugY: the server's unit holds every page's items; the page shown is in the unit's inventory (page 4), the others in host-kept chains. A page is chosen on the server (the client's request arrives as the game's own button packet, 0x3a, with PlugY's command numbers), which swaps the items and tells the client with PlugY's message; the client then swaps its own copies. The buttons are on the bottom screen's PANEL tab in place of PlugY's in the stash panel.
