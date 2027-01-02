// The app's settings: settings.txt read at the start and written back when
// the bottom screen changes (src/app/ctr_settings.h says what this unit is
// and what stays with the shell).
#include "app/ctr_settings.h"

#include "app/ctr_present.h"   // present::options() (copycheck=, locktest=)
#include "game/controls.h"
#include "game/d2_menus.h"     // game::game_menu_world()
#include "game/d2_units.h"     // game::game_aim_world()
#include "game/item_pick.h"    // game::set_item_scan()
#include "game/second_screen.h"
#include "game/settings_file.h"

#include <3ds.h>   // osGetTime

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

namespace settings {

namespace {

Shell g_shell;
Hooks g_hooks;

Knobs g_knobs;

// The auto-target on A and B (game/auto_target.h): off unless aim=1 (the AIM tab's first row), every
// number in settings.txt as aim=, aim_a_mode=... (game/aim_settings.h lists
// them), read at the start and written back so they can be edited.
// On in a new install (issue #208; off at first, until it had been played with): "Pad controls"
// and under it every option but Loot. Off, the controls are as they were before it.
// The menus' flicks are on by themselves (menunav=1), whatever that switch is.
game::AimSettings g_aim = [] {
    game::AimSettings s;
    s.pad = true;
    s.enabled = s.preview = s.menu_nav = s.skill_buttons = s.run_tilt = s.walk_native = s.map_places = true;
    // A takes no item off the ground (CONTROLS' "Loot"): in a fight what falls would be taken between
    // two enemies. Items are ZR's with the skill buttons, Y's without.
    s.loot = false;
    return s;
}();

// Menus by flicks of the pad (menunav=, a row of the CONTROLS page's): read by the frame's thread.
bool g_menu_nav_on = false;

// A change on the bottom screen is saved about a second after the last one
// (settings_file.h), not at once: a run of taps costs one SD card write on
// the game's core instead of one each. Host clock (osGetTime), ms.
game::SettingsSaveDelay g_save_delay;

// What the controls run with: nothing of it with "Pad controls" off, and gold left to GAMEPLAY's
// gold pickup while that is on.
game::AimSettings controls_now()
{
    game::AimSettings s = game::pad_effective(g_aim);
    s.leave_gold = (g_shell.screen->play_options() & game::kPlayGoldPickup) != 0;
    return s;
}

// settings.txt as the port sees it now: the port's own keys, in the order
// they are written (src/game/settings_file.h keeps every other line of the
// file as the player left it).
std::vector<game::SettingLine> port_settings_lines()
{
    game::SecondScreen &ss = *g_shell.screen;
    std::vector<game::SettingLine> lines = {
        {"stereomode", std::to_string(ss.stereo_mode())},
        {"stereomax", std::to_string(ss.stereo_max())},
        {"bottom", game::bottom_tab_name(ss.tab())},
        {"mapscale", std::to_string(ss.map_scale())},
        {"mapms", std::to_string((unsigned)ss.map_ms())},
        {"maphelp", ss.map_help() ? "1" : "0"},
        {"maplists", ss.map_lists() ? "1" : "0"},
        {"profile", game::profile_names(ss.profile_choice())},
        {"tracewrites", game::trace_writes_info(ss.trace_writes()).name},
        {"port", game::port_names(ss.port_options())},
        {"play", game::play_names(ss.play_options(), ss.play_numbers())},
    };
    game::aim_settings_lines(g_aim, lines);
    return lines;
}

// Writes settings.txt. The file is read first and only the port's own lines
// change: the keys the port reads but never writes (bgquantum=, stormrate=,
// stallms=, aotfns=, classahead=, ...), comments and anything else stay where they were.
void save_settings()
{
    std::string old_text;
    if (FILE *f = std::fopen(g_shell.path, "r")) {
        char chunk[512];
        size_t got;
        while ((got = std::fread(chunk, 1, sizeof chunk, f)) > 0 && old_text.size() < 64 * 1024)
            old_text.append(chunk, got);
        std::fclose(f);
    }
    const std::string new_text = game::merge_settings_text(old_text, port_settings_lines());
    if (FILE *f = std::fopen(g_shell.path, "w")) {
        std::fwrite(new_text.data(), 1, new_text.size(), f);
        std::fclose(f);
    }
}

}  // namespace

void setup(const Shell &shell, const Hooks &hooks)
{
    g_shell = shell;
    g_hooks = hooks;
}

Knobs &knobs() { return g_knobs; }

game::AimSettings &aim() { return g_aim; }

bool menu_nav_on() { return __atomic_load_n(&g_menu_nav_on, __ATOMIC_RELAXED); }

void note_change() { g_save_delay.note_change(osGetTime()); }

void apply_controls()
{
    game::Controls &controls = *g_shell.controls;
    const game::AimSettings s = controls_now();
    controls.set_auto_target(s, &game::game_aim_world());
    // (The menus' flicks: off, the controls and the frame are not touched by them.)
    __atomic_store_n(&g_menu_nav_on, s.menu_nav, __ATOMIC_RELAXED);
    controls.set_menu_nav(s.menu_nav ? &game::game_menu_world() : nullptr);
    // The items on the ground are read for the helper's buttons, which skills on the buttons has on ZR.
    game::set_item_scan((g_shell.screen->play_options() & (game::kPlayItemButtons | game::kPlayItemList)) != 0 || s.skill_buttons);
}

void load()
{
    game::SecondScreen &ss = *g_shell.screen;
    FILE *f = std::fopen(g_shell.path, "r");
    if (!f) {
        ss.set_map_help(true);   // the first start: the controls (HELP), until the corner button is tapped
        ss.take_settings_changed();
        return;
    }
    char line[512], value[32];   // play= names every gameplay row that is on (PlugY's are many)
    while (std::fgets(line, sizeof line, f)) {
        game::BottomTab tab;
        if (std::sscanf(line, "bottom=%31s", value) == 1 && game::bottom_tab_from_name(value, tab))
            ss.set_tab(tab);
        else if (std::sscanf(line, "mapscale=%31s", value) == 1)
            ss.set_map_scale(std::atoi(value));
        else if (std::sscanf(line, "mapms=%31s", value) == 1)
            ss.set_map_ms((uint32_t)std::atoi(value));
        else if (std::sscanf(line, "maphelp=%31s", value) == 1)
            ss.set_map_help(std::atoi(value) != 0);
        else if (std::sscanf(line, "maplists=%31s", value) == 1)
            ss.set_map_lists(std::atoi(value) != 0);
        else if (std::sscanf(line, "stereomode=%31s", value) == 1)   // the 3D experiment's two (game/stereo.h)
            ss.set_stereo_mode(std::atoi(value));
        else if (std::sscanf(line, "stereomax=%31s", value) == 1)
            ss.set_stereo_max(std::atoi(value));
        else if (std::strncmp(line, "profile=", 8) == 0)   // the profiler run's checklist ("" = nothing ticked)
            ss.set_profile_choice(game::profile_bits(line + 8));
        else if (std::strncmp(line, "tracewrites=", 12) == 0)   // ...and how its traces are written (issue #66)
            ss.set_trace_writes(game::trace_writes_from_name(line + 12));
        else if (std::strncmp(line, "bgquantum=", 10) == 0)   // a measurement's, not written back
            g_knobs.background_quantum = (uint32_t)std::strtoul(line + 10, nullptr, 10);
        else if (std::strncmp(line, "bgslice=", 8) == 0)
            g_knobs.background_slice_us = (uint32_t)std::strtoul(line + 8, nullptr, 10);
        else if (std::strncmp(line, "aotfns=", 7) == 0) {   // a measurement's (Azahar), issue #115: D2_AOT_FNS
            unsigned first = 0, last = 0;
            if (std::sscanf(line + 7, "%u-%u", &first, &last) == 2)
                g_hooks.set_aot_fns(first, last);
        } else if (std::strncmp(line, "aotmin=", 7) == 0)   // issue #115: the probe's threshold, in us
            g_hooks.set_aot_min_us(std::atof(line + 7));
        else if (std::strncmp(line, "stallms=", 8) == 0)
            g_knobs.stall_ms = (uint32_t)std::strtoul(line + 8, nullptr, 10);
        else if (std::strncmp(line, "sdmodel=", 8) == 0) {
            unsigned f = 0, k = 170, s = 20;
            if (std::sscanf(line + 8, "%u,%u,%u", &f, &k, &s) == 1 && f == 1)
                f = 7000;   // "sdmodel=1": the default
            g_knobs.sd_model[0] = f, g_knobs.sd_model[1] = k, g_knobs.sd_model[2] = s;
        } else if (std::strncmp(line, "stormrate=", 10) == 0)
            g_knobs.storm_rate_kib = (uint32_t)std::strtoul(line + 10, nullptr, 10);
        else if (std::strncmp(line, "stormdirect=", 12) == 0)
            g_knobs.storm_direct = std::atoi(line + 12) != 0;
        else if (std::strncmp(line, "port=", 5) == 0)   // the OPTIONS page's ticks (port_options.h)
            ss.set_port_options(game::port_bits(line + 5));
        else if (std::strncmp(line, "play=", 5) == 0)   // the GAMEPLAY page's (play_options.h)
        {
            ss.set_play_options(game::play_bits(line + 5));
            ss.set_play_numbers(game::play_numbers(line + 5));
        }
        else if (std::strncmp(line, "aimtrace=", 9) == 0)   // the controls' "aim:", "walk:" and "menu:" lines (issue #208)
            game::controls_trace() = g_knobs.aim_trace = std::atoi(line + 9) != 0;
        else if (std::strncmp(line, "nettrace=", 9) == 0)   // each of the game's socket calls in the log (issue #178)
            g_knobs.net_trace = std::atoi(line + 9) != 0;
        else if (std::strncmp(line, "wireless=", 9) == 0)   // a measurement's line for GAMEPLAY's "wireless" (issue #178)
            ss.set_play_options(std::atoi(line + 9) ? ss.play_options() | game::kPlayWireless
                                                    : ss.play_options() & ~game::kPlayWireless);
        else if (std::strncmp(line, "copycheck=", 10) == 0)   // a measurement's (Azahar), issue #80
            present::options().copy_check = std::atoi(line + 10) != 0;
        else if (std::strncmp(line, "bigroomtest=", 12) == 0)   // issue #153: the room made for a large sprite, at every one
            g_hooks.set_big_room_test(std::atoi(line + 12) != 0);
        else if (std::strncmp(line, "monsterpace=", 12) == 0)   // issue #153: 0 for a run to compare
            g_knobs.monster_pace = std::atoi(line + 12) != 0;
        else if (std::strncmp(line, "botport=", 8) == 0)
            g_knobs.bot_port = (uint32_t)std::atoi(line + 8);
        else if (std::strncmp(line, "beyondmb=", 9) == 0)
            g_knobs.beyond_mb = (uint32_t)std::atoi(line + 9);
        else if (std::strncmp(line, "spritemb=", 9) == 0)
            g_knobs.sprite_mb = (uint32_t)std::atoi(line + 9);
        else if (std::strncmp(line, "poolblock=", 10) == 0)   // task 99, row D5: the pool's block size, KiB
            g_knobs.pool_block_kib = (uint32_t)std::atoi(line + 10);
        else if (std::strncmp(line, "drawmiss=", 9) == 0)
            g_knobs.draw_miss = std::atoi(line + 9) != 0;
        else if (std::strncmp(line, "soundfirst=", 11) == 0)
            g_knobs.sound_first = std::atoi(line + 11) != 0;
        else if (std::strncmp(line, "classahead=", 11) == 0)
            g_knobs.class_ahead = std::atoi(line + 11) != 0;
        else if (std::strncmp(line, "playermodes=", 12) == 0)   // issue #153: 0, 1 or 2
            g_knobs.player_modes = std::atoi(line + 12);
        else if (std::strncmp(line, "spritekeep=", 11) == 0)
            g_knobs.sprite_keep_kib = std::min<uint32_t>((uint32_t)std::strtoul(line + 11, nullptr, 10), 4096);
        else if (std::strncmp(line, "spritesahead=", 13) == 0)   // issue #153: 0 for a run to compare
            g_knobs.sprites_ahead = std::atoi(line + 13) != 0;
        else if (std::strncmp(line, "spriteheaders=", 14) == 0)   // issue #153: 0 for a run to compare
            g_knobs.sprite_headers = std::atoi(line + 14) != 0;
        else if (std::strncmp(line, "soundprotect=", 13) == 0)   // 0: a sound still loading freed for another's room, as the game does
            g_hooks.set_sound_protect(std::atoi(line + 13) != 0);
        else if (std::strncmp(line, "soundkib=", 9) == 0)   // a measurement's: the game's sound memory this small
            g_hooks.set_sound_limit_test((uint32_t)std::atoi(line + 9) << 10);
        else if (std::strncmp(line, "sounddefer=", 11) == 0)   // issue #153: 0 for a run to compare
            g_knobs.sound_defer = std::atoi(line + 11) != 0;
        else if (std::strncmp(line, "stoptest=", 9) == 0)   // a stop as a test (issue #139)
            g_knobs.stop_test_s = (uint32_t)std::atoi(line + 9);
        else if (std::strncmp(line, "locktest=", 9) == 0)   // the frame lock against the host clock (Azahar), issue #86
            present::options().lock_test = std::atoi(line + 9) != 0;
        else if (std::strncmp(line, "drawphases=", 11) == 0)   // the draw natives timed (issue #80)
            g_hooks.draw_phases_set(std::atoi(line + 11) != 0);
        else if ((std::strncmp(line, "aim", 3) == 0 || std::strncmp(line, "menunav=", 8) == 0 || std::strncmp(line, "skillpad=", 9) == 0 ||
                  std::strncmp(line, "runtilt=", 8) == 0 || std::strncmp(line, "walknative=", 11) == 0 ||
                  std::strncmp(line, "mapplaces=", 10) == 0 || std::strncmp(line, "padcontrols=", 12) == 0 ||
                  std::strncmp(line, "menu_repeat_ms=", 15) == 0 || std::strncmp(line, "panel_walk_ms=", 14) == 0) && game::parse_aim_setting(line, g_aim)) {
        }

    }
    std::fclose(f);
    ss.take_settings_changed();
}

// Called from the session's service (every 50 ms, also while a level loads): writes
// settings.txt once the changes have stopped. Never while the HOME menu has
// the SD card (the storage is closed then; close_storage saved first).
void save_when_due()
{
    if (!*g_shell.storage_closed && g_save_delay.due(osGetTime())) {
        save_settings();
        g_save_delay.saved();
    }
}

// Writes a change still waiting, now: before the HOME menu takes the SD
// card, and when the game ends, so nothing tapped just before is lost.
void save_now_if_pending()
{
    if (!*g_shell.storage_closed && g_save_delay.pending()) {
        save_settings();
        g_save_delay.saved();
    }
}

}  // namespace settings
