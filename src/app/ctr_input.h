// The app's input: the console's controls to the port's controls
// (src/app/ctr_input.cpp).
//
// Moved out of src/app/ctr_game.cpp (issue #206): what takes the pad to the
// port's controls stands here, on its own, knowing nothing of the guest (no
// d2rt::Cpu, no plugy; of the runtime only rt_host.h, for rt::input_key).
// The shell (ctr_game.cpp) hands over the objects the unit works on (Shell)
// and what a poll does on the guest's account, as callbacks (Hooks), set
// once in setup() before the first poll. What the poll writes into the
// presentation's Options (the zoom, the frame lock's in-game flag, the 3D
// mode's world flag) it writes directly, through present::options().
//
// The pad is read as HID has it (read_pad), every 4 ms on the second core
// while one is free (the sampler thread, issue #118), each reading into a
// PadHistory so that a press shorter than a frame reaches the game; the
// message pump (poll) takes what to apply and applies each reading
// (apply_pad): autoplay's scripted pad until the player touches anything,
// the on-screen keyboard's pump, the bottom screen's taps, the controls'
// own turn (the cursor, the auto-target, the item picker), and the requests
// they raise (a screenshot, the keyboard, the bottom screen's tabs).
#ifndef D2_APP_CTR_INPUT_H
#define D2_APP_CTR_INPUT_H

#include "game/controls.h"   // game::Pad (the map_places hook takes one by reference), game::AimSettings

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <string>

namespace game {
class SecondScreen;
class Osk;
class Autoplay;
class ItemPicker;
}  // namespace game

namespace input {

// The objects the unit works on, owned by the shell (ctr_game.cpp) and
// handed over once, before the first poll. `settings` is the auto-target's
// (auto_target.h's AimSettings), as the AIM tab last left them; `play_now`
// is the GAMEPLAY page's rows in effect; `autoplay_on` is whether a script
// drives the pad until the first physical input.
struct Shell {
    game::Controls *controls = nullptr;
    game::SecondScreen *screen = nullptr;
    game::Osk *osk = nullptr;
    game::Autoplay *autoplay = nullptr;
    game::ItemPicker *picker = nullptr;
    game::AimSettings *settings = nullptr;
    const std::atomic<uint32_t> *play_now = nullptr;
    bool *autoplay_on = nullptr;
};

// The shell's own parts of a poll, and what the guest's account of one
// needs. Set by ctr_game.cpp (setup) before the first poll; called on the
// game's thread.
struct Hooks {
    // The shell's service (apt_service): the HOME menu, the storage, the
    // settings' save. False: the app is closing; the pump stops.
    std::function<bool()> service;

    // The bot port's pump (game::bot_port_pump with the guest's CPU,
    // issue #189): the guest's account, with the shell.
    std::function<void()> bot_port_pump;

    // The game's clock now (rt::now_ms), for the pad readings' times.
    std::function<uint64_t()> now_ms;

    // A line for game.log (rt::logf).
    std::function<void(const char *line)> log;

    // A line for the screen and the log (status).
    std::function<void(const char *line)> show_status;

    // A profiler run asked for by the script ("profile <names>"): started
    // or stopped at the next heartbeat, as by its button.
    std::function<void(const std::string &arg)> autoplay_profile;

    // An item's description for PANEL and ZOOM (depth_tags.h's tip_rect,
    // which the red build compiles since the 3D mode, its item_tip answer still empty): asked of the game only
    // while they would show it.
    std::function<void(uint64_t now)> item_tip;

    // CONTROLS' "Map places" (issue #208, journey.h's MapPlaces, outside
    // the units the red build compiles): the MAP page's list, and the pad
    // held for a walk to one.
    std::function<void(game::Pad &pad, bool in_game, bool panel_open, uint64_t now)> map_places;

    // The aim settings changed on the AIM tab: applied to the controls
    // (apply_controls, which also runs from the GAMEPLAY page and main).
    std::function<void()> apply_controls;

    // A change on the bottom screen: saved about a second after the last.
    std::function<void()> settings_changed;

    // PlugY's notices and the shell's own (plugy::, uds::, rt::net_*): the
    // open panel's row of buttons, its pages of text, a notice.
    std::function<void()> notices;

    // A screenshot asked for (L+R+Select, a script's "shot"): the request
    // stays with the shell (the presentation's take_shot_request reads it).
    std::function<void()> request_shot;

    // The screenshot's result, shown once it is saved (the state stays
    // with the shell).
    std::function<void()> shot_result;

    // The profiler's controls trace: what the pad's part cost the game's
    // thread (game::controls_trace() gates it inside). `pad_t0_us` was
    // taken before the readings were applied; `readings` is how many.
    std::function<void(uint64_t pad_t0_us, size_t readings)> controls_cost;
};

// The shell's objects and parts, once, before the first poll.
void setup(const Shell &shell, const Hooks &hooks);

// The runtime's poll callback: the pad's readings applied to the controls.
void poll();

// The sampler thread on the second core (issue #118): the pad read every
// 4 ms into the history, so a press shorter than a frame reaches the game.
void start_input_sampler();
void stop_input_sampler();

// The readings since the last take forgotten (back from the HOME menu or
// sleep: what was pressed there wasn't the game's).
void reset_pad_history();

}  // namespace input

#endif
