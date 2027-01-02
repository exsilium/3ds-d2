// The app's settings: settings.txt read at the start and written back when
// the bottom screen changes (src/app/ctr_settings.cpp).
//
// Moved out of src/app/ctr_game.cpp (issue #206): the settings file is one
// file for both of the port's game cores (docs/red-parity.md row A2), so what
// reads and writes it stands here, on its own, knowing nothing of the guest
// (no d2rt::Cpu, no plugy; of the game only the units the red build compiles
// as they are — second_screen.h, aim_settings.h, settings_file.h). The shell
// (ctr_game.cpp) hands over the objects the settings work on (Shell) and
// answers what applying a setting does on the guest's account (Hooks), set
// once in setup() before load().
//
// settings.txt holds the bottom screen's tab and map size, the OPTIONS and
// GAMEPLAY pages' ticks, the profiler run's checklist and the auto-target's
// settings (aim_settings.h lists them), beside measurement keys the port
// reads but never writes (bgquantum=, stormrate=, ...). A change on the
// bottom screen is saved about a second after the last one
// (settings_file.h's SettingsSaveDelay), never while the HOME menu has the
// SD card. What the settings apply to the controls (apply_controls) is here
// too: it is what the file's aim= rows become in play.
#ifndef D2_APP_CTR_SETTINGS_H
#define D2_APP_CTR_SETTINGS_H

#include "game/aim_settings.h"   // game::AimSettings (the auto-target's settings, in the file)

#include <cstdint>
#include <functional>

namespace game {
class Controls;
class SecondScreen;
}  // namespace game

namespace settings {

// The other guest threads' slice (rt::RunOptions::background_quantum), in
// instructions; the frame thread keeps the scheduler's 300000. settings.txt's
// "bgquantum=" overrides it for a measurement (0: one slice for all).
constexpr uint32_t kBackgroundQuantum = 40000;
// ...and its time (rt::RunOptions::background_slice_us): "bgslice=" (0: none).
constexpr uint32_t kBackgroundSliceUs = 2000;

// The measurement keys' values, as load() read them (settings.txt's keys the
// port reads but never writes, beside the auto-target's). The shell reads
// them where it runs the game (ctr_game.cpp's main and install_native).
struct Knobs {
    uint32_t background_quantum = kBackgroundQuantum;   // bgquantum=
    uint32_t background_slice_us = kBackgroundSliceUs;  // bgslice=
    // Storm's direct reads (game::install_storm_direct_reads): "stormdirect=0"
    // leaves them queued, as the game does.
    bool storm_direct = true;
    // The read thread's rate limit (game::set_storm_read_rate): "stormrate=" in
    // KiB/s (256: the game's). The limit is on the loads no caller waits for,
    // which the deferred sounds and the monsters' sprites are: at 256 KiB/s a
    // sound asked for by a play took up to 20 s in a fight, at 4096 a fifth of
    // a second as a rule (issue #153).
    uint32_t storm_rate_kib = 4096;
    // The card's read time modelled (rt::set_sd_model, issue #166), in an
    // emulator only: there every run has it, so that a run on the desk shows the
    // frames a console's card would cost; on a console it is never on, whatever
    // the setting. The default is the console's slow end, not its average: 7 ms
    // a read and 170 us a KiB, within 20 per cent either way, the line through
    // the ninth decile of the game thread's file time a read at 1, 8, 26 and 107
    // KiB (6.7, 9.0, 12.7 and 25 ms; 59 minutes on a New 3DS, Sentry 3DS-D2-1J,
    // event 7f538e2f, 2026-11-25). The average there was 5.4 ms and 38 us a KiB:
    // "sdmodel=5400,38,30". "sdmodel=<us a read>,<us a KiB>,<spread per cent>"
    // another card, "sdmodel=0" off (the emulator's own reads).
    uint32_t sd_model[3] = {7000, 170, 20};
    // The frame trace's stall column: a frame this long or longer is sampled
    // (rt::stall_probe). "stallms=" (a measurement's).
    uint32_t stall_ms = 150;
    bool net_trace = false;        // nettrace=: each of the game's socket calls in the log (issue #178)
    bool aim_trace = false;        // aimtrace=1: the controls' lines from the start (else the profiler run's "controls trace")
    uint32_t bot_port = 0;         // botport=<n>: a controller plays through that port (issue #189); a measurement's, never kept
    uint32_t beyond_mb = ~0u;      // beyondmb=<MiB>: so much linear memory for the guest at the most (0: none), issue #187
    uint32_t sprite_mb = 0;        // spritemb=<MiB>: the sprite cache's size, for a measurement with a cache that churns
    // poolblock=<KiB>: the pool system's block size for units of 1 KiB and more
    // (the game's own 512; the AOT build's 128, kCtrPoolBlock). Task 99, row D5.
    uint32_t pool_block_kib = 128;
    bool draw_miss = true;         // drawmiss=0: a sprite missing at its draw read there, as the game does (issue #183)
    bool sound_first = true;       // soundfirst=0: a sound's read queued by its place in the archive, as the game does (issue #190)
    bool class_ahead = true;       // classahead=0: a class's sprites loaded before its monsters come read at once, as the game does (issue #190)
    // playermodes= (issue #153): 0 the player's modes asked for as the game does,
    // 1 its eight modes asked for again, 2 the other six too (game/player_modes.h).
    int player_modes = 2;
    // The sprites' store (rt::set_sprite_keep, issue #153), KiB of the heap:
    // the compressed sprite data the draw has fetched, kept for when the game's
    // cache has let the frames go and fetches them again. "spritekeep=<KiB>", 0 off.
    uint32_t sprite_keep_kib = 768;
    bool sprites_ahead = true;     // spritesahead=0: a sprite's directions each read at their first draw (issue #153)
    bool sprite_headers = true;    // spriteheaders=0: every DCC header read from its archive (issue #153)
    bool sound_defer = true;       // sounddefer=0: sounds read by the game thread, as the game does (issue #153)
    uint32_t stop_test_s = 0;      // stoptest=<s>: a CpuAot stop that long after the first heartbeat (issue #139)
    bool monster_pace = true;      // monsterpace=0: a monster's modes asked for at once, as the game does (issue #153)
};

// The objects the unit works on, owned by the shell (ctr_game.cpp) and handed
// over once, before load(). `storage_closed` is the session's flag (the HOME
// menu has the SD card): no save while it is set.
struct Shell {
    game::SecondScreen *screen = nullptr;
    game::Controls *controls = nullptr;
    const bool *storage_closed = nullptr;
    const char *path = nullptr;   // settings.txt
};

// What applying a setting does on the guest's account, answered by the shell.
// Set once in setup(); called from load(), on the game's thread.
struct Hooks {
    std::function<void(uint32_t first, uint32_t last)> set_aot_fns;     // aotfns= (game/aot_spike.h, issue #115)
    std::function<void(double us)> set_aot_min_us;                      // aotmin= (issue #115)
    std::function<void(bool on)> set_big_room_test;                     // bigroomtest= (issue #153)
    std::function<void(bool on)> set_sound_protect;                     // soundprotect=
    std::function<void(uint32_t bytes)> set_sound_limit_test;           // soundkib=
    std::function<void(bool on)> draw_phases_set;                       // drawphases= (issue #80)
};

// The shell's objects and the guest's answers, once, before load().
void setup(const Shell &shell, const Hooks &hooks);

// settings.txt read into the screen, the knobs and the auto-target's
// settings; what does not parse is left as it was. Once, at the start.
void load();

// The knobs as load() left them (the shell reads them; stoptest= is cleared
// by the heartbeat once it has fired).
Knobs &knobs();
// The auto-target's settings, as the file and the AIM tab left them.
game::AimSettings &aim();

// The controls' options as they are now, given to the controls: the
// auto-target's settings applied, the menus' flicks, the items' scan.
void apply_controls();
// Whether the menus' flicks are on (the frame's thread reads it for an NPC's
// menu).
bool menu_nav_on();

// A change on the bottom screen: saved about a second after the last one.
void note_change();
// Called from the session's service (every 50 ms, also while a level loads):
// writes settings.txt once the changes have stopped. Never while the HOME
// menu has the SD card (the storage is closed then; close_storage saved first).
void save_when_due();
// Writes a change still waiting, now: before the HOME menu takes the SD
// card, and when the game ends, so nothing tapped just before is lost.
void save_now_if_pending();

}  // namespace settings

#endif
