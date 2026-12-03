// Gold picked up from a few steps away (issue #173, a gameplay option:
// play_options.h's kPlayGoldPickup, off unless asked for).
//
// The game's server picks an item up when the player's request finds it
// within reach (0x548b00: its distance under 5 and a clear line), and
// otherwise walks the player there first. With the option on, a native at
// the server's frame (0x52d96c, its call of the expiry sweep 0x52d310, once
// a game frame with the game in edi) looks every fifth frame for gold on
// the ground within kGoldReach of the player and gives each pile to the
// game's own pickup (0x563560, the routine a request in reach ends in),
// with the game's line test (0x622b50) as the reach's: a pile behind a wall
// is left. The amount, the cap, the rest dropped again, the sound and the
// message are the game's.
//
// A pile that first shows while a panel is open is the player's own drop
// (the inventory's gold button) and is left until it has been out of reach.
#ifndef D2_GAME_GOLD_PICKUP_H
#define D2_GAME_GOLD_PICKUP_H

#include "runtime/cpu.h"

#include <string>
#include <vector>

namespace game {

// The site and its native; false if the game's bytes are not the expected.
bool install_gold_pickup(d2rt::Cpu &c);
void set_gold_pickup(bool on);
bool gold_pickup_on();
// A network game this console hosts: a player's console says a panel of its own is open or closed (the
// server's thread; plugy/stash.cpp's packet). A pile first seen near that player meanwhile is its own drop.
void set_gold_panel(uint32_t player_id, bool open);
// For a test (the lane's D2_PLAY_GOLD_OWN=0): the player's own drop is not
// left, so a script's drop from the inventory is picked up again at once.
void set_gold_own_rule(bool on);
// The heartbeat's line: piles picked up since the last, and those left.
std::vector<std::string> gold_pickup_lines();

}  // namespace game

#endif
