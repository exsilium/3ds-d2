// PlugY's World Event (issue #175; WorldEvent.cpp): Stones of Jordan
// counted as sold (the player's own, and others' as time passes), the
// count told to the client as Battle.net's games tell it, and in a Hell
// game, once enough are sold, the next super unique spawned is Uber Diablo
// (the Diablo Clone). Single player: the count is told to the client's
// player alone. Derived from PlugY v14.03 (GPL-3.0).
#ifndef D2_PLUGY_WORLD_EVENT_H
#define D2_PLUGY_WORLD_EVENT_H

#include "runtime/cpu.h"

namespace plugy {

// The sites; false if the game's bytes are not the expected.
bool install_world_event(d2rt::Cpu &c);
// The GAMEPLAY row; read by the game's calls as they come.
void set_world_event(bool on);

}  // namespace plugy

#endif
