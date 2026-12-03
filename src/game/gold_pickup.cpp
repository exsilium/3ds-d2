// See gold_pickup.h.
#include "game/gold_pickup.h"

#include "game/d2_state.h"
#include "game/item_pick.h"
#include "game/native_sites.h"
#include "plugy/extras.h"
#include "plugy/stash.h"
#include "runtime/rt_host.h"

#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <iterator>
#include <unordered_map>
#include <vector>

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

// A network game this console hosts (issue #178): the option is the host's rule and serves every
// player. The server's own tables are read (its players, its items on the ground); what is a player's
// own drop goes by what that player's console says of its panels (set_gold_panel, a packet of PlugY's
// kind from its client's frame), each player with its own list of what it has seen.
constexpr uint32_t kGamePlayers = 0x1120, kGameItems = 0x1720;   // Game: the units' 128 lists by type (0x6e10e0's offsets)
std::unordered_map<uint32_t, std::unordered_map<uint32_t, uint8_t>> g_seen_of;   // by the player's unit id
std::unordered_map<uint32_t, bool> g_panel_of;

void scan_network(d2rt::Cpu &c, uint32_t game)
{
    g_w.scans++;
    std::vector<uint32_t> players;
    for (uint32_t b = 0; b < kBuckets; b++) {
        uint32_t p = c.read_u32(game + kGamePlayers + b * 4);
        for (int n = 0; p && n < 16; n++, p = c.read_u32(p + kListNext))
            players.push_back(p);
    }
    for (auto it = g_seen_of.begin(); it != g_seen_of.end();) {   // a player gone: its lists with it
        bool here = false;
        for (uint32_t p : players)
            here = here || c.read_u32(p + 0x0C) == it->first;
        if (!here)
            g_panel_of.erase(it->first);
        it = here ? std::next(it) : g_seen_of.erase(it);
    }
    for (uint32_t player : players) {
        const uint32_t pid = c.read_u32(player + 0x0C), my_path = c.read_u32(player + 0x2C);
        if (!my_path)
            continue;
        const int px = (int)(c.read_u32(my_path) >> 16), py = (int)(c.read_u32(my_path + 4) >> 16);
        const bool panel = g_panel_of.count(pid) && g_panel_of[pid];
        std::unordered_map<uint32_t, uint8_t> &seen = g_seen_of[pid];
        for (auto &s : seen)
            s.second &= (uint8_t)~kSeenNow;
        for (uint32_t b = 0; b < kBuckets; b++) {
            uint32_t item = c.read_u32(game + kGameItems + b * 4);
            for (int n = 0; item && n < 256;) {
                const uint32_t next = c.read_u32(item + kListNext);   // (a pile picked up leaves its list)
                const uint32_t path = c.read_u32(item + 0x2C);
                n++;
                if (c.read_u32(item) == kItem && c.read_u32(item + 0x10) == kOnGround && path) {
                    const int dx = (int)c.read_u32(path + 0x0C) - px, dy = (int)c.read_u32(path + 0x10) - py;
                    if (std::abs(dx) <= kGoldReach + 1 && std::abs(dy) <= kGoldReach + 1) {
                        const uint32_t id = c.read_u32(item + 0x0C);
                        auto it = seen.find(id);
                        if (it == seen.end())
                            it = seen.emplace(id, panel && g_own_rule ? kOwnDrop : 0).first;
                        it->second |= kSeenNow;
                        if (it->second & kOwnDrop) {
                            g_w.own++;
                        } else if (!(it->second & kNotGold)) {
                            if (rt::guest_call(c, kItemType, {item}) != 4) {
                                it->second |= kNotGold;
                            } else if ((int)rt::guest_call(c, kDistance, {player, item}) <= kGoldReach) {
                                if (rt::guest_call(c, kLineBlocked, {player, item, kLineMask})) {
                                    g_w.walled++;
                                } else {
                                    c.write_u32(kOutVa, 0);
                                    if (call(c, kPickup, game, player, {id, kOutVa}) == 1)
                                        g_w.picked++;
                                    else
                                        g_w.refused++;
                                }
                            }
                        }
                    }
                }
                item = next;
            }
        }
        for (auto it = seen.begin(); it != seen.end();)
            it = (it->second & kSeenNow) ? std::next(it) : seen.erase(it);
    }
}

uint32_t on_frame(d2rt::Cpu &c)
{
    const uint32_t ebx = c.reg(d2rt::R_EBX), ecx = c.reg(d2rt::R_ECX), edx = c.reg(d2rt::R_EDX),
                   esi = c.reg(d2rt::R_ESI), edi = c.reg(d2rt::R_EDI);
    const uint32_t r = rt::guest_call(c, kSweep, {});   // the game's call, the game in edi
    if (edi) {
        plugy::extras_frame(c, edi);   // PlugY's extra options: their bytes, /players (issue #175)
        plugy::stash_frame(c, edi);   // PlugY's stash: a change of page asked for by its controls (issue #175)
    }
    if (++g_frame % kEvery == 0 && edi) {
        if (g_on.load(std::memory_order_relaxed)) {
            if (rt::net_role() == 1)
                scan_network(c, edi);
            else
                scan(c, edi);
        }
        if (!rt::net_role())
            item_scan(c, edi);   // the item pickup helper's list (item_pick.h), when it is on; a network game's is the client's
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

void set_gold_panel(uint32_t player_id, bool open) { g_panel_of[player_id] = open; }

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
