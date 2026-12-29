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
// The pad's sampling, the controls' turn, the on-screen keyboard's pump and autoplay's stepping
// are the app's own unit (src/app/ctr_input.cpp, the one the AOT build uses); this file hands it
// the red build's objects and answers what it asks of the app around it. What is answered with
// nothing yet: HOME and the settings' save (service), screenshots, the item's description for
// PANEL and ZOOM, the map's places, the notices, the profiler's rows.
#include "app/ctr_input.h"
#include "game/aim_settings.h"
#include "game/automap.h"
#include "game/autoplay.h"
#include "game/controls.h"
#include "game/d2_menus.h"
#include "game/d2_state.h"
#include "game/d2_units.h"
#include "game/item_pick.h"
#include "game/osk.h"
#include "game/second_screen.h"
#include "red/red_shell.h"
#include "runtime/rt_host.h"

#include <3ds.h>

#include <atomic>
#include <cstdio>
#include <string>
#include <vector>

#include "red_core.h"

extern "C" const uint8_t default_font_bin[];   // libctru's console font: 8x8, 1 bpp, bit 7 leftmost

namespace {

game::Controls g_controls;
game::SecondScreen g_ss;
game::Osk g_osk;
game::Autoplay g_autoplay;
game::ItemPicker g_item_picker;
game::AimSettings g_aim_settings;
std::atomic<uint32_t> g_play_now{0};
bool g_autoplay_on;
game::BottomView g_bottom_staged;
bool g_bottom_draw, g_bottom_double;
uint64_t g_base_us;   // the port's clock: from the first pump with the game's window there

uint64_t now_ms() { return g_base_us ? (rt::now_us() - g_base_us) / 1000 : 0; }

// The controls' options as they are now, given to the controls (ctr_game.cpp's apply_controls).
void apply_controls()
{
    game::AimSettings s = game::pad_effective(g_aim_settings);
    g_controls.set_auto_target(s, &game::game_aim_world());
    g_controls.set_menu_nav(s.menu_nav ? &game::game_menu_world() : nullptr);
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
    g_autoplay.load(script);
    g_autoplay_on = true;
    std::printf("autoplay.txt loaded (any input stops it)\n");
}

void setup()
{
    g_ss.set_keyboard(&g_osk);
    g_autoplay.set_bottom(&g_ss);
    input::Shell shell;
    shell.controls = &g_controls;
    shell.screen = &g_ss;
    shell.osk = &g_osk;
    shell.autoplay = &g_autoplay;
    shell.picker = &g_item_picker;
    shell.settings = &g_aim_settings;
    shell.play_now = &g_play_now;
    shell.autoplay_on = &g_autoplay_on;
    input::Hooks h;
    h.service = [] { return true; };
    h.bot_port_pump = [] {};
    h.now_ms = now_ms;
    h.log = [](const char *line) { std::printf("%s\n", line); };
    h.show_status = [](const char *line) { std::printf("%s\n", line); };
    h.autoplay_profile = [](const std::string &) {};
    h.item_tip = [](uint64_t) {};
    h.map_places = [](game::Pad &, bool, bool, uint64_t) {};
    h.apply_controls = apply_controls;
    h.settings_changed = [] {};
    h.notices = [] {};
    h.request_shot = [] {};
    h.shot_result = [] {};
    h.controls_cost = [](uint64_t, size_t) {};
    input::setup(shell, h);
    apply_controls();
    load_autoplay();
    input::start_input_sampler();   // the pad every 4 ms on another core: a press shorter than a pump is kept
}

void pump()
{
    if (!red_input_ready()) return;
    if (!g_base_us) {
        g_base_us = rt::now_us();
        setup();
    }
    static uint64_t last_ms;
    const uint64_t now = now_ms();
    if (now - last_ms < 8 && last_ms) return;   // the pump is asked many times a frame
    last_ms = now ? now : 1;
    input::poll();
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
    g_item_picker.set_frame(width, height);
}

void before_stage(const rt::Frame &f)
{
    // The bottom screen's map (src/game/automap.cpp): the frame it takes the units' marks from,
    // and whether and how often it is wanted, as ctr_game.cpp's own hook says them.
    game::automap_frame(f.pixels, f.width, f.height, f.stride);
    game::set_automap_capture(g_ss.wants_automap(), g_ss.map_ms(), g_ss.map_scale());
}

void stage_bottom(const rt::Frame &)
{
    g_bottom_draw = g_ss.stage(g_bottom_staged, now_ms());
    if (g_bottom_staged.kind == game::BottomView::kKeyboard) g_osk.clear_dirty();
}

// The INFO tab's figures, as the AOT build's app writes its own (ctr_game.cpp's show_stats), for
// what the red build has: the game's time, the frames, the game's arena and malloc beside it.
// Every tenth second they go to the log too.
void show_stats(float fps, float draw_ms, float worst_ms)
{
    unsigned reserved, committed, most, arena, used, heap;
    red_memory(&reserved, &committed, &most, &arena, &used, &heap);
    const uint64_t t = now_ms() / 1000;
    char line[8][48];
    std::snprintf(line[0], 48, "3ds-d2 (RED)  game time %02u:%02u:%02u", (unsigned)(t / 3600), (unsigned)(t / 60 % 60), (unsigned)(t % 60));
    std::snprintf(line[1], 48, "fps %5.1f   worst frame gap %6.1f ms", fps, worst_ms);
    std::snprintf(line[2], 48, "draw %5.2f ms c%d skip %u frames %u", draw_ms, present::render_core() < 0 ? 0 : present::render_core(),
                  (unsigned)present::frames_skipped(), (unsigned)present::total_frames());
    std::snprintf(line[3], 48, "arena reserved %6u pk %6u KiB", reserved, most);
    std::snprintf(line[4], 48, "arena committed %5u of %6u KiB", committed, arena);
    std::snprintf(line[5], 48, "malloc     %6u/%6u KiB", used, heap - arena);
    // (Not the system's count of the application's free memory, as the AOT build's line has: with
    // the heap sized to all the program was given, Azahar's count goes below zero.)
    std::snprintf(line[6], 48, "linear free %5u KiB", (unsigned)(linearSpaceFree() >> 10));
    std::vector<game::BottomView::Line> lines;
    for (int i = 0; i < 7; i++) {
        lines.push_back({line[i], 0xFFFF});
    }
    g_ss.set_stats(std::move(lines));
    static unsigned n;
    if (n++ % 10 == 0)
        std::printf("red: frames: %.1f a second, %.1f ms to draw one, the longest gap %.0f ms; arena %u KiB reserved, malloc %u KiB\n", fps, draw_ms,
                    worst_ms, reserved, used);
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
    red_bottom_shown(bottom);
    r.drawn = true;
    return r;
}

}   // namespace red
