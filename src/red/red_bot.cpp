#include "game/bot_backend.h"
#include "red/red_globals.h"
#include "runtime/rt_host.h"

#include <algorithm>
#include <cstring>

extern "C" int red_arena_read(uint32_t address, void *out, uint32_t size);

namespace game::bot {
bool allowed(uint8_t op)
{
    switch (op) {
    case 1: case 2: case 5: case 6: case 7: case 10:
        return true;
    default:
        rt::logf("bot port: refused op %u (held reads only, no mutations)", unsigned(op));
        return false;
    }
}
bool allow_free()
{
    rt::logf("bot port: refused free mode (held reads only)");
    return false;
}
uint32_t scratch(uint32_t) { return 0; }
uint32_t base() { return red::kExeImageBegin; }
void held(uint64_t) {}  // The source reads the system clock directly.

// Unreachable through allowed(), including in batches.
bool write(d2rt::Cpu &, uint32_t, const void *, uint32_t) { return false; }
bool mapped(d2rt::Cpu &, uint32_t) { return false; }
uint32_t call_game(d2rt::Cpu &, uint32_t, uint32_t, const uint32_t *, const std::vector<uint32_t> &, uint32_t &)
{
    return 0;
}

// Only the fields in the held player walk (docs/red-bot-structs.md). A whole
// native page may also contain items or unrelated allocations. Leave gaps
// zero even there, and never interpret an address from the wire as a pointer.
const uint8_t *Ranges::get(d2rt::Cpu &, uint32_t va, uint32_t n, uint8_t *dest)
{
    constexpr uint32_t root = 0x007a6a70;
    if (!n || n > 4096 || va + n < va || bytes + n > (1u << 20))
        return nullptr;
    uint32_t player = 0;
    for (size_t i = 0; i < red::globals_count; ++i) {
        const auto &g = red::globals[i];
        if (g.exe == root && g.at && g.have >= sizeof player) {
            std::memcpy(&player, reinterpret_cast<const void *>(g.at), sizeof player);
            break;
        }
    }

    uint8_t *out = nullptr;
    auto field = [&](uint32_t at, uint32_t size) {
        if (!at || at + size < at || at >= va + n || at + size <= va)
            return;
        const uint32_t lo = std::max(at, va), len = std::min(at + size, va + n) - lo;
        if (!out) {
            if (dest) {
                out = dest;
                std::memset(out, 0, n);
            } else {
                pages.emplace_back(n);
                out = pages.back().data();
                bytes += n;
            }
        }
        if (at == root)
            std::memcpy(out + (lo - va), reinterpret_cast<const uint8_t *>(&player) + (lo - at), len);
        else if (!red_arena_read(lo, out + (lo - va), len))
            out = nullptr;
    };
    auto word = [](uint32_t at) {
        uint32_t value = 0;
        red_arena_read(at, &value, sizeof value);
        return value;
    };
    field(root, 4);
    if (player && va >= red::kExeImageEnd) {
        field(player, 0x18);
        field(player + 0x18, 1);
        field(player + 0x2c, 4);
        field(player + 0x5c, 4);
        field(word(player + 0x14), 16);

        const uint32_t path = word(player + 0x2c);
        if (path) {
            field(path + 0x1c, 4);
            const uint32_t room = word(path + 0x1c);
            if (room) {
                field(room + 0x10, 4);
                const uint32_t roomEx = word(room + 0x10);
                if (roomEx) {
                    field(roomEx + 0x58, 4);
                    const uint32_t level = word(roomEx + 0x58);
                    if (level) field(level + 0x1d0, 4);
                }
            }
        }

        const uint32_t stats = word(player + 0x5c);
        if (stats) {
            field(stats + 0x10, 4);
            auto vector = [&](uint32_t at) {
                field(at, 8);
                field(word(at), (word(at + 4) & 0xffff) * 8);
            };
            vector(stats + 0x24);
            if (word(stats + 0x10) & 0x80000000u)
                vector(stats + 0x48);
        }
    }
    if (!out)
        rt::logf("bot port: refused range %08lx +%lu (no NPC menus or item ownership)",
                 (unsigned long)va, (unsigned long)n);
    return out;
}
}  // namespace game::bot
