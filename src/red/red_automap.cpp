// The red build's way into the port's automap (src/game/automap.cpp, which both of the port's
// game cores share; issue #206, docs/red-parity.md row B4). Where the AOT build writes a stub
// and a unit filter into Game.exe (src/game/automap_aot.cpp), the game's source makes two calls
// (tools/redivivus/patches/0005): RedAutomapPass at the UI pass's automap block, and
// RedAutomapSkipUnit at the top of the units' marker. The game's own functions are called
// through src/red's table of them, by the addresses the AOT build's stub calls.
#include "game/automap_mem.h"

#include "runtime/cpu.h"
#include "runtime/rt_host.h"

#include <vector>

namespace game {
namespace automap_mem {

bool g_capturing = false;

uint8_t *capture_buffer(uint32_t size)
{
    static std::vector<uint8_t> copy;
    if (copy.size() < size) copy.resize(size);
    return copy.data();
}

}   // namespace automap_mem
}   // namespace game

extern "C" void RedAutomapPass(void)
{
    if (!game::automap_capture_due()) return;
    static d2rt::Cpu cpu;
    if (rt::guest_call(cpu, 0x0045ae90, {}) == 3) return;   // the border the game draws no map with
    rt::guest_call(cpu, 0x00457520, {});                    // the map's setup
    game::automap_capture_begin();
    rt::guest_call(cpu, 0x0045ac90, {});                    // the units' pass
    game::automap_capture_end();
}

extern "C" int RedAutomapSkipUnit(const void *unit)
{
    return game::automap_mem::g_capturing && unit &&
           (uint32_t)(uintptr_t)unit == game::automap_mem::U32(0x007a6a70);   // the player's unit
}
