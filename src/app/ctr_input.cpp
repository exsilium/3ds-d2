// The app's input: the console's controls to the port's controls
// (src/app/ctr_input.h says what this unit is and what stays with the shell).
#include "app/ctr_input.h"

#include "app/ctr_present.h"   // present::options(), present::host_us(), present::render_core()
#include "game/autoplay.h"
#include "game/d2_state.h"
#include "game/d2_units.h"
#include "game/item_pick.h"
#include "game/osk.h"
#include "game/pad_history.h"
#include "game/second_screen.h"
#include "runtime/rt_host.h"   // rt::input_key: the only runtime call this unit makes

#include <3ds.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <vector>

namespace input {

namespace {

Shell g_shell;
Hooks g_hooks;

// The pad as HID has it now. Called by the input sampler alone while it
// runs (hidScanInput isn't for two threads), else by poll().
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
        if (k & m.key)
            pad.held |= m.bit;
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

// Issue #118: the pad read every 4 ms on the second core, each reading into
// g_pad_history, so that a press shorter than a frame reaches the game (its
// message pump reads input once a frame). Without a second core, poll()
// reads the pad itself, as before; the history then never replays.
Thread g_input_thread = nullptr;
volatile bool g_input_stop = false;
uint32_t g_input_replays = 0;

game::PadHistory g_pad_history;   // issue #118: the pad's readings between two pumps (poll)

void input_main(void *)
{
    while (!g_input_stop) {
        g_pad_history.push(read_pad(), osGetTime());   // the host's clock: the game's is the game thread's
        svcSleepThread(4000000);
    }
}

// One reading of the pad, applied as poll() applied its one reading before
// issue #118; `now` is when it was read, `last` whether it is the pump's
// latest.
void apply_pad(game::Pad pad, uint64_t now, bool last)
{
    game::Controls &controls = *g_shell.controls;
    game::SecondScreen &ss = *g_shell.screen;
    const game::GameState gs = game::read_game_state();
    // Autoplay drives the pad until the player touches anything.
    if (*g_shell.autoplay_on) {
        if (pad.held || pad.touching || std::abs(pad.circle_x) > 40 || std::abs(pad.circle_y) > 40 ||
            std::abs(pad.cstick_x) > 40 || std::abs(pad.cstick_y) > 40) {
            *g_shell.autoplay_on = false;
            g_hooks.log("autoplay stopped: physical input");
        } else if (last && g_shell.autoplay->active()) {   // the script steps once a pump
            bool shot = false;
            pad = g_shell.autoplay->step(now, controls, shot, gs);
            if (shot)
                g_hooks.request_shot();
            // A profiler run from the script: started or stopped at the next
            // heartbeat, as by its button.
            std::string prof;
            if (g_shell.autoplay->take_profile(prof))
                g_hooks.autoplay_profile(prof);
        }
    }
    g_shell.autoplay->take_finished();   // a script's verdict in the log, once (issue #67)
    // The keyboard's part (osk.h's OskPump, the lane's too): opened by a newly focused text field,
    // and while open it has the touch screen and the buttons.
    static game::OskPump osk_pump;
    osk_pump.step(*g_shell.osk, pad, gs.edit_focus, now, game::SecondScreen::kOskY);
    g_hooks.item_tip(now);
    ss.update(pad, gs, controls.cursor_x(), controls.cursor_y(), now);
    if (ss.take_aim_changed()) {
        // AIM > SETTINGS: the auto-target runs with the new value at once.
        *g_shell.settings = ss.aim_settings();
        g_hooks.apply_controls();
    }
    if (ss.take_settings_changed())
        g_hooks.settings_changed();   // written by apt_service once the taps stop
    controls.set_context(gs.in_game, gs.panel_open, gs.ui, gs.in_game && game::holding_item());
    present::options().lock_in_game.store(gs.in_game, std::memory_order_relaxed);
    present::options().stereo_world.store(gs.in_game && !gs.panel_open, std::memory_order_relaxed);   // the 3D experiment: depth only there
    g_hooks.map_places(pad, gs.in_game, gs.panel_open, now);
    controls.update(pad, now);
    if (controls.take_zoom_toggle())
        present::options().zoom = !present::options().zoom;
    ss.request(controls.take_bottom_request());   // Select + D-pad
    {   // the item pickup helper (issue #174, item_pick.h): the GAMEPLAY page's two rows
        game::ItemPicker &picker = *g_shell.picker;
        const uint32_t play = g_shell.play_now->load(std::memory_order_relaxed);
        // (With skills on the buttons the helper's buttons are ZR's: on with them, issue #208.)
        const bool buttons = (play & game::kPlayItemButtons) != 0 || game::pad_effective(*g_shell.settings).skill_buttons,
                   list = (play & game::kPlayItemList) != 0;
        picker.set_options(buttons, list);
        controls.set_item_buttons(buttons);
        const int script_row = g_shell.autoplay->take_pick_item(), tapped = ss.take_item_tap();
        if (script_row >= 0 || tapped >= 0)
            picker.pick_row(script_row >= 0 ? script_row : tapped);
        picker.step(controls, gs, now);
        std::vector<game::BottomView::ItemRow> rows;
        if (list) {
            const std::vector<game::GroundItem> items = picker.rows();
            const bool no_gold = (play & game::kPlayGoldPickup) != 0;   // gold picks itself up
            for (size_t i = 0; i < items.size(); i++) {
                if (items[i].gold && no_gold)
                    continue;
                game::BottomView::ItemRow r;
                r.name = items[i].name;
                r.quality = items[i].quality;
                r.grey = items[i].grey;
                r.chosen = (int)i == picker.chosen();
                r.steps = (int)(items[i].distance + 0.5f);
                r.row = (int)i;
                rows.push_back(r);
            }
        }
        ss.set_item_rows(rows);
    }
    g_hooks.notices();
    if (controls.take_keyboard_request()) {   // R+Select
        // In the game world with no chat line open (the game's panel 5), the chat line first: one
        // shortcut writes a line of chat or a command (issue #175). OK sends it.
        if (gs.in_game && !(gs.ui >> 5 & 1) && !g_shell.osk->is_open()) {
            rt::input_key(0x0D, true);
            rt::input_key(0x0D, false);
        }
        g_shell.osk->open();
    }
    if (controls.take_screenshot_request())   // L+R+Select
        g_hooks.request_shot();
}

}  // namespace

void setup(const Shell &shell, const Hooks &hooks)
{
    g_shell = shell;
    g_hooks = hooks;
}

void start_input_sampler()
{
    if (g_input_thread || present::render_core() < 0)   // a core of its own only: PadHistory's lock spins
        return;
    s32 prio = 0x30;
    svcGetThreadPriority(&prio, CUR_THREAD_HANDLE);
    g_input_stop = false;
    g_input_thread = threadCreate(input_main, nullptr, 4 * 1024, prio - 3, present::render_core(), false);
    char line[96];
    std::snprintf(line, sizeof line, "input: %s",
                  g_input_thread ? "the pad read every 4 ms on its own thread" : "read at the message pump");
    g_hooks.show_status(line);
}

void stop_input_sampler()
{
    if (!g_input_thread)
        return;
    g_input_stop = true;
    threadJoin(g_input_thread, U64_MAX);
    threadFree(g_input_thread);
    g_input_thread = nullptr;
}

void reset_pad_history()
{
    g_pad_history.reset();
}

void poll()
{
    if (!g_hooks.service())
        return;
    g_hooks.bot_port_pump();
    if (!g_input_thread)
        g_pad_history.push(read_pad(), osGetTime());
    static std::vector<game::PadSample> samples;
    const size_t replayed = g_pad_history.take(samples);
    // The readings' times on the game's clock: the latest at now, as when
    // the pump read the pad itself, the earlier ones as much before it.
    const uint64_t now = g_hooks.now_ms(), latest = samples.empty() ? 0 : samples.back().ms;
    for (game::PadSample &s : samples)
        s.ms = now - std::min<uint64_t>(now, latest - s.ms);
    if (replayed && ++g_input_replays <= 10) {
        char line[160];
        std::snprintf(line, sizeof line, "input: a press shorter than a pump replayed (%u changes since the last)%s",
                      (unsigned)replayed, g_input_replays == 10 ? "; the next ones not logged" : "");
        g_hooks.log(line);
    }
    g_shell.controls->begin_pump();
    const uint64_t pad_t0 = present::host_us();
    for (size_t i = 0; i < samples.size(); i++)
        apply_pad(samples[i].pad, samples[i].ms, i + 1 == samples.size());
    // What the pad's part costs the game's thread, with the controls' trace
    // on (the profiler's trace, with the shell).
    g_hooks.controls_cost(pad_t0, samples.size());
    g_hooks.shot_result();
}

}  // namespace input
