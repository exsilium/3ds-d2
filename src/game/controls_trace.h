// The controls' lines in game.log ("aim:", "walk:", "menu:"): what the auto-target took and why,
// each step of a menu, what the game's own walk was asked. Off unless asked for, as a run to find
// a fault in them: aimtrace=1 in settings.txt (read at the start, never written), and always on
// the Linux lane, whose scripts read the lines. Issue #208.
#ifndef D2_GAME_CONTROLS_TRACE_H
#define D2_GAME_CONTROLS_TRACE_H

#include "runtime/rt_host.h"

namespace game {

inline bool &controls_trace()
{
    static bool on = false;
    return on;
}

}  // namespace game

#define CONTROLS_TRACE(...)                \
    do {                                   \
        if (game::controls_trace())        \
            rt::logf(__VA_ARGS__);         \
    } while (0)

#endif
