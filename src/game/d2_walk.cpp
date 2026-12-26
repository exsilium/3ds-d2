#include "game/d2_walk.h"

#include "game/d2_state.h"
#include "runtime/cpu.h"
#include "game/controls_trace.h"
#include "runtime/rt_host.h"

namespace game {

namespace {
constexpr uint32_t kClickMap = 0x00462D00, kClearSelectedUnit = 0x00466FE0, kClearRecursionClick = 0x00462920;
constexpr uint32_t kLeftDown = 0, kRunFlag = 8;
}  // namespace

bool game_walk_to(d2rt::Cpu &c, int x, int y, bool run)
{
    const GameState gs = read_game_state();
    if (!gs.known || !gs.in_game)
        return false;
    // guest_call keeps the pump's registers but for the two a fastcall takes: put back after.
    const uint32_t ecx = c.reg(d2rt::R_ECX), edx = c.reg(d2rt::R_EDX);
    rt::guest_call(c, kClearSelectedUnit, {});
    rt::guest_call(c, kClearRecursionClick, {});
    c.set_reg(d2rt::R_ECX, kLeftDown);
    c.set_reg(d2rt::R_EDX, (uint32_t)x);
    const uint32_t took = rt::guest_call(c, kClickMap, {(uint32_t)y, run ? kRunFlag : 0u});
    static uint32_t asked = 0;
    if (asked++ < 3 || asked % 400 == 0)   // the first few, then one in four hundred
        CONTROLS_TRACE("walk: the game asked to %s towards %d,%d: it answered %u (%u askings)", run ? "run" : "walk", x, y,
                 (unsigned)took, (unsigned)asked);
    rt::guest_call(c, kClearRecursionClick, {});
    c.set_reg(d2rt::R_ECX, ecx);
    c.set_reg(d2rt::R_EDX, edx);
    return true;
}

uint8_t *aot_guest_base();   // d2_native.cpp: guest 0 in host memory

bool shop_tab_step(d2rt::Cpu &c, int dir)
{
    constexpr uint32_t kSetShopPage = 0x00487A10, kShopPageHeld = 0x007BCC08, kShopPage = 0x007BCC04,
                       kTabHasItems = 0x0072211E, kTabBytes = 18;
    constexpr uint64_t kUiShop = 1ull << 0x0C;
    const GameState gs = read_game_state();
    uint8_t page = 0;
    if (!gs.known || !gs.in_game || !(gs.ui & kUiShop) || !dir || !rt::guest_read(kShopPage, &page, 1) || page > 3)
        return false;
    for (int k = 1; k < 4; k++) {
        const uint32_t to = (uint32_t)((page + (dir > 0 ? k : -k) + 8) % 4);
        uint32_t has = 0;
        if (!rt::guest_read(kTabHasItems + to * kTabBytes, &has, 4) || !has)
            continue;
        if (uint8_t *base = aot_guest_base()) {   // as the tab's click does before it chooses
            const uint32_t zero = 0;
            __builtin_memcpy(base + kShopPageHeld, &zero, 4);
        }
        rt::guest_call(c, kSetShopPage, {to});
        CONTROLS_TRACE("menu: the store's tab %u (from %u, %s)", (unsigned)to + 1, (unsigned)page + 1, dir > 0 ? "next" : "previous");
        return true;
    }
    return false;
}

bool waypoint_act_step(d2rt::Cpu &c, int dir)
{
    constexpr uint32_t kSetArea = 0x0049C760, kPopulate = 0x0049C7F0, kActShown = 0x007BF086, kActCount = 0x007224E4;
    constexpr uint64_t kUiWaypoints = 1ull << 0x14;
    const GameState gs = read_game_state();
    uint32_t shown = 0, count = 0;
    if (!gs.known || !gs.in_game || !(gs.ui & kUiWaypoints) || !dir || !rt::guest_read(kActShown, &shown, 4) ||
        !rt::guest_read(kActCount, &count, 4) || count < 2 || count > 5 || shown >= count)
        return false;
    const uint32_t eax = c.reg(d2rt::R_EAX);
    uint32_t now = shown;
    for (uint32_t k = 1; k < count; k++) {
        const uint32_t to = (shown + (dir > 0 ? k : count - k)) % count;
        c.set_reg(d2rt::R_EAX, to);
        rt::guest_call(c, kSetArea, {});
        if (rt::guest_read(kActShown, &now, 4) && now == to)
            break;   // (an act not reached: the game shows another, and the next is tried)
    }
    rt::guest_call(c, kPopulate, {});
    c.set_reg(d2rt::R_EAX, eax);
    CONTROLS_TRACE("menu: the waypoints' act %u (from %u, %s)", (unsigned)now + 1, (unsigned)shown + 1, dir > 0 ? "next" : "previous");
    return now != shown;
}

}  // namespace game
