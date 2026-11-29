// See gold_pickup.h.
#include "game/gold_pickup.h"

#include "game/d2_state.h"
#include "game/item_pick.h"
#include "game/native_sites.h"
#include "plugy/extras.h"
#include "plugy/pages.h"
#include "plugy/stash.h"
#include "runtime/rt_host.h"

#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <iterator>
#include <unordered_map>

namespace game {
namespace {

// The game's routines (Game.exe 1.14d).
constexpr uint32_t kSweep = 0x0052d310;         // the frame's expiry sweep: the game in edi
constexpr uint32_t kFindUnit = 0x00552f60;      // (ecx game, edx type, id): the server's unit
constexpr uint32_t kItemType = 0x0062b400;      // (item): 4 is gold
constexpr uint32_t kDistance = 0x00641530;      // (unit, unit): a pickup's own reach is under 5
constexpr uint32_t kLineBlocked = 0x00622b50;   // (unit, unit, mask): the pickup's line test
constexpr uint32_t kPickup = 0x00563560;        // (ecx game, edx player, id, out): into the inventory
constexpr uint32_t kLineMask = 0x804;           // as the pickup asks
// The client's units (d2_units.cpp): the player, and each type's 128 lists.
constexpr uint32_t kPlayerUnitVa = 0x007A6A70, kUnitTablesVa = 0x007A5E70, kBuckets = 128, kListNext = 0xE4;
constexpr uint32_t kItem = 4, kOnGround = 3;
// The pickup's "refused" word: a dword of .text's slack, before the stubs.
constexpr uint32_t kOutVa = 0x006cb5a8;

constexpr int kGoldReach = 15;     // subtiles: three tiles
constexpr unsigned kEvery = 5;     // frames: five scans a second

std::atomic<bool> g_on{false};
bool g_own_rule = true;   // off for a test: a drop of the player's own is picked up at once
unsigned g_frame = 0;
// An item seen near the player: not gold, or the player's own drop.
enum : uint8_t { kNotGold = 1, kOwnDrop = 2, kSeenNow = 0x80 };
std::unordered_map<uint32_t, uint8_t> g_seen;
struct Window {
    uint32_t scans = 0, picked = 0, walled = 0, own = 0, refused = 0;
} g_w;

uint32_t call(d2rt::Cpu &c, uint32_t va, uint32_t ecx, uint32_t edx, std::initializer_list<uint32_t> args)
{
    c.set_reg(d2rt::R_ECX, ecx);
    c.set_reg(d2rt::R_EDX, edx);
    return rt::guest_call(c, va, args);
}

void scan(d2rt::Cpu &c, uint32_t game)
{
    const uint32_t me = c.read_u32(kPlayerUnitVa);
    const uint32_t my_path = me ? c.read_u32(me + 0x2C) : 0;
    if (!my_path)
        return;
    g_w.scans++;
    const int px = (int)(c.read_u32(my_path) >> 16), py = (int)(c.read_u32(my_path + 4) >> 16);
    const bool panel = read_game_state().panel_open;
    uint32_t player = 0;   // the server's unit, asked for at the first pile
    for (auto &s : g_seen)
        s.second &= (uint8_t)~kSeenNow;
    for (uint32_t b = 0; b < kBuckets; b++) {
        uint32_t u = c.read_u32(kUnitTablesVa + (kItem * kBuckets + b) * 4);
        for (int n = 0; u && n < 64; n++, u = c.read_u32(u + kListNext)) {
            if (c.read_u32(u) != kItem || c.read_u32(u + 0x10) != kOnGround)
                continue;
            const uint32_t path = c.read_u32(u + 0x2C);
            if (!path)
                continue;
            const int dx = (int)c.read_u32(path + 0x0C) - px, dy = (int)c.read_u32(path + 0x10) - py;
            if (std::abs(dx) > kGoldReach + 1 || std::abs(dy) > kGoldReach + 1)
                continue;
            const uint32_t id = c.read_u32(u + 0x0C);
            auto it = g_seen.find(id);
            if (it == g_seen.end())
                it = g_seen.emplace(id, panel && g_own_rule ? kOwnDrop : 0).first;   // first seen with a panel open: the player's drop
            it->second |= kSeenNow;
            if (it->second & kNotGold)
                continue;
            if (it->second & kOwnDrop) {
                g_w.own++;
                continue;
            }
            if (!player)
                player = call(c, kFindUnit, game, 0, {c.read_u32(me + 0x0C)});
            const uint32_t item = player ? call(c, kFindUnit, game, kItem, {id}) : 0;
            if (!item || c.read_u32(item + 0x10) != kOnGround)
                continue;
            if (rt::guest_call(c, kItemType, {item}) != 4) {
                it->second |= kNotGold;
                continue;
            }
            if ((int)rt::guest_call(c, kDistance, {player, item}) > kGoldReach)
                continue;
            if (rt::guest_call(c, kLineBlocked, {player, item, kLineMask})) {
                g_w.walled++;
                continue;
            }
            c.write_u32(kOutVa, 0);
            if (call(c, kPickup, game, player, {id, kOutVa}) == 1)
                g_w.picked++;
            else
                g_w.refused++;
        }
    }
    // What is no longer near is forgotten: a drop of the player's own is
    // gold like any other once it has been out of reach.
    for (auto it = g_seen.begin(); it != g_seen.end();)
        it = (it->second & kSeenNow) ? std::next(it) : g_seen.erase(it);
}

uint32_t on_frame(d2rt::Cpu &c)
{
    const uint32_t ebx = c.reg(d2rt::R_EBX), ecx = c.reg(d2rt::R_ECX), edx = c.reg(d2rt::R_EDX),
                   esi = c.reg(d2rt::R_ESI), edi = c.reg(d2rt::R_EDI);
    const uint32_t r = rt::guest_call(c, kSweep, {});   // the game's call, the game in edi
    if (edi) {
        plugy::extras_frame(c, edi);   // PlugY's extra options: their bytes, /players (issue #175)
        plugy::pages_frame(c);          // and its pages of text, while one is shown
        plugy::stash_frame(c, edi);   // PlugY's stash: a change of page asked for by its controls (issue #175)
    }
    if (++g_frame % kEvery == 0 && edi) {
        if (g_on.load(std::memory_order_relaxed))
            scan(c, edi);
        item_scan(c, edi);   // the item pickup helper's list (item_pick.h), when it is on
    }
    c.set_reg(d2rt::R_EBX, ebx);
    c.set_reg(d2rt::R_ECX, ecx);
    c.set_reg(d2rt::R_EDX, edx);
    c.set_reg(d2rt::R_ESI, esi);
    c.set_reg(d2rt::R_EDI, edi);
    return r;
}

}  // namespace

bool install_gold_pickup(d2rt::Cpu &c)
{
    const uint32_t native = rt::native_entry("GoldSweep", 0, on_frame);
    return native && apply_sites(c, "gold_pickup", {{"GoldSweep", native}});
}

void set_gold_pickup(bool on)
{
    if (on != g_on.exchange(on))
        rt::logf(on ? "gold pickup: on, gold within %d subtiles of the player picked up (a gameplay option)"
                    : "gold pickup: off",
                 kGoldReach);
}

void set_gold_own_rule(bool on) { g_own_rule = on; }

bool gold_pickup_on() { return g_on.load(std::memory_order_relaxed); }

std::vector<std::string> gold_pickup_lines()
{
    std::vector<std::string> out;
    if (!g_w.scans)
        return out;
    char line[200];
    std::snprintf(line, sizeof line,
                  "[rt] gold pickup: %u piles picked up in %u scans; left: %u behind a wall, %u the player's own drop, "
                  "%u refused by the game",
                  (unsigned)g_w.picked, (unsigned)g_w.scans, (unsigned)g_w.walled, (unsigned)g_w.own,
                  (unsigned)g_w.refused);
    out.push_back(line);
    g_w = Window{};
    return out;
}

}  // namespace game
