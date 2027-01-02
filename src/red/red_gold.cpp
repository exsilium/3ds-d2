// The gold pickup on the red build (issue #206, docs/red-parity.md row C6): the adapter the hook
// in tools/redivivus/patches/0017-gold-sweep.patch calls, and the install that registers the
// native. src/game/gold_pickup.cpp is compiled unchanged: install_gold_pickup registers its
// "GoldSweep" native (apply_sites is a no-op here, red_native.cpp), and RedGoldSweepFrame invokes
// it from ServerGameLoop with the game in EDI, where the AOT build's site at ServerGameLoop+0xFC
// puts it (native_sites_table.h's gold_pickup row). The native makes the frame's expiry sweep
// itself (red_calls.cpp's 0x52d310 case reads EDI), then PlugY's extras and stash frames — also
// called by RedExtrasFrame and RedStashFrame at the same site; both consume what they are asked,
// so the second call in a frame is a no-op — and every fifth frame, with the GAMEPLAY row on, the
// scans for gold near the player, whose calls and roots red_calls.cpp and red_globals.txt answer.
// The game's own sweep call at the end of ServerGameLoop still runs: the sweep does its work only
// when dwGameFrame is a multiple of 1500, and the two calls see the counter before and after its
// increment, so the work falls in two adjacent frames rather than twice in one.
//
// The GAMEPLAY row itself is followed in red_app.cpp's apply_rows, as the AOT build's
// netplay_rows_applied does (ctr_game.cpp); set_gold_panel, which stash.cpp calls for a network
// game's panel packets, is gold_pickup.cpp's own now (the stub here was red_stash.cpp's).
#include "red/red_shell.h"
#include "red/red_native.h"
#include "red_core.h"
#include "game/gold_pickup.h"
#include "runtime/rt_host.h"

#include <cstdlib>

namespace {
using red::Frame;
using namespace d2rt;
uint32_t word(const void *p) { return uintptr_t(p); }
bool g_ready;   // the native is registered: the hook may invoke it (Frame::invoke aborts on a name it does not know)
unsigned g_frames;
}   // namespace

void RedGoldSweepFrame(void *game)
{
    if (!g_ready)
        return;   // before the first pump's install there is no game to scan; the game's own sweep call still runs
    Frame f;
    f.cpu.set_reg(R_EDI, word(game));   // on_frame reads the game from EDI, as the AOT site leaves it
    f.invoke("GoldSweep");
    // The native's own summary line, drained here on the server thread that fills its counters
    // (the AOT build's heartbeat drains them on its one thread, ctr_game.cpp): about every ten
    // seconds at the server's 25 frames a second.
    if (++g_frames % 250 == 0)
        for (const std::string &l : game::gold_pickup_lines())
            rt::logf("%s", l.c_str());
}

void red::install_gold()
{
    d2rt::Cpu cpu;
    if (!game::install_gold_pickup(cpu))
        std::abort();
    g_ready = true;
}
