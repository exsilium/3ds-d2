// The network game's hello and rows (issue #178, issue #206; docs/red-parity.md row I3):
// what this console says of itself to a console about to join (rt::net_set_hello), the
// host's rows read when joined (rt::net_peer_hello) and applied, the rows in effect in a
// network game (game::play_in_network), the local-wireless want (rt::net_link_wanted),
// and network play turned off while PlugY's big stash is on (rt::net_refuse).
//
// Moved out of src/app/ctr_game.cpp (issue #206): the hello and the rows are the app's
// own, the same for both of the port's game cores, so what says and reads them stands
// here, on its own, knowing nothing of the guest (of the game only play_options.h,
// header-only, and second_screen.h, which both builds compile as they are; of the
// runtime only rt_host.h's network functions, which each core answers). The shell
// (ctr_game.cpp for the AOT core, red_app.cpp for the red one) hands over the objects
// the rows live in (Shell) and answers what applying the rows in effect does on its
// core's account (Hooks), set once in setup() after the settings are loaded.
#ifndef D2_APP_CTR_NETPLAY_H
#define D2_APP_CTR_NETPLAY_H

#include "game/play_options.h"   // game::PlayNumbers (the rows with a number)

#include <atomic>
#include <cstdint>
#include <functional>

namespace game {
class SecondScreen;
}  // namespace game

namespace netplay {

// The objects the unit works on, owned by the shell and handed over once, in
// setup(). `play_now` takes the rows in effect, which the input's unit reads as
// they are written here (ctr_input.h's Shell::play_now); `rows_off` is set when a
// network game turned rows off, for the shell's notice on the bottom screen
// (nullptr: no notice).
struct Shell {
    game::SecondScreen *screen = nullptr;       // the GAMEPLAY page's rows
    std::atomic<uint32_t> *play_now = nullptr;  // the rows in effect
    std::atomic<bool> *rows_off = nullptr;      // a network game turned some off
};

// What applying the rows in effect does on the core's account, answered by the
// shell: the AOT build's PlugY rows, gold pickup and the controls' options
// (ctr_game.cpp), the red build's own (red_app.cpp).
struct Hooks {
    std::function<void(uint32_t play, const game::PlayNumbers &numbers)> apply_rows;
};

// The shell's objects and its answer, once, after the settings are loaded. Says
// the big stash's refusal (no network game while it is on: a console with it and
// one without do not agree about a character's stash, issue #178).
void setup(const Shell &shell, const Hooks &hooks);

// Before the game runs: the wireless row's want said (rt::net_link_wanted), so the
// carrier is taken up at the game's first socket rather than in a game.
void start();

// Every frame: the hello said at each change of the rows, the host's hello read
// when joined, the rows in effect written to play_now, and what they do on the
// core's account at each change. Nothing until setup() has been called.
void step();

// The shell's notices on the bottom screen, at each of the input's turns: a character PlugY's
// natives refused to load and why, local wireless's choice among several games nearby, the rows
// a network game turned off, a network game refused, and HOME refused in one. The app's own,
// for both cores: every one of them is said by code both builds compile.
void notices();

}  // namespace netplay

#endif
