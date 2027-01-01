// The network game's hello and rows (issue #178, issue #206; docs/red-parity.md row I3),
// moved out of src/app/ctr_game.cpp into a unit of the app that knows nothing of the
// guest, used by both of the port's game cores (ctr_netplay.h says what and why).
#include "app/ctr_netplay.h"

#include "app/ctr_session.h"    // the log's line
#include "app/ctr_uds.h"        // local wireless: the choice among games nearby
#include "game/second_screen.h" // the GAMEPLAY page's rows, as the shell's screen holds them
#include "plugy/stash.h"        // a load PlugY's natives refused, and why
#include "runtime/rt_host.h"    // the network functions, which each core answers

#include <string>

namespace netplay {
namespace {

Shell g_shell;
Hooks g_hooks;

// The rows as last said, read and applied (step()'s statics, here so that setup()
// starts them and nothing else does).
uint32_t g_said = ~0u;
game::PlayNumbers g_said_numbers;
int g_said_role = 0;
uint32_t g_told = ~0u, g_host_said = ~0u;
game::PlayNumbers g_told_numbers;

}  // namespace

void setup(const Shell &shell, const Hooks &hooks)
{
    g_shell = shell;
    g_hooks = hooks;
    // The big stash is read here once and changes the stash's size for the whole run: a console with it
    // and one without do not agree about a character's stash, so no network game with it until that is
    // settled between them (issue #178).
    rt::net_refuse((shell.screen->play_options() & game::kPlayPlugyBigStash) != 0);
}

void start()
{
    if (!g_shell.screen)
        return;
    rt::net_link_wanted((g_shell.screen->play_options() & game::kPlayWireless) != 0);
}

void step()
{
    if (!g_shell.screen || !g_shell.play_now)
        return;
    // The GAMEPLAY page (issue #173, play_options.h): which options are on, said once at each change.
    // In a network game the rows that are this console's own server's are off (kPlayNetworkOff),
    // and said so once at each game.
    const int role = rt::net_role();
    const uint32_t set = g_shell.screen->play_options();
    const game::PlayNumbers numbers = g_shell.screen->play_numbers();
    // Joined to another's game: the host's rows for what the server decides (its hello), none of
    // those if it said nothing. Hosting: this console's rows are what its own hello says.
    if (set != g_told || numbers != g_told_numbers) {
        g_told = set;
        g_told_numbers = numbers;
        rt::net_set_hello(game::play_hello(set, numbers));
    }
    uint32_t host_bits = 0;
    std::string hello;
    if (role == 2 && rt::net_peer_hello(&hello)) {
        const bool ours = game::play_of_hello(hello, &host_bits);
        if (host_bits != g_host_said || !ours) {
            if (g_host_said != host_bits + (ours ? 0u : 0x80000000u))
                session::logline(ours ? ("network game: the host's rows: " + game::play_names(host_bits)).c_str()
                             : "network game: the host is not this port (no hello): PlugY's rows are off in it");
            g_host_said = host_bits + (ours ? 0u : 0x80000000u);
        }
    } else if (role != 2) {
        g_host_said = ~0u;
    }
    const uint32_t play = game::play_in_network(set, role, host_bits);
    g_shell.play_now->store(play, std::memory_order_relaxed);
    if (role != g_said_role) {
        g_said_role = role;
        if (role && (set & game::kPlayNetworkOff)) {
            session::logline(("network game (" + std::string(role == 1 ? "hosting" : "joined") + "): off until it is left: " +
                     game::play_names(set & game::kPlayNetworkOff)).c_str());
            if (g_shell.rows_off)
                g_shell.rows_off->store(true, std::memory_order_relaxed);
        }
    }
    if (play != g_said || numbers != g_said_numbers) {
        rt::net_link_wanted((set & game::kPlayWireless) != 0);
        g_said = play;
        g_said_numbers = numbers;
        const std::string names = game::play_names(play, numbers);
        session::logline(("gameplay options: " + (names != "-" ? names : std::string("none (the vanilla game)"))).c_str());
        if (g_hooks.apply_rows)
            g_hooks.apply_rows(play, numbers);
    }
}

void notices()
{
    game::SecondScreen *ss = g_shell.screen;
    if (!ss)
        return;
    ss->set_notice(plugy::take_load_notice());   // a character its natives refused to load, and why
    ss->set_choice(uds::choice_lines());   // local wireless: several games nearby, the one to join
    if (const int row = ss->take_choice(); row != -1)
        uds::choose(row);
    if (g_shell.rows_off && g_shell.rows_off->exchange(false, std::memory_order_relaxed))
        ss->set_notice({"Network game: PlugY's shared stash is", "off until you leave it.", "",
                        "Its pages are single player's. Your", "own pages, points, gold pickup and", "the rest follow the host's rows."});
    if (rt::net_take_refusal())
        ss->set_notice({"No network game with PlugY's big", "stash on, for now.", "",
                        "Turn \"PlugY: big stash\" off on the", "GAMEPLAY page and start 3ds-d2 again."});
    if (session::take_home_refused())
        ss->set_notice({"HOME is off in a network game:", "the others would lose this console.", "",
                        "Leave the game first (Save and Exit", "Game), then press HOME."});
}

}  // namespace netplay
