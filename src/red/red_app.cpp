// The port's side of the red build while its game runs (issue #206; docs/red-parity.md): what
// is done from the game's message pump (RedPump: include/red_core.h). It is to become what
// ctr_game.cpp's poll_input and service are for the AOT build: the pad sampled and given to the
// port's controls, the bottom screen drawn, HOME looked after. For now it reads the game's
// state through the port's own reader (src/game/d2_state.cpp, over src/red/red_rt.cpp) and says
// in the log when it changes: the readers working against the game compiled from source.
#include "game/d2_state.h"
#include "runtime/rt_host.h"

#include "red_core.h"

namespace {

void pump()
{
    static uint64_t last_us;
    static game::GameState was;
    static bool first = true;
    const uint64_t now = rt::now_us();
    if (now - last_us < 250000) return;
    last_us = now;
    const game::GameState gs = game::read_game_state();
    if (!first && gs.known == was.known && gs.in_game == was.in_game && gs.panel_open == was.panel_open &&
        gs.ui == was.ui && (gs.edit_focus != 0) == (was.edit_focus != 0))
        return;
    first = false;
    was = gs;
    rt::logf("red: the game's state, by the port's reader: %s, %s, panels %s, ui %010llx, a text box %s",
             gs.known ? "known" : "not known", gs.in_game ? "in a game" : "in the menus", gs.panel_open ? "open" : "closed",
             (unsigned long long)gs.ui, gs.edit_focus ? "has the keyboard" : "has not");
}

struct Start {
    Start() { red_set_pump(pump); }
} g_start;

}   // namespace
