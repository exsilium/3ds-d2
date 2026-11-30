// See extras.h. Derived from PlugY v14.03 (GPL-3.0): each function names
// PlugY's it carries over.
#include "plugy/extras.h"

#include "game/native_sites.h"
#include "game/play_options.h"
#include "plugy/guest.h"

#include <atomic>
#include <cctype>
#include <cstdio>
#include <cstring>
#include <string>

#include <sys/stat.h>

namespace plugy {
namespace {

constexpr uint32_t kGetItemLevel = 0x006281e0;      // (item): ret 4
constexpr uint32_t kSetColorPopup = 0x004521c0;     // (ecx wide text, edx colour): the text, coloured in place
constexpr uint32_t kRunesTable = 0x0096ca9c, kRunesCount = 0x0096ca98, kExperienceTable = 0x0096c8a8, kInventoryTable = 0x0096d4f4;
constexpr uint32_t kReadFile = 0x00517079;          // (ecx, edx file name, &size, file, line): the bytes, ret 0xc
constexpr uint32_t kRuneSize = 0x120, kRuneServer = 0x81, kExperienceSize = 0x20, kExperienceRatio = 0x1c;
constexpr uint32_t kPlayersVa = 0x00883d70;         // /players' number (D2SetNbPlayers, 0x535780, writes it if 8 or less)
// The stubs' bytes (native_sites_table.h, plugy_extras): 0 off.
constexpr uint32_t kFlags = 0x006cbfe0;
enum : uint32_t { kFlagRegenMap, kFlagCowPortal, kFlagNihlathak, kFlagLifeMana, kFlagNoBattleNet, kFlagShiftLimit, kFlagSkillButton, kFlagCount };
constexpr uint32_t kFlagBigStash = kFlags + 8;      // written once, as Inventory.txt is compiled
constexpr uint32_t kInventorySize = 0xf0, kGridX = 0x10, kGridY = 0x11, kGridLeft = 0x14, kGridRight = 0x18, kGridTop = 0x1c,
                   kGridBottom = 0x20;
constexpr char kPanelFile[] = "PlugY\\TradeStash.dc6";

std::atomic_flag g_lock = ATOMIC_FLAG_INIT;
Extras g_want;            // under g_lock
bool g_changed = true;
Extras g_now;             // the server frame's
bool g_installed = false;   // install_extras applied its sites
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

// The three tables are changed where the game has just compiled them: the native is called in the place
// of the game's store of the table (eax), does that store, and makes no call of the game (a call of the
// compiler from a native is one Box86 cuts short: the Linux lane's rune words were none).

// compileRunesTxt: no rune word is the ladder's alone.
uint32_t runes_native(Cpu &c)
{
    const uint32_t table = c.reg(d2rt::R_EAX);
    c.write_u32(kRunesTable, table);   // the game's instruction the site took
    if (table && wanted().ladder_runewords)
        for (uint32_t i = 0, n = c.read_u32(kRunesCount); i < n && i < 0x1000; i++)
            wr8(c, table + i * kRuneSize + kRuneServer, 0);
    return table;
}

// modifExperienceBin: the ratio of experience kept is whole (1024) from level 70 on.
uint32_t experience_native(Cpu &c)
{
    const uint32_t table = c.reg(d2rt::R_EAX);
    c.write_u32(kExperienceTable, table);   // the game's instruction the site took
    if (table && wanted().full_experience)
        for (uint32_t i = 71; i < 101; i++)
            c.write_u32(table + i * kExperienceSize + kExperienceRatio, 1024);
    return table;
}

// PlugY's stash panel (TradeStash.dc6 of its installer), carried in the program and written beside the
// saves as PlugY\TradeStash.dc6, where the game's own file layer finds it.
extern "C" const uint8_t plugy_trade_stash[], plugy_trade_stash_end[], plugy_stash_btns[], plugy_stash_btns_end[],
    plugy_gold_btns[], plugy_gold_btns_end[], plugy_stat_btns[], plugy_stat_btns_end[], plugy_skill_btns[], plugy_skill_btns_end[],
    plugy_empty_page[], plugy_empty_page_end[], plugy_stats_back[], plugy_stats_back_end[];
__asm__(".section .rodata\n"
        ".global plugy_trade_stash\n"
        ".global plugy_trade_stash_end\n"
        ".global plugy_stash_btns\n"
        ".global plugy_stash_btns_end\n"
        ".global plugy_gold_btns\n"
        ".global plugy_gold_btns_end\n"
        "plugy_trade_stash:\n"
        ".incbin \"third_party/PlugY/PlugYInstaller/PlugY/TradeStash.dc6\"\n"
        "plugy_trade_stash_end:\n"
        "plugy_stash_btns:\n"
        ".incbin \"third_party/PlugY/PlugYInstaller/PlugY/StashBtns.dc6\"\n"
        "plugy_stash_btns_end:\n"
        "plugy_gold_btns:\n"
        ".incbin \"third_party/PlugY/PlugYInstaller/PlugY/SharedGoldBtns.dc6\"\n"
        "plugy_gold_btns_end:\n"
        ".global plugy_stat_btns\n"
        ".global plugy_stat_btns_end\n"
        ".global plugy_skill_btns\n"
        ".global plugy_skill_btns_end\n"
        "plugy_stat_btns:\n"
        ".incbin \"third_party/PlugY/PlugYInstaller/PlugY/UnassignStatsBtns.dc6\"\n"
        "plugy_stat_btns_end:\n"
        "plugy_skill_btns:\n"
        ".incbin \"third_party/PlugY/PlugYInstaller/PlugY/UnassignSkillsBtns.dc6\"\n"
        "plugy_skill_btns_end:\n"
        ".global plugy_empty_page\n"
        ".global plugy_empty_page_end\n"
        ".global plugy_stats_back\n"
        ".global plugy_stats_back_end\n"
        "plugy_empty_page:\n"
        ".incbin \"third_party/PlugY/PlugYInstaller/PlugY/EmptyPage.dc6\"\n"
        "plugy_empty_page_end:\n"
        "plugy_stats_back:\n"
        ".incbin \"third_party/PlugY/PlugYInstaller/PlugY/StatsBackground.dc6\"\n"
        "plugy_stats_back_end:\n"
        ".text\n");
bool write_file(const char *guest, const uint8_t *begin, const uint8_t *end);
bool panel_file() { return write_file(kPanelFile, plugy_trade_stash, plugy_trade_stash_end); }
bool write_file(const char *kPanelFile, const uint8_t *plugy_trade_stash, const uint8_t *plugy_trade_stash_end)
{
    std::string host;
    if (rt::host_path(kPanelFile, false, host))
        return true;
    // The folder first: the runtime makes one only where the game's own data has it.
    std::string probe;
    if (!rt::host_path("plugy.tmp", true, probe))
        return false;
    const std::string folder = probe.substr(0, probe.size() - std::strlen("plugy.tmp")) + "PlugY";
    ::mkdir(folder.c_str(), 0777);
    rt::host_path_changed(folder);   // the shims keep "absent" for a path they looked at
    if (!rt::host_path(kPanelFile, true, host))
        return false;
    FILE *f = std::fopen(host.c_str(), "wb");
    if (!f)
        return false;
    const size_t n = (size_t)(plugy_trade_stash_end - plugy_trade_stash);
    const bool ok = std::fwrite(plugy_trade_stash, 1, n, f) == n;
    std::fclose(f);
    rt::host_path_changed(host);
    return ok;
}

// modifStashGrid: Inventory.txt's two stash rows (640x480's and 800x600's) ten squares by ten.
uint32_t inventory_native(Cpu &c)
{
    const uint32_t table = c.reg(d2rt::R_EAX);
    c.write_u32(kInventoryTable, table);   // the game's instruction the site took
    const bool want = table && wanted().big_stash;
    const bool on = want && panel_file();
    if (want && !on)
        rt::logf("plugy: the big stash is left off: its panel (%s) could not be written beside the saves", kPanelFile);
    wr8(c, kFlagBigStash, on);
    if (on) {
        static const struct {
            uint32_t row, dx, dy;
        } kRows[] = {{12, 0, 0}, {28, 80, 60}};
        for (const auto &r : kRows) {
            const uint32_t inv = table + r.row * kInventorySize;
            wr8(c, inv + kGridX, 10);
            wr8(c, inv + kGridY, 10);
            c.write_u32(inv + kGridLeft, 16 + r.dx);
            c.write_u32(inv + kGridRight, 302 + r.dx);
            c.write_u32(inv + kGridTop, 82 + r.dy);
            c.write_u32(inv + kGridBottom, 371 + r.dy);
        }
        rt::logf("plugy: the stash is ten squares by ten");
    }
    return table;
}

// isModFile_114: a file of PlugY's own folder is opened from the disk, not the archives.
uint32_t mod_file_native(Cpu &c)
{
    const uint32_t name = c.arg(0);
    Saved keep(c);
    char got[64] = {};
    if (name)
        c.read(name, got, sizeof got - 1);
    for (char *p = got; *p; p++)
        *p = (char)std::tolower((unsigned char)*p);
    if (std::strstr(got, "plugy\\") == nullptr)
        return 0;
    std::string host;
    const bool found = rt::host_path(got, false, host);
    static int said = 0;
    if (said < 8) {   // each of PlugY's files, at the first games' opens
        said++;
        rt::logf("plugy: %s %s", got, found ? "is opened from beside the saves" : "is not beside the saves");
    }
    return found;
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
    const uint32_t runes = rt::native_entry("PlugyRunesTxt", 0, runes_native);
    const uint32_t experience = rt::native_entry("PlugyExperienceTxt", 0, experience_native);
    const uint32_t town = rt::native_entry("PlugyTownFile", 3, town_file_native);
    const uint32_t inventory = rt::native_entry("PlugyInventoryTxt", 0, inventory_native);
    const uint32_t mod_file = rt::native_entry("PlugyModFile", 1, mod_file_native);
    if (!runes || !experience || !town || !inventory || !mod_file)
        return false;
    const uint32_t item_level = rt::native_entry("PlugyItemLevel", 2, item_level_native);
    const uint32_t stat = rt::native_entry("PlugyLevelStats", 4, [](Cpu &c) { return per_level(c, g_now.stats_per_level, 5); });
    const uint32_t skill = rt::native_entry("PlugyLevelSkills", 4, [](Cpu &c) { return per_level(c, g_now.skills_per_level, 1); });
    g_installed = item_level && stat && skill &&
                  game::apply_sites(c, "plugy_extras", {{"PlugyItemLevel", item_level},
                                                    {"PlugyLevelStats", stat},
                                                    {"PlugyLevelSkills", skill},
                                                    {"PlugyRunesTxt", runes},
                                                    {"PlugyExperienceTxt", experience},
                                                    {"PlugyTownFile", town},
                                                    {"PlugyInventoryTxt", inventory},
                                                    {"PlugyModFile", mod_file}});
    return g_installed;
}

void set_extras(const Extras &e)
{
    while (g_lock.test_and_set(std::memory_order_acquire)) {}
    g_want = e;
    g_changed = true;
    g_lock.clear(std::memory_order_release);
}

bool plugy_picture(const char *name)
{
    static const struct {
        const char *name;
        const uint8_t *begin, *end;
    } kPictures[] = {{"StashBtns", plugy_stash_btns, plugy_stash_btns_end},
                     {"SharedGoldBtns", plugy_gold_btns, plugy_gold_btns_end},
                     {"UnassignStatsBtns", plugy_stat_btns, plugy_stat_btns_end},
                     {"UnassignSkillsBtns", plugy_skill_btns, plugy_skill_btns_end},
                     {"EmptyPage", plugy_empty_page, plugy_empty_page_end},
                     {"StatsBackground", plugy_stats_back, plugy_stats_back_end}};
    for (const auto &p : kPictures)
        if (!std::strcmp(name, p.name))
            return write_file((std::string("PlugY\\") + name + ".dc6").c_str(), p.begin, p.end);
    return false;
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
    e.skill_button = (play & game::kPlayPlugySkillPoints) != 0;
    e.shift_limit = (play & game::kPlayPlugyShiftLimit) != 0;
    e.big_stash = (play & game::kPlayPlugyBigStash) != 0;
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
    if (!g_installed)   // the x86 build: no site reads the bytes, and nothing of PlugY's is done
        return;
    if (changed) {
        const uint8_t flags[kFlagCount] = {g_now.regen_map, g_now.cow_portal, g_now.nihlathak_portal, g_now.life_mana, g_now.no_battle_net, g_now.shift_limit, g_now.skill_button};
        c.write(kFlags, flags, sizeof flags);
    }
    // SendPlayersCommand: the number given once to each game (PlugY's message of it is not sent).
    if ((changed || game != g_game) && game && g_now.players > 1 && g_now.players <= 8)
        c.write_u32(kPlayersVa, g_now.players);
    g_game = game;
}

}  // namespace plugy
