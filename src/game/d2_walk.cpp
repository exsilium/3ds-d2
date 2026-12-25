#include "game/d2_walk.h"

#include "game/d2_state.h"
#include "runtime/cpu.h"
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
        rt::logf("walk: the game asked to %s towards %d,%d: it answered %u (%u askings)", run ? "run" : "walk", x, y,
                 (unsigned)took, (unsigned)asked);
    rt::guest_call(c, kClearRecursionClick, {});
    c.set_reg(d2rt::R_ECX, ecx);
    c.set_reg(d2rt::R_EDX, edx);
    return true;
}

}  // namespace game
