// The port's side of the red build while its game runs (issue #206; docs/red-parity.md rows B1
// and C1): what is done from the game's message pump (RedPump: include/red_core.h), and the
// bottom screen.
//
// The pad is read and given to the port's own controls and second screen (src/game/controls.cpp,
// second_screen.cpp, the AOT build's units as they are), which move the cursor, press the
// buttons and keys (through src/red/red_rt.cpp into the game's message queue) and draw the
// bottom screen's tabs. A script, where there is one (sdmc:/3ds/3ds-d2/autoplay.txt, the AOT
// build's own autoplay), stands in for the pad until a button is pressed.
//
// THIS IS THE SHORT FORM of what src/app/ctr_game.cpp's poll() and apply_pad() do for the AOT
// build, written here until that code stands in a unit of its own that both builds use (the
// pad's history at 4 ms, the on-screen keyboard's pump, the item picker, the map's places, the
// settings file, the auto-target's world are not here yet).
#include "game/autoplay.h"
#include "game/controls.h"
#include "game/d2_state.h"
#include "game/second_screen.h"
#include "red/red_shell.h"
#include "runtime/rt_host.h"

#include <3ds.h>

#include <cstdio>
#include <cstdlib>
#include <string>

#include "red_core.h"

extern "C" const uint8_t default_font_bin[];   // libctru's console font: 8x8, 1 bpp, bit 7 leftmost

namespace {

game::Controls g_controls;
game::SecondScreen g_ss;
game::Autoplay g_autoplay;
bool g_autoplay_on;
game::BottomView g_bottom_staged;
bool g_bottom_draw, g_bottom_double;
uint64_t g_now_ms;   // the port's clock, as the pump last had it

game::Pad read_pad()
{
    hidScanInput();
    const u32 k = hidKeysHeld();
    game::Pad pad;
    static const struct { u32 key; uint32_t bit; } map[] = {
        {KEY_A, game::kA}, {KEY_B, game::kB}, {KEY_X, game::kX}, {KEY_Y, game::kY},
        {KEY_L, game::kL}, {KEY_R, game::kR}, {KEY_ZL, game::kZL}, {KEY_ZR, game::kZR},
        {KEY_START, game::kStart}, {KEY_SELECT, game::kSelect}, {KEY_DUP, game::kUp},
        {KEY_DDOWN, game::kDown}, {KEY_DLEFT, game::kLeft}, {KEY_DRIGHT, game::kRight},
    };
    for (const auto &m : map)
        if (k & m.key) pad.held |= m.bit;
    circlePosition cp, cs;
    hidCircleRead(&cp);
    hidCstickRead(&cs);
    pad.circle_x = cp.dx;
    pad.circle_y = cp.dy;
    pad.cstick_x = cs.dx;
    pad.cstick_y = cs.dy;
    if (k & KEY_TOUCH) {
        touchPosition t;
        hidTouchRead(&t);
        pad.touching = true;
        pad.touch_x = t.px;
        pad.touch_y = t.py;
    }
    return pad;
}

void load_autoplay()
{
    FILE *f = std::fopen("/3ds/3ds-d2/autoplay.txt", "rb");
    if (!f) return;
    std::string script;
    char buf[1024];
    size_t n;
    while ((n = std::fread(buf, 1, sizeof buf, f)) > 0) script.append(buf, n);
    std::fclose(f);
    g_autoplay.set_bottom(&g_ss);
    g_autoplay.load(script);
    g_autoplay_on = true;
    std::printf("autoplay.txt loaded (any input stops it)\n");
}

void pump()
{
    static bool first = true;
    static uint64_t last_ms;
    if (first) {
        first = false;
        load_autoplay();
    }
    if (!red_input_ready()) return;
    // The port's clock for its controls and its scripts: from the first pump with the game's
    // window there, as the AOT build's is from its game's start (an autoplay script's times
    // are on it).
    static uint64_t base_us;
    if (!base_us) base_us = rt::now_us();
    const uint64_t now = (rt::now_us() - base_us) / 1000;
    if (now - last_ms < 8 && last_ms) return;   // the pump is asked many times a frame
    last_ms = now;
    g_now_ms = now;
    g_controls.begin_pump();   // (a button down and up within one pump is let go at the next)
    const game::GameState gs = game::read_game_state();
    game::Pad pad = read_pad();
    if (g_autoplay_on) {
        if (pad.held || pad.touching || std::abs(pad.circle_x) > 40 || std::abs(pad.circle_y) > 40 ||
            std::abs(pad.cstick_x) > 40 || std::abs(pad.cstick_y) > 40) {
            g_autoplay_on = false;
            rt::logf("autoplay stopped: physical input");
        } else if (g_autoplay.active()) {
            bool shot = false;
            pad = g_autoplay.step(now, g_controls, shot, gs);
        }
    }
    g_autoplay.take_finished();   // a script's verdict in the log, once
    g_ss.update(pad, gs, g_controls.cursor_x(), g_controls.cursor_y(), now);
    g_controls.set_context(gs.in_game, gs.panel_open, gs.ui, false);
    present::options().lock_in_game.store(gs.in_game, std::memory_order_relaxed);
    g_controls.update(pad, now);
    if (g_controls.take_zoom_toggle()) present::options().zoom = !present::options().zoom;
    present::options().cursor_x = g_controls.cursor_x();
    present::options().cursor_y = g_controls.cursor_y();
    g_ss.request(g_controls.take_bottom_request());   // Select + D-pad
}

struct Start {
    Start() { red_set_pump(pump); }
} g_start;

}   // namespace

namespace red {

void frame_size(int width, int height)
{
    // (Every frame, as the AOT build's app does: the controls count frames by it, and hold a
    // click until the game has drawn one with the button down.)
    g_controls.set_frame(width, height);
    g_ss.set_frame(width, height);
}

void stage_bottom(const rt::Frame &)
{
    g_bottom_draw = g_ss.stage(g_bottom_staged, g_now_ms);
}

present::BottomDraw draw_bottom_view(const present::BottomFrame &frame)
{
    present::BottomDraw r;
    r.double_buffered = g_bottom_double;
    if (!g_bottom_draw || g_bottom_staged.kind == game::BottomView::kNone) return r;
    static bool no_double;
    if (!g_bottom_double && !no_double) {   // drawn in the buffer not shown, where there is memory for two
        gfxSetDoubleBuffering(GFX_BOTTOM, true);
        g_bottom_double = true;
        r.double_buffered = true;
        if (!gfxGetFramebuffer(GFX_BOTTOM, GFX_LEFT, nullptr, nullptr)) {
            gfxSetDoubleBuffering(GFX_BOTTOM, false);
            g_bottom_double = false;
            r.double_buffered = false;
            no_double = true;
        }
    }
    uint16_t *bottom = (uint16_t *)gfxGetFramebuffer(GFX_BOTTOM, GFX_LEFT, nullptr, nullptr);
    if (!bottom) return r;
    game::draw_bottom(bottom, g_bottom_staged, frame.pixels, frame.width, frame.height, frame.pal565, default_font_bin);
    r.drawn = true;
    return r;
}

}   // namespace red
