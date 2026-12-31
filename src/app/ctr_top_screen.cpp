// The top screen's modes followed from the OPTIONS page's rows (ctr_top_screen.h). Moved out of
// ctr_game.cpp as it was, so that both cores have one of it.
#include "app/ctr_top_screen.h"

#include "app/ctr_present.h"
#include "app/ctr_session.h"
#include "game/port_options.h"
#include "game/second_screen.h"
#include "game/stereo.h"

#include <3ds.h>

#include <atomic>
#include <cstdio>

namespace topscreen {
namespace {

game::SecondScreen *g_screen;
Hooks g_hooks;

}  // namespace

void setup(game::SecondScreen *screen, const Hooks &hooks)
{
    g_screen = screen;
    g_hooks = hooks;
}

uint8_t system_model()
{
    static int model = -1;
    if (model < 0) {
        u8 m = 0xFF;
        if (R_SUCCEEDED(cfguInit())) {
            if (R_FAILED(CFGU_GetSystemModel(&m)))
                m = 0xFF;
            cfguExit();
        }
        model = m;
    }
    return (uint8_t)model;
}

bool wide_possible()
{
    return system_model() != CFG_MODEL_2DS;
}

bool stereo_possible()
{
    return system_model() != CFG_MODEL_2DS && system_model() != CFG_MODEL_N2DSXL;
}

void step()
{
    if (!g_screen)
        return;
    present::Options &opt = present::options();
    // The 3D experiment: the row's second state, and the page's two rows.
    const bool stereo_asked = (g_screen->port_options() & game::kPortStereo) != 0;
    const bool stereo = stereo_asked && stereo_possible();
    static bool said_no_3d = false;
    if (stereo_asked && !stereo && !said_no_3d) {
        said_no_3d = true;
        session::logline("top screen: 3D asked for, and this console has no 3D screen: 400 columns");
    }
    const int mode = g_screen->stereo_mode(), most = g_screen->stereo_max();
    if (stereo != opt.stereo.load(std::memory_order_relaxed) ||
        (stereo && (mode != opt.stereo_mode.load(std::memory_order_relaxed) ||
                    most != opt.stereo_max.load(std::memory_order_relaxed)))) {
        char line[160];
        std::snprintf(line, sizeof line, "top screen: 3D, an eye each of 400 columns: depth %d (%s), at most %d pixels apart, slider %u%%",
                      mode, game::kStereoModeNames[mode], most, (unsigned)(osGet3DSliderState() * 100.0f + 0.5f));
        session::logline(stereo ? line : "top screen: 3D off");
        if (g_hooks.trace_note)
            g_hooks.trace_note(stereo ? "top screen: 3D" : "top screen: not 3D");
    }
    opt.stereo_mode.store(mode, std::memory_order_relaxed);
    opt.stereo_max.store(most, std::memory_order_relaxed);
    opt.stereo.store(stereo, std::memory_order_relaxed);
    // The cut-out modes' tags (depth_tags.h): written only while one of them is on.
    if (g_hooks.depth_tags_want)
        g_hooks.depth_tags_want(stereo && game::stereo_uses_tags(mode) ? (mode == game::kStereoFull ? 2 : 1) : 0);
    const bool wide = (g_screen->port_options() & game::kPortWide) != 0 && wide_possible();
    if (wide != opt.wide.load(std::memory_order_relaxed)) {
        opt.wide.store(wide, std::memory_order_relaxed);
        session::logline(wide ? "top screen: 800 columns (wide mode)" : "top screen: 400 columns");
        if (g_hooks.trace_note)
            g_hooks.trace_note(wide ? "top screen: wide" : "top screen: not wide");
    }
}

}  // namespace topscreen
