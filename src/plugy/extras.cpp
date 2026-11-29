// See extras.h. Derived from PlugY v14.03 (GPL-3.0): each function names
// PlugY's it carries over.
#include "plugy/extras.h"

#include "game/native_sites.h"
#include "game/play_options.h"
#include "plugy/guest.h"

#include <atomic>
#include <cstdio>
#include <cstring>

namespace plugy {
namespace {

constexpr uint32_t kGetItemLevel = 0x006281e0;      // (item): ret 4
constexpr uint32_t kSetColorPopup = 0x004521c0;     // (ecx wide text, edx colour): the text, coloured in place
constexpr uint32_t kCompileTxt = 0x006122f0;        // (a, file name, fields, &count, record size): the table, ret 0x14
constexpr uint32_t kReadFile = 0x00517079;          // (ecx, edx file name, &size, file, line): the bytes, ret 0xc
constexpr uint32_t kRuneSize = 0x120, kRuneServer = 0x81, kExperienceSize = 0x20, kExperienceRatio = 0x1c;
constexpr uint32_t kPlayersVa = 0x00883d70;         // /players' number (D2SetNbPlayers, 0x535780, writes it if 8 or less)
// The stubs' bytes (native_sites_table.h, plugy_extras): 0 off.
constexpr uint32_t kFlags = 0x006cbfe0;
enum : uint32_t { kFlagRegenMap, kFlagCowPortal, kFlagNihlathak, kFlagLifeMana, kFlagNoBattleNet, kFlagCount };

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

Extras wanted()
{
    while (g_lock.test_and_set(std::memory_order_acquire)) {}
    const Extras e = g_want;
    g_lock.clear(std::memory_order_release);
    return e;
}

// The game's call of its table compiler (0x6122f0: five on the stack, ret 0x14) and the table it gives.
uint32_t compile(Cpu &c) { return std_call(c, kCompileTxt, {c.arg(0), c.arg(1), c.arg(2), c.arg(3), c.arg(4)}); }

// compileRunesTxt: no rune word is the ladder's alone.
uint32_t runes_native(Cpu &c)
{
    const uint32_t count_at = c.arg(3);
    Saved keep(c);
    const uint32_t table = compile(c);
    if (table && count_at && wanted().ladder_runewords)
        for (uint32_t i = 0, n = c.read_u32(count_at); i < n && i < 0x1000; i++)
            wr8(c, table + i * kRuneSize + kRuneServer, 0);
    return table;
}

// modifExperienceBin: the ratio of experience kept is whole (1024) from level 70 on.
uint32_t experience_native(Cpu &c)
{
    Saved keep(c);
    const uint32_t table = compile(c);
    if (table && wanted().full_experience)
        for (uint32_t i = 71; i < 101; i++)
            c.write_u32(table + i * kExperienceSize + kExperienceRatio, 1024);
    return table;
}

// updateHarrogath: the game's read of a file (0x517079: ecx, the name in edx, the size's place, file,
// line; ret 0xc); townWest.ds1's last objects changed if they are the ones PlugY knows.
uint32_t town_file_native(Cpu &c)
{
    const uint32_t ecx = c.reg(d2rt::R_ECX), name = c.reg(d2rt::R_EDX), size_at = c.arg(0), file = c.arg(1), line = c.arg(2);
    Saved keep(c);
    static const char kTown[] = "DATA\\GLOBAL\\TILES\\Expansion\\Town\\townWest.ds1";
    char got[sizeof kTown] = {};
    c.read(name, got, sizeof got);
    if (std::memcmp(got, kTown, sizeof kTown) != 0 || !wanted().cain_at_waypoint)
        return fast_call(c, kReadFile, ecx, name, {size_at, file, line});
    Below mem(c, 16);
    c.write_u32(mem.va, 0);
    const uint32_t at = size_at ? size_at : mem.va;
    const uint32_t data = fast_call(c, kReadFile, ecx, name, {at, file, line});
    const uint32_t size = data ? c.read_u32(at) : 0;
    // The words from the file's end PlugY checks, and what it writes there.
    static const struct {
        uint32_t back, was, to;
    } kWords[] = {
        {0x16c, 0x4d, 0x76}, {0x168, 0x56, 0x3a}, {0x48, 5, 4},       {0x44, 0x4d, 0x76}, {0x40, 0x56, 0x3a},
        {0x3c, 0x4e, 0x76},  {0x38, 0x58, 0x3a},  {0x34, 1, 1},       {0x30, 0x4c, 0x7b}, {0x2c, 0x57, 0x50},
        {0x28, 2, 2},        {0x24, 0x4d, 0x7b},  {0x20, 0x5d, 0x41}, {0x1c, 1, 1},       {0x18, 0x49, 0x7d},
        {0x14, 0x5c, 0x3e},  {0x10, 2, 2},        {0x0c, 0x4f, 0},    {0x08, 0x5b, 0},    {0x04, 2, 0},
    };
    bool known = size > 400;
    for (const auto &w : kWords)
        known = known && c.read_u32(data + size - w.back) == w.was;
    if (known)
        for (const auto &w : kWords)
            c.write_u32(data + size - w.back, w.to);
    rt::logf("plugy: Cain beside Harrogath's waypoint: townWest.ds1 %s", known ? "changed" : "is not the file PlugY knows, left as it is");
    return data;
}

}  // namespace

bool install_extras(Cpu &c)
{
    const uint32_t runes = rt::native_entry("PlugyRunesTxt", 5, runes_native);
    const uint32_t experience = rt::native_entry("PlugyExperienceTxt", 5, experience_native);
    const uint32_t town = rt::native_entry("PlugyTownFile", 3, town_file_native);
    if (!runes || !experience || !town)
        return false;
    const uint32_t item_level = rt::native_entry("PlugyItemLevel", 2, item_level_native);
    const uint32_t stat = rt::native_entry("PlugyLevelStats", 4, [](Cpu &c) { return per_level(c, g_now.stats_per_level, 5); });
    const uint32_t skill = rt::native_entry("PlugyLevelSkills", 4, [](Cpu &c) { return per_level(c, g_now.skills_per_level, 1); });
    return item_level && stat && skill &&
           game::apply_sites(c, "plugy_extras", {{"PlugyItemLevel", item_level},
                                                    {"PlugyLevelStats", stat},
                                                    {"PlugyLevelSkills", skill},
                                                    {"PlugyRunesTxt", runes},
                                                    {"PlugyExperienceTxt", experience},
                                                    {"PlugyTownFile", town}});
}

void set_extras(const Extras &e)
{
    while (g_lock.test_and_set(std::memory_order_acquire)) {}
    g_want = e;
    g_changed = true;
    g_lock.clear(std::memory_order_release);
}

void toggle_life_mana()
{
    while (g_lock.test_and_set(std::memory_order_acquire)) {}
    g_want.life_mana = !g_want.life_mana;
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
    e.no_battle_net = (play & game::kPlayPlugyNoBattleNet) != 0;
    e.ladder_runewords = (play & game::kPlayPlugyLadderRunes) != 0;
    e.full_experience = (play & game::kPlayPlugyFullExperience) != 0;
    e.cain_at_waypoint = (play & game::kPlayPlugyCain) != 0;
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
        const uint8_t flags[kFlagCount] = {g_now.regen_map, g_now.cow_portal, g_now.nihlathak_portal, g_now.life_mana, g_now.no_battle_net};
        c.write(kFlags, flags, sizeof flags);
    }
    // SendPlayersCommand: the number given once to each game (PlugY's message of it is not sent).
    if ((changed || game != g_game) && game && g_now.players > 1 && g_now.players <= 8)
        c.write_u32(kPlayersVa, g_now.players);
    g_game = game;
}

}  // namespace plugy
