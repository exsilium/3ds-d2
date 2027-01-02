#include "red/red_bot.h"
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
// nothing yet: the item's description for
// PANEL and ZOOM, the map's places, the profiler's rows.
#include "red/red_reads.h"
#include "red/red_pacing.h"
#include "app/ctr_bottom.h"
#include "app/ctr_bot.h"
#include "app/ctr_input.h"
#include "app/ctr_netplay.h"
#include "app/ctr_top_screen.h"
#include "app/ctr_session.h"
#include "app/ctr_uds.h"
#include "app/ctr_settings.h"
#include "app/ctr_sondiag.h"
#include "app/ctr_stats.h"
#include "game/aim_settings.h"
#include "game/automap.h"
#include "game/autoplay.h"
#include "game/controls.h"
#include "game/sound_defer.h"
#include "game/storm_reads.h"
#include "game/port_options.h"
#include "game/d2_menus.h"
#include "game/d2_state.h"
#include "game/d2_units.h"
#include "game/gold_pickup.h"
#include "game/item_pick.h"
#include "game/osk.h"
#include "game/second_screen.h"
#include "game/depth_tags.h"
#include "plugy/stash.h"
#include "red/red_shell.h"
#include "runtime/cpu.h"
#include "runtime/rt_host.h"

#include <3ds.h>

#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include "red_core.h"

namespace tls {
int console_sockets_acquire();   // ctr_tls.cpp
}   // namespace tls

namespace {

game::Controls g_controls;
game::SecondScreen g_ss;
game::Osk g_osk;
game::Autoplay g_autoplay;
game::ItemPicker g_item_picker;
std::atomic<uint32_t> g_play_now{0};
bool g_autoplay_on;
uint32_t g_prof_on, g_heap_room = ~0u, g_heap_room_low = ~0u, g_heap_refused, g_heap_refused_first;
uint64_t g_base_us;   // the port's clock: from the first pump with the game's window there

uint64_t now_ms() { return g_base_us ? (rt::now_us() - g_base_us - game::bot::paused_us()) / 1000 : 0; }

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
    shell.settings = &settings::aim();
    shell.play_now = &g_play_now;
    shell.autoplay_on = &g_autoplay_on;
    input::Hooks h;
    h.service = session::apt_service;   // HOME, the settings' save, the close
    h.bot_port_pump = [] {
        bot::follow(g_ss, (g_ss.port_options() & game::kPortBotPort) != 0);
        static d2rt::Cpu cpu;
        game::bot_port_pump(cpu);
        game::bot::after_pump();
    };
    h.now_ms = now_ms;
    h.log = [](const char *line) { std::printf("%s\n", line); };
    h.show_status = [](const char *line) { std::printf("%s\n", line); };
    h.autoplay_profile = [](const std::string &) {};
    h.item_tip = [](uint64_t) {};
    h.map_places = [](game::Pad &, bool, bool, uint64_t) {};
    h.apply_controls = settings::apply_controls;
    h.settings_changed = settings::note_change;   // written about a second after the last tap (the pump, below)
    h.notices = netplay::notices;   // the app's own unit (ctr_netplay.cpp), as the AOT build's hook
    // Proposal 72: the autoplay's shot verb also asks the scripted run's frame capture (the
    // Win32Posix layer's Win32Posix_TakeShotRequest), so a step takes a picture at the verified
    // game state it reached, saved as a BMP the run's harness collects with the script's shots.
    h.request_shot = [] {
        session::request_shot();
        if (!g_autoplay_on)   // (a person's screenshot is the session's alone: the Camera album)
            return;
        static unsigned n = 0;
        char path[64];
        std::snprintf(path, sizeof path, "auto-%03u.bmp", n++);
        RedScriptShot(path);
    };
    h.shot_result = session::shot_result;
    h.controls_cost = [](uint64_t, size_t) {};
    input::setup(shell, h);
    // The port's settings (sdmc:/3ds/3ds-d2/settings.txt, the AOT build's file too: an option
    // chosen in either build is the other's), the bottom screen's view and the INFO tab's figures:
    // the app's own units, handed the red build's objects.
    {
        red::install_stash(g_ss);
        red::install_panels(g_ss);
        red::install_extras(g_ss);   // PlugY's extras, the World Event and the Uber Quest (task 31)
        red::install_events(g_ss);
        red::install_gold();   // the gold pickup's native (task 63); its row is followed below
    }
    {
        stats::Shell st;
        st.screen = &g_ss;
        st.prof_on = &g_prof_on;
        st.autoplay_on = &g_autoplay_on;
        st.heap_room = &g_heap_room;
        st.heap_room_low = &g_heap_room_low;
        st.heap_refused = &g_heap_refused;
        st.heap_refused_first = &g_heap_refused_first;
        stats::Hooks sk;
        sk.memory_lines = [] {   // this core's memory: the game's arena, and malloc beside it
            unsigned reserved, committed, most, arena, used, heap;
            red_memory(&reserved, &committed, &most, &arena, &used, &heap);
            char a[48], b[48];
            std::snprintf(a, sizeof a, "arena rsv  %6u pk %6u cmt %6u", reserved, most, committed);
            std::snprintf(b, sizeof b, "arena size %6u malloc %6u/%6u", arena, used, heap - arena);
            return std::vector<std::string>{a, b};
        };
        sk.cache_lines = [] { return std::vector<std::string>{}; };
        sk.hitch = [](stats::HitchPhase, stats::GuestHitch &) {};
        stats::setup(st, sk);
    }
    settings::apply_controls();
    session::install_apt_hook();
    // The network, as the AOT build brings it up (ctr_game.cpp): the socket service and its buffer
    // are taken at the first socket the game asks for, the TCP/IP menu's.
    rt::net_enable(true, settings::knobs().net_trace, [] {
        const int r = tls::console_sockets_acquire();
        if (r)
            session::logline(r == 1 ? "network: no memory for the socket service's buffer" : "network: the socket service did not start");
        return r == 0;
    });
    // The network game's hello and rows (issue #178), the app's own unit as the AOT build uses it
    // (ctr_game.cpp): this console's rows said in its hello, the host's read when joined, the rows in
    // effect written where the input reads them. What applying them does on this core's account: the
    // controls' options and the gold pickup's row (as ctr_game.cpp's netplay_rows_applied does;
    // PlugY's own rows are followed by its glue at each server frame, src/red/red_extras.cpp).
    {
        netplay::Shell ns;
        ns.screen = &g_ss;
        ns.play_now = &g_play_now;
        netplay::Hooks nh;
        nh.apply_rows = [](uint32_t play, const game::PlayNumbers &) {
            game::set_gold_pickup((play & game::kPlayGoldPickup) != 0);
            settings::apply_controls();
        };
        netplay::setup(ns, nh);
        topscreen::Hooks th;   // this core takes the depth tags in the renderer's slots (red_depth.cpp)
        th.depth_tags_want = [](int want) { red_depth_present(want); };
        topscreen::setup(&g_ss, th);
        uds::enable();   // the local wireless carrier (ctr_uds.cpp), used when GAMEPLAY's wireless row is on
        netplay::start();
    }
    load_autoplay();
    std::printf("red: render core at input setup: %d\n", present::render_core());
}

void pump()
{
    if (!red_input_ready()) return;
    if (!g_base_us) {
        game::bot::install_clock();
        g_base_us = rt::now_us();
        setup();
    }
    static uint64_t last_ms;
    const uint64_t now = now_ms();
    if (now - last_ms < 8 && last_ms) return;   // the pump is asked many times a frame
    last_ms = now ? now : 1;
    // The GAMEPLAY page's rows in effect, for the input unit's item picker
    // (ctr_input.cpp reads play_now for kPlayItemButtons, kPlayItemList,
    // kPlayGoldPickup; the gold pickup itself is followed in apply_rows above).
    g_play_now.store(g_ss.play_options(), std::memory_order_relaxed);
    // The first pump can precede the first presented frame, which starts the renderer.
    static bool tried_sampler;
    if (!tried_sampler && present::render_core() >= 0) {
        tried_sampler = true;
        input::start_input_sampler();
    }
    static uint64_t last_scan;
    if (now - last_scan >= 200) {
        last_scan = now;
        d2rt::Cpu cpu;
        // item_scan builds each name in the 0x400 bytes below the guest ESP.
        uint32_t scratch[0x400 / sizeof(uint32_t)];
        cpu.set_reg(d2rt::R_ESP, (uintptr_t)(scratch + 0x400 / sizeof(uint32_t)));
        game::item_scan(cpu, 0);   // client buckets only, no server lock in the message pump
    }
    input::poll();
}

struct Start {
    Start() { red_set_pump(pump); }
} g_start;

}   // namespace

namespace red {
void sprite_beat(unsigned free_kib);
void pool_beat();

game::SecondScreen &second_screen() { return g_ss; }
game::Osk &keyboard() { return g_osk; }

// Storm can queue its first read before the input pump runs.
void load_settings()
{
    settings::Shell ss;
    ss.screen = &g_ss;
    ss.controls = &g_controls;
    ss.storage_closed = session::storage_closed_flag();
    ss.path = "sdmc:/3ds/3ds-d2/settings.txt";
    settings::Hooks sh;
    sh.set_aot_fns = [](uint32_t, uint32_t) {};
    sh.set_aot_min_us = [](double) {};
    sh.set_big_room_test = [](bool) {};
    sh.set_sound_protect = game::set_sound_protect;
    sh.set_sound_limit_test = game::set_sound_limit_test;
    sh.draw_phases_set = [](bool) {};
    settings::setup(ss, sh);
    settings::load();
// Sound diagnostics (issue #206 row F3): a settings.txt key for a scripted
    // run, as the profiler's "sound clipping" row is on the AOT build (where
    // the INFO tab's checklist starts it). The shared unit's counters are fed
    // by the patch to DirectSound.cpp (tools/redivivus/patches/0020).
    {
        FILE *f = std::fopen("sdmc:/3ds/3ds-d2/settings.txt", "r");
        if (f) {
            char line[256];
            while (std::fgets(line, sizeof line, f)) {
                if (std::strncmp(line, "sondiag=", 8) == 0) {
                    sondiag::set_diag(std::atoi(line + 8) != 0);
                    break;
                }
            }
            std::fclose(f);
        }
    }
    if (settings::knobs().bot_port)
        g_ss.set_port_options(g_ss.port_options() | game::kPortBotPort);
    d2rt::Cpu reads;
    start_files(reads);
    game::install_sound_defer(reads, settings::knobs().sound_defer);
    const auto &k = settings::knobs();
    red::install_reads(reads, k.storm_direct, k.sound_first, k.storm_rate_kib << 10);
    red::install_pacing(reads, k.monster_pace, k.player_modes);
}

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
    // The network game's hello and rows (ctr_netplay.cpp), as ctr_game.cpp's own hook does.
    netplay::step();
    // The top screen's wide row and 3D mode (ctr_top_screen.cpp), as ctr_game.cpp's own hook does.
    topscreen::step();
    scan_files(g_ss.port_options() & game::kPortTilePrefetch);

    static int previous = -1;
    static uint64_t sampled;
    const int level = game::player_level();
    const uint64_t now_ms = osGetTime();
    if (level != previous || now_ms - sampled >= 250) {
        unsigned reserved, committed, most, arena, used, heap;
        red_memory(&reserved, &committed, &most, &arena, &used, &heap);
        if (level != previous)
            std::printf("red: area %d reserved %u committed %u malloc %u KiB\n", level, reserved, committed, used);
        static uint64_t last_beat;
        if (now_ms - last_beat >= 10000) {
            sprite_beat(arena - reserved);
            pool_beat();
            last_beat = now_ms;
        }
        previous = level;
        sampled = now_ms;
    }

    // The bottom screen's map (src/game/automap.cpp): the frame it takes the units' marks from,
    // and whether and how often it is wanted, as ctr_game.cpp's own hook says them.
    if (!f.yuv[0])
        game::bot_port_frame(f.pixels, f.width, f.height, f.stride, f.palette);
    game::automap_frame(f.pixels, f.width, f.height, f.stride);
    game::set_automap_capture(g_ss.wants_automap(), g_ss.map_ms(), g_ss.map_scale());
}

void stage_bottom(const rt::Frame &f) { bottom::stage(f); }

present::BottomDraw draw_bottom_view(const present::BottomFrame &frame)
{
    const present::BottomDraw r = bottom::draw_view(frame);
    if (r.drawn) red_bottom_shown(bottom::shown_buffer());   // (for the screens' test picture)
    red_capture_screens();
    return r;
}

void show_stats(float fps, float draw_ms, float worst_ms)
{
    stats::show_stats(fps, draw_ms, worst_ms);
    static unsigned n;   // every tenth second in the log too: a scripted run's figures
    if (n++ % 10 == 0) {
        // Sound diagnostics (issue #206 row F3): the sondiag line each 10 s
        // window, in the AOT build's own format, as its heartbeat logs it.
        char son[640];
        // The plain counters beside it, logged whatever the setting: they
        // answer whether the mixer runs at all, which the setting-gated
        // counters cannot.
        if (sondiag::raw_line(son, sizeof son) > 0)
            std::printf("[rt] %s\n", son);
        if (sondiag::diag_line(son, sizeof son) > 0)
            std::printf("[rt] %s%s\n", son, sondiag::limiter_on() ? " (limiter on)" : " (limiter off)");
        // The voices census (issue #206 row F1, task 113): the buffers playing
        // in the window, and how many of them are fed streams (music/ambience)
        // against one-shot effects — how the lines tell the two apart.
        if (sondiag::voices_line(son, sizeof son) > 0)
            std::printf("[rt] %s\n", son);
        file_lines();
        for (const auto &line : game::sound_defer_lines()) std::puts(line.c_str());
        red::pacing_lines();
        if (auto count = game::storm_sound_reads())
            std::printf("storm reads: %lu sounds given priority\n", (unsigned long)count);
        uint32_t worlds, calls, runs;
        game::depth_tags_stats(worlds, calls, runs);
        if (worlds) std::printf("red: depth: %lu worlds, %lu draws, %lu runs\n",
                                (unsigned long)worlds, (unsigned long)calls, (unsigned long)runs);
        std::printf("red: frames: %.1f a second, %.1f ms to draw one, the longest gap %.0f ms\n", fps, draw_ms, worst_ms);
    }
}

}   // namespace red
