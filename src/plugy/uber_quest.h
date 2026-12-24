// PlugY's Uber Quest (issue #175; UberQuest.cpp): Battle.net's Pandemonium
// event in a single-player Hell game. The keys' and the organs' cube
// recipes open the red portals in Harrogath (the game's two functions for
// them do nothing off Battle.net: 0x594270, 0x594280), the three lesser
// bosses and the three Prime Evils are spawned in their levels, and the
// Evils' AIs (three empty functions here: 0x5fd200, 0x5f81c0, 0x5e9df0)
// are PlugY's, with their minions. Derived from PlugY v14.03 (GPL-3.0).
#ifndef D2_PLUGY_UBER_QUEST_H
#define D2_PLUGY_UBER_QUEST_H

#include "runtime/cpu.h"

namespace plugy {

// The sites; false if the game's bytes are not the expected.
bool install_uber_quest(d2rt::Cpu &c);
// The GAMEPLAY row; off, the five functions do what the game's do (nothing).
void set_uber_quest(bool on);

}  // namespace plugy

#endif
