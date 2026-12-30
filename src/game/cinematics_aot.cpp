// The AOT build's way into the cinematics player (src/game/cinematics.cpp, which both of the
// port's game cores share; issue #206): the natives behind the GDI renderer's three video
// entries in Game.exe, and the play loop written over its stubs. (The red build's is
// src/red/red_cinematics.cpp.) Moved here from cinematics.cpp as it was.
#include "game/cinematics.h"

#include "game/native_sites.h"

#include "runtime/bridge.h"
#include "runtime/cpu.h"
#include "runtime/host_clock.h"
#include "runtime/rt_host.h"

#include <string>

using namespace d2rt;

namespace game {
namespace {

constexpr uint32_t kGdiRenderer = 0x0074c4a8;   // the GDI renderer's function table
constexpr uint32_t kVideoSlots = kGdiRenderer + 0x34;
// What 1.14d keeps there: "return 0", "ret 4", "return 0", each padded with
// int3 to 16 bytes, one after the other from kLoopAt. The play loop goes
// over them.
constexpr uint32_t kLoopAt = 0x006c7cc0;

bool g_play = true;   // install_cinematics's: false, the stubs' answers (no video)

uint32_t video_open(Cpu &c)
{
    if (!g_play)
        return 0;   // as nothing to play: the loop returns 0, the stub's "ret 4"
    return cinematic_open(rt::read_cstr(c, c.arg(0), 260), c.arg(1)) ? 1u : 0u;
}

uint32_t video_step(Cpu &)
{
    return (uint32_t)cinematic_step();
}

}  // namespace

uint64_t cinematic_host_us() { return wx86_now_us(); }

int install_cinematics(Cpu &c, bool play)
{
    g_play = play;
    for (uint32_t i = 0; i < 3; i++)
        if (c.read_u32(kVideoSlots + 4 * i) != kLoopAt + 16 * i) {
            rt::logf("cinematics: the GDI renderer's video entries differ, not installed");
            return 0;
        }
    const uint32_t begin = rt::native_entry("VideoBegin", 0, [](Cpu &) { return g_play ? 1u : 0u; });
    const uint32_t playing = rt::native_entry("VideoPlaying", 0, [](Cpu &) { return cinematic_playing() ? 1u : 0u; });
    const uint32_t open = rt::native_entry("VideoOpen", 2, video_open);
    const uint32_t step = rt::native_entry("VideoStep", 0, video_step);
    // The play loop over the three stubs: native_sites_table.h's cinematics
    // row, which the AOT recompiler reads too (issue #138).
    if (!begin || !playing || !open || !step ||
        !apply_sites(c, "cinematics", {{"VideoOpen", open}, {"VideoStep", step}}))
        return 0;
    c.write_u32(kVideoSlots, begin);
    c.write_u32(kVideoSlots + 4, kLoopAt);
    c.write_u32(kVideoSlots + 8, playing);
    rt::logf("cinematics: native player installed");
    return 1;
}

}  // namespace game
