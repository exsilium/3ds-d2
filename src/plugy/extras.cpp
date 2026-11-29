// See extras.h. Derived from PlugY v14.03 (GPL-3.0): each function names
// PlugY's it carries over.
#include "plugy/extras.h"

#include "game/native_sites.h"
#include "game/play_options.h"
#include "plugy/guest.h"

#include <atomic>
#include <cstdio>

namespace plugy {
namespace {

constexpr uint32_t kGetItemLevel = 0x006281e0;      // (item): ret 4
constexpr uint32_t kSetColorPopup = 0x004521c0;     // (ecx wide text, edx colour): the text, coloured in place
constexpr uint32_t kPlayersVa = 0x00883d70;         // /players' number (D2SetNbPlayers, 0x535780, writes it if 8 or less)
// The stubs' bytes (native_sites_table.h, plugy_extras): 0 off.
constexpr uint32_t kFlags = 0x006cbfe0;
enum : uint32_t { kFlagRegenMap, kFlagCowPortal, kFlagNihlathak, kFlagLifeMana, kFlagCount };

std::atomic_flag g_lock = ATOMIC_FLAG_INIT;
Extras g_want;            // under g_lock
bool g_changed = true;
Extras g_now;             // the server frame's
uint32_t g_game = 0;      // the game the players' number was last given to

// displayItemlevel: "Item Level: n" and a new line, white, at the popup's end.
uint32_t item_level_native(Cpu &c)
{
    const uint32_t popup = c.arg(0), item = c.arg(1);
    Saved keep(c);
    if (!g_now.item_level || !popup || !item)
        return 0;
    char text[40];
    const int n = std::snprintf(text, sizeof text, "Item Level: %u\n", (unsigned)std_call(c, kGetItemLevel, {item}));
    Below mem(c, 0x100);
    for (int i = 0; i <= n; i++) {
        const uint16_t w = (uint8_t)text[i];
        c.write(mem.va + 2 * i, &w, 2);
    }
    fast_call(c, kSetColorPopup, mem.va, 0, {});
    uint32_t end = popup;   // wcscat
    for (uint16_t w = 1; end < popup + 2 * 0x1800; end += 2) {
        c.read(end, &w, 2);
        if (!w)
            break;
    }
    for (uint32_t i = 0; i < 0x80; i += 2) {
        uint16_t w = 0;
        c.read(mem.va + i, &w, 2);
        c.write(end + i, &w, 2);
        if (!w)
            break;
    }
    return 0;
}

// caller_changeStatPerLevelUp_114, caller_changeSkillPerLevelUp_114: the game's call of 0x6272b0 with
// PlugY's number for each level gained (edi) in place of the game's amount.
uint32_t per_level(Cpu &c, uint32_t mine, uint32_t games)
{
    const uint32_t unit = c.arg(0), stat = c.arg(1), amount = c.arg(2), index = c.arg(3), levels = c.reg(d2rt::R_EDI);
    Saved keep(c);
    return std_call(c, kAddPlayerStat, {unit, stat, mine != games ? mine * levels : amount, index});
}

}  // namespace

bool install_extras(Cpu &c)
{
    const uint32_t item_level = rt::native_entry("PlugyItemLevel", 2, item_level_native);
    const uint32_t stat = rt::native_entry("PlugyLevelStats", 4, [](Cpu &c) { return per_level(c, g_now.stats_per_level, 5); });
    const uint32_t skill = rt::native_entry("PlugyLevelSkills", 4, [](Cpu &c) { return per_level(c, g_now.skills_per_level, 1); });
    return item_level && stat && skill &&
           game::apply_sites(c, "plugy_extras", {{"PlugyItemLevel", item_level}, {"PlugyLevelStats", stat}, {"PlugyLevelSkills", skill}});
}

void set_extras(const Extras &e)
{
    while (g_lock.test_and_set(std::memory_order_acquire)) {}
    g_want = e;
    g_changed = true;
    g_lock.clear(std::memory_order_release);
}

Extras extras_of(uint32_t play, const uint8_t *numbers)
{
    Extras e;
    e.item_level = (play & game::kPlayPlugyItemLevel) != 0;
    e.regen_map = (play & game::kPlayPlugyRegenMap) != 0;
    e.life_mana = (play & game::kPlayPlugyLifeMana) != 0;
    e.cow_portal = (play & game::kPlayPlugyCowPortal) != 0;
    e.nihlathak_portal = (play & game::kPlayPlugyNihlathak) != 0;
    e.stats_per_level = numbers[game::kPlayStatsPerLevel];
    e.skills_per_level = numbers[game::kPlaySkillsPerLevel];
    e.players = numbers[game::kPlayPlayers];
    return e;
}

void extras_frame(Cpu &c, uint32_t game)
{
    bool changed = false;
    while (g_lock.test_and_set(std::memory_order_acquire)) {}
    if (g_changed) {
        g_now = g_want;
        g_changed = false;
        changed = true;
    }
    g_lock.clear(std::memory_order_release);
    if (changed) {
        const uint8_t flags[kFlagCount] = {g_now.regen_map, g_now.cow_portal, g_now.nihlathak_portal, g_now.life_mana};
        c.write(kFlags, flags, sizeof flags);
    }
    // SendPlayersCommand: the number given once to each game (PlugY's message of it is not sent).
    if ((changed || game != g_game) && game && g_now.players > 1 && g_now.players <= 8)
        c.write_u32(kPlayersVa, g_now.players);
    g_game = game;
}

}  // namespace plugy
