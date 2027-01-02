// The cache is re-created on mode changes and on entry to play. Its lock
// covers the snapshot and the new limit, never malloc or the log.
//
// Task 99 (row D5): RedPoolBlockSize answers the patch's ask in InitPoolSystem
// for the pool system's block size (poolblock= knob, the AOT build's 128 KiB).
#include "app/ctr_settings.h"
#include "app/ctr_present.h"
#include "game/d2_memory.h"
#include "game/sprite_governor.h"

#include <cstdio>
#include <cstdlib>
#include <cstring>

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

// Task 99 (row D5): the pool system's block size for units of 1 KiB and more.
// The patch (0021-pool-block-size.patch) asks this in InitPoolSystem in place of
// the game's own 0x80000; the knob poolblock= overrides the AOT build's 128 KiB.
// A block is at least one unit (the AOT build's rule: "or of one unit where a
// unit is larger"), so a 256 KiB unit gets a 256 KiB block, not a zero-sized one.
extern "C" uint32_t RedPoolBlockSize(uint32_t original, uint32_t unit)
{
    const uint32_t kib = settings::knobs().pool_block_kib;
    uint32_t bytes = kib ? kib << 10 : original;
    if (bytes < unit) {
        std::printf("pool blocks: %u KiB raised to one unit (%u KiB)\n", unsigned(bytes >> 10), unsigned(unit >> 10));
        bytes = unit;
    }
    std::printf("pool blocks: %u KiB (the game's own: %u KiB)\n", unsigned(bytes >> 10), unsigned(original >> 10));
    return bytes;
}

extern "C" uint32_t RedSpriteBeat(decltype(&step), uint32_t);
extern "C" void RedPoolStateSay();
extern "C" uint32_t RedPoolRelease();

namespace {
// poolrelease= (task 104, row D5): the pool's empty blocks given back during a
// session, on every 10 s beat. Read from settings.txt directly, as
// red_app.cpp's load_settings reads sondiag= — a red-only measurement knob,
// not in the settings struct both builds share. 0 (or absent) off.
bool pool_release_on()
{
    static const bool on = [] {
        FILE *f = std::fopen("sdmc:/3ds/3ds-d2/settings.txt", "r");
        if (!f) return false;
        char line[256];
        bool v = false;
        while (std::fgets(line, sizeof line, f)) {
            if (std::strncmp(line, "poolrelease=", 12) == 0) {
                v = std::atoi(line + 12) != 0;
                break;
            }
        }
        std::fclose(f);
        return v;
    }();
    return on;
}
}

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

// Task 100 (proposal 154, row D5): the pool's state over a session, said every
// 10 s from the port's beat beside the arena figures. RedPoolStateSay is
// defined in the patch (0022-pool-state.patch) for the D2PoolManagerStrc type.
// Task 104 (proposal 155, row D5): with poolrelease= on, the release pass after
// it — RedPoolRelease, defined in the patch (0023-pool-release.patch), takes
// each lock only where it is free and leaves what it cannot take for the next
// pass. The pass's cost is said with the longest seen, for the frame's cost of
// a pass.
void pool_beat()
{
    RedPoolStateSay();
    if (!pool_release_on()) return;
    const uint64_t t0 = present::host_us();
    const uint32_t freed = RedPoolRelease();
    const uint64_t cost = present::host_us() - t0;
    static uint64_t longest = 0;
    if (cost > longest) longest = cost;
    std::printf("red: pool release pass: %u blocks freed, %llu us (longest %llu us)\n",
                (unsigned)freed, (unsigned long long)cost, (unsigned long long)longest);
}
}
