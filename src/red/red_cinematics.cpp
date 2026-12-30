// The red build's way into the port's cinematics player (src/game/cinematics.cpp, which both of
// the port's game cores share; issue #206, docs/red-parity.md row E1). Where the AOT build puts
// natives behind the GDI renderer's video entries in Game.exe (src/game/cinematics_aot.cpp),
// Redivivus' video driver calls RedPlayVideo where it would open a video with Bink, which this
// build has not (tools/redivivus/patches/0005): the port's own Bink decoder plays it to the
// port's presentation, and A, a key or a touch skips it as in the AOT build.
#include "game/cinematics.h"

#include <3ds.h>

namespace game {
uint64_t cinematic_host_us() { return svcGetSystemTick() * 1000000ull / SYSCLOCK_ARM11; }
}   // namespace game

extern "C" int RedPlayVideo(const char *name)
{
    if (!name || !game::cinematic_open(name, 0)) return 0;
    for (;;) {
        const int ms = game::cinematic_step();   // shows what is due; reads the skip's input
        if (ms < 0) break;
        if (ms > 0) svcSleepThread((s64)ms * 1000000);
    }
    return 1;
}
