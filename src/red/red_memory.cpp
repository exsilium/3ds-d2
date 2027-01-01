// The cache is re-created on mode changes and on entry to play. Its lock
// covers the snapshot and the new limit, never malloc or the log.
#include "app/ctr_settings.h"
#include "game/d2_memory.h"
#include "game/sprite_governor.h"

#include <cstdio>

namespace {
game::SpriteGovernor governor;
game::SpriteGovernor::Beat beat{};

uint32_t step(uint32_t limit, uint32_t used, uint32_t evicted, uint32_t free_bytes)
{
    beat = {limit, used, evicted, free_bytes, false};
    return governor.step(beat, game::kCtrPoolReserve, game::kCtrSpriteCacheMin);
}
}

extern "C" uint32_t RedSpriteLimit(uint32_t original)
{
    governor = {};
    const uint32_t mb = settings::knobs().sprite_mb;
    const uint32_t floor = mb && mb <= 64 ? mb << 20 : game::kCtrSpriteCacheFloor;
    std::printf("sprite cache floor: %u KiB (game requested %u KiB)\n", unsigned(floor >> 10), unsigned(original >> 10));
    return floor;
}

extern "C" uint32_t RedSpriteBeat(decltype(&step), uint32_t);

namespace red {
void sprite_beat(unsigned free_kib)
{
    const uint32_t next = RedSpriteBeat(step, free_kib << 10);
    if (!next) return;
    std::printf("sprite cache: %u of %u KiB, %u evicted, arena free %u KiB\n",
                unsigned(beat.used >> 10), unsigned(beat.limit >> 10), unsigned(beat.evicted), free_kib);
    if (next != beat.limit)
        std::printf("sprite cache limit %u KiB (arena free %u KiB, working set %u KiB)\n",
                    unsigned(next >> 10), free_kib, unsigned(governor.working_set() >> 10));
}
}
