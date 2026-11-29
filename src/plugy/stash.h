// PlugY's stash: more pages, and a stash the characters share (issue #175).
// From PlugY v14.03 (Yohann Nicolas; 1.14d support by haxifix):
// InfinityStash.cpp, PlayerCustomData.cpp, LoadPlayerData.cpp,
// SavePlayerData.cpp, ExtendedSaveFile.cpp, SharedSaveFile.cpp,
// UpdateClient.cpp, UpdateServer.cpp. GPL-3.0 (LICENSE here).
//
// The server's player holds every page's items: the page shown is in its
// inventory (page 4, the stash), the others in chains kept here. A page is
// chosen on the server, which swaps the items and tells the client with
// PlugY's message (the game's packet 0x9d, PlugY's function numbers); the
// client then swaps its own copies. A character's pages are read from
// <name>.d2x when it enters a game and written when the game saves it; the
// shared pages from and to _LOD_SharedStashSave.sss (FORMATS.md).
//
// Single player only: PORTING.md.
#ifndef D2_PLUGY_STASH_H
#define D2_PLUGY_STASH_H

#include "runtime/cpu.h"

#include <cstdint>
#include <string>
#include <vector>

namespace plugy {

// The sites and their natives; false if the game's bytes are not the expected.
bool install_stash(d2rt::Cpu &c);
// The GAMEPLAY rows (src/game/play_options.h). Read when a character enters
// a game: a character entered with them off plays with the game's own stash
// until it is entered again.
void set_stash(bool pages, bool shared);

// PlugY's commands from the client (updatingConst.h's US_...), the ones
// the stash's controls send.
enum : uint32_t {
    kSelectPrevious = 0x19, kSelectNext, kSelectSelf, kSelectShared, kSelectPreviousIndex, kSelectNextIndex,
    kSelectFirst, kSelectLast, kSelectPreviousIndex2, kSelectNextIndex2,
    kPutGold = 0x26, kTakeGold = 0x27,
};
// A command asked for (the bottom screen's buttons): carried out at the
// server's next frame for the client's player.
void stash_ask(uint32_t command);
// From the server frame's native (src/game/gold_pickup.cpp), with its game.
void stash_frame(d2rt::Cpu &c, uint32_t game);

// The client's player's stash as its controls show it.
struct StashView {
    bool active = false;      // the character was entered with the pages on
    bool shared = false;      // the shared stash is the one shown
    bool has_shared = false;
    uint32_t page = 0;        // from 0
    bool index = false, main_index = false;
    std::string name;         // the page's own name, or empty
    uint32_t shared_gold = 0;
};
StashView stash_view();
// The heartbeat's line.
std::vector<std::string> stash_lines();

}  // namespace plugy

#endif
