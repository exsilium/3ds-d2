// See pages.h. Derived from PlugY v14.03 (GPL-3.0): each function names
// PlugY's it carries over; the breakpoints are its tables.
#include "plugy/pages.h"

#include "plugy/guest.h"
#include "plugy/points.h"

#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstring>

namespace plugy {
namespace {

constexpr uint32_t kPrintStat = 0x004e4d80;        // (esi wide text out; unit, stats, stat, index, value): ret 0x14
constexpr uint32_t kStringFromString = 0x00524e20; // (ecx a key): the game's wide string
constexpr uint32_t kStringFromIndex = 0x00524a30;  // (ecx an index): the game's wide string
constexpr uint32_t kGetNbRunes = 0x00639cb0;       // (): the place of the rune words' count
constexpr uint32_t kGetRunesBin = 0x00639d60;      // (id from 1): its row, ret 4
constexpr uint32_t kGetItemTypesBin = 0x00555c90;  // (ecx type): its row
constexpr uint32_t kItemsBin = 0x006335f0;         // (class): ret 4
constexpr uint32_t kGetCharStatsBin = 0x004833e0;  // (ecx class): its row of CharStats
constexpr uint32_t kGetGemsBin = 0x006372c0;       // (gem): ret 4
constexpr uint32_t kRuneSize = 0x120, kRuneComplete = 0x80, kRuneServer = 0x81, kRuneNameId = 0x82, kRuneTypes = 0x86, kRuneRunes = 0x98;
constexpr uint32_t kItemGemOffset = 0xf0, kGemLetter = 0x20;
constexpr int kRunesPerPage = 11, kFirstRunesPage = 5;
constexpr int kEveryFrames = 8;

// strings.inc (scripts/docker.sh plugy-strings).
struct TypeName {
    const char *code, *text, *item;
};
constexpr TypeName kTypes[] = {
#define PLUGY_STR(name, text)
#define PLUGY_TYPE(code, text, item) {code, text, item},
#define PLUGY_STAT_LINE(name, page, stat)
#include "plugy/strings.inc"
#undef PLUGY_STR
#undef PLUGY_TYPE
#undef PLUGY_STAT_LINE
};
// PlugY's own strings, by name.
enum Str : int {
#define PLUGY_STR(name, text) name,
#define PLUGY_TYPE(code, text, item)
#define PLUGY_STAT_LINE(name, page, stat)
#include "plugy/strings.inc"
#undef PLUGY_STR
};
constexpr const char *kStr[] = {
#define PLUGY_STR(name, text) text,
#include "plugy/strings.inc"
#undef PLUGY_STR
#undef PLUGY_TYPE
#undef PLUGY_STAT_LINE
};
struct StatLine {
    const char *name;
    int page;
    uint32_t stat;
};
constexpr StatLine kStatLines[] = {
#define PLUGY_STR(name, text)
#define PLUGY_TYPE(code, text, item)
#define PLUGY_STAT_LINE(name, page, stat) {name, page, stat},
#include "plugy/strings.inc"
#undef PLUGY_STR
#undef PLUGY_TYPE
#undef PLUGY_STAT_LINE
};

// printCharacterBreakpoints, printMercBreakpoints: by class (-1 the mercenaries), what the frames are of,
// the breakpoints and the frames with none.
struct Breakpoints {
    int cls;
    const char *what, *points;
    int frames;
};
constexpr Breakpoints kBreakpoints[] = {
    {0, "Block Frames - 1H Swinging Weapon", "4 6 11 15 23 29 40 56 80 120 200 480", 17},
    {0, "Block Frames - Other Weapons", "13 32 86 600", 5},
    {0, "Casting Frames", "7 14 22 32 48 68 99 152", 19},
    {0, "Hit Recovery Frames", "6 13 20 32 52 86 174 600", 11},
    {1, "Block Frames", "7 15 27 48 86 200", 9},
    {1, "Casting Frames", "9 20 37 63 105 200", 13},
    {1, "Casting Frames - Lightning/Chain Lightning", "7 15 23 35 52 78 117 194", 19},
    {1, "Hit Recovery Frames", "5 9 14 20 30 42 60 86 142 280", 15},
    {2, "Block Frames", "6 13 20 32 52 86 174 600", 11},
    {2, "Casting Frames - Human Form", "9 18 30 48 75 125", 15},
    {2, "Casting Frames - Vampire Form", "6 11 18 24 35 48 65 86 120 180", 23},
    {2, "Hit Recovery Frames - Human Form", "5 10 16 26 39 56 86 152 377", 13},
    {2, "Hit Recovery Frames - Vampire Form", "2 6 10 16 24 34 48 72 117", 15},
    {3, "Block Frames", "13 32 86 600", 5},
    {3, "Block Frames - Holy Shield", "86", 2},
    {3, "Casting Frames", "9 18 30 48 75 125", 15},
    {3, "Hit Recovery Frames - Spears and Staves", "3 7 13 20 32 48 75 129 280", 13},
    {3, "Hit Recovery Frames - Other Weapons", "7 15 27 48 86 200", 9},
    {4, "Block Frames", "9 20 42 86 280", 7},
    {4, "Casting Frames", "9 20 37 63 105 200", 13},
    {4, "Hit Recovery Frames", "7 15 27 48 86 200", 9},
    {5, "Block Frames - Human Form", "6 13 20 32 52 86 174 600", 11},
    {5, "Block Frames - Bear Form", "5 10 16 27 40 65 109 223", 12},
    {5, "Block Frames - Wolf Form", "7 15 27 48 86 200", 9},
    {5, "Casting Frames - Human Form", "4 10 19 30 46 68 99 163", 18},
    {5, "Casting Frames - Bear Form", "7 15 26 40 63 99 163", 16},
    {5, "Casting Frames - Wolf Form", "6 14 26 40 60 95 157", 16},
    {5, "Hit Recovery Frames - 1H Swinging Weapon", "3 7 13 19 29 42 63 99 174 456", 14},
    {5, "Hit Recovery Frames - Other Weapons", "5 10 16 26 39 56 86 152 377", 13},
    {5, "Hit Recovery Frames - Bear Form", "5 10 16 24 37 54 86 152 360", 13},
    {5, "Hit Recovery Frames - Wolf Form", "9 20 42 86 280", 7},
    {6, "Block Frames", "13 32 86 600", 5},
    {6, "Casting Frames", "8 16 27 42 65 102 174", 16},
    {6, "Hit Recovery Frames", "7 15 27 48 86 200", 9},
    {-1, "Casting Frames - Act 3", "8 15 26 39 58 86 138", 17},
    {-1, "Hit Recovery Frames - Act 1", "6 13 20 32 52 86 174 600", 11},
    {-1, "Hit Recovery Frames - Act 2", "5 9 14 20 30 42 60 86 142 280", 15},
    {-1, "Hit Recovery Frames - Act 3", "5 8 13 18 24 32 46 63 86 133 232 600", 17},
    {-1, "Hit Recovery Frames - Act 5", "7 15 27 48 86 200", 9},
};
constexpr const char *kClassNames[7] = {"Amazon", "Sorceress", "Necromancer", "Paladin", "Barbarian", "Druid", "Assassin"};

std::atomic<bool> g_on{false};
std::atomic<int> g_page{0};          // 0: none shown
std::atomic<int> g_rune_pages{1};
std::atomic<bool> g_panel_open{false};
std::atomic_flag g_lock = ATOMIC_FLAG_INIT;
PagesView g_view;                    // under g_lock
int g_frames = 0, g_built = -1;      // the server's thread's

// A wide string of the game's as the bottom screen writes it: no colour codes, ASCII.
std::string narrow(Cpu &c, uint32_t wide, size_t max = 200)
{
    std::string out;
    for (size_t i = 0; wide && i < max; i++) {
        uint16_t w = 0;
        c.read(wide + 2 * (uint32_t)i, &w, 2);
        if (!w)
            break;
        if (w == 0xff) {   // "\xffc" and a colour's character
            i += 2;
            continue;
        }
        out += w == '\n' ? ' ' : w >= 0x20 && w < 0x7f ? (char)w : '?';
    }
    return out;
}

// printStat: the game's own text for a stat's value ("12% Better Chance of Getting Magic Items").
std::string stat_text(Cpu &c, uint32_t ch, const StatLine &l)
{
    const int32_t value = (int32_t)std_call(c, kGetPlayerStat, {ch, l.stat, 0});
    char text[96];
    static const struct {
        uint32_t stat;
        const char *name;
    } kResist[] = {{39, "Fire Resist"}, {41, "Lightning Resist"}, {43, "Cold Resist"}, {45, "Poison Resist"}};
    for (const auto &r : kResist)
        if (r.stat == l.stat) {
            std::snprintf(text, sizeof text, "%s %+d%%", r.name, (int)value);
            return text;
        }
    Below mem(c, 0x400);
    c.write_u32(mem.va, 0);
    c.set_reg(d2rt::R_ESI, mem.va);
    std_call(c, kPrintStat, {ch, 0, l.stat, 0, (uint32_t)value});
    std::string s = narrow(c, mem.va);
    if (s.empty()) {   // the game writes nothing for a value of none: the table's name and the value
        std::snprintf(text, sizeof text, "%s: %d", l.name, (int)value);
        s = text;
    }
    return s;
}

std::string type_name(Cpu &c, uint32_t type)
{
    const uint32_t bin = fast_call(c, kGetItemTypesBin, type, 0, {});
    if (!bin)
        return "?";
    char code[5] = {};
    c.read(bin, code, 4);
    for (int i = 3; i >= 0 && code[i] == ' '; i--)
        code[i] = 0;
    for (const TypeName &t : kTypes)
        if (!std::strcmp(t.code, code)) {
            if (t.text[0])
                return t.text;
            if (t.item[0]) {   // getLocalTypeString: a string of the game's own
                Below mem(c, 64);
                c.write(mem.va, t.item, (uint32_t)std::strlen(t.item) + 1);
                return narrow(c, fast_call(c, kStringFromString, mem.va, 0, {}));
            }
        }
    return code;
}

void add_wrapped(std::vector<std::string> &lines, const std::string &text, const char *indent = "  ")
{
    constexpr size_t kWide = 40;
    std::string rest = text;
    bool first = true;
    while (!rest.empty()) {
        const size_t room = kWide - (first ? 0 : std::strlen(indent));
        size_t cut = rest.size() <= room ? rest.size() : rest.rfind(' ', room);
        if (cut == std::string::npos || cut == 0)
            cut = room;
        lines.push_back((first ? "" : indent) + rest.substr(0, cut));
        rest.erase(0, cut);
        while (!rest.empty() && rest.front() == ' ')
            rest.erase(rest.begin());
        first = false;
    }
}

// printNewStatsPageTwo, printRunewordsPage: the page as lines.
PagesView build(Cpu &c, uint32_t ch, int page)
{
    PagesView v;
    char text[96];
    if (page == 1 || page == 2) {
        std::snprintf(text, sizeof text, "PlugY: stats, page %d", page);
        v.title = text;
        if (page == 1) {   // printDisplayBaseStatsValue: each stat without its items, and the class's own
            static const struct {
                const char *name;
                uint32_t stat, base_at;
            } kBase[] = {{"Strength", kStatStrength, 0x30}, {"Dexterity", kStatDexterity, 0x31}, {"Vitality", kStatVitality, 0x33},
                         {"Energy", kStatEnergy, 0x32}};
            const uint32_t bin = fast_call(c, kGetCharStatsBin, c.read_u32(ch + kUnitClass), 0, {});
            std::string line;
            for (const auto &b : kBase) {
                std::snprintf(text, sizeof text, "%.3s %d (%d)", b.name, (int)std_call(c, kGetPlayerBaseStat, {ch, b.stat, 0}),
                              bin ? rd8(c, bin + b.base_at) : 1);
                line += (line.empty() ? "" : " ") + std::string(text);
            }
            v.lines.push_back("Base (min): " + line);
            v.lines.back().resize(std::min<size_t>(v.lines.back().size(), 40));
        }
        for (const StatLine &l : kStatLines)
            if (l.page == page)
                v.lines.push_back(stat_text(c, ch, l).substr(0, 40));
    } else if (page == 3 || page == 4) {
        const int cls = page == 3 ? (int)(c.read_u32(ch + kUnitClass) & 0xff) : -1;
        v.title = std::string("PlugY: breakpoints, ") + (cls < 0 ? "mercenaries" : cls < 7 ? kClassNames[cls] : "?");
        for (const Breakpoints &b : kBreakpoints)
            if (b.cls == cls) {
                std::snprintf(text, sizeof text, "%s: %d", b.what, b.frames);
                add_wrapped(v.lines, text);
                add_wrapped(v.lines, std::string("  ") + b.points, "  ");
            }
    } else if (page >= kFirstRunesPage) {
        const uint32_t count_at = std_call(c, kGetNbRunes, {});
        const int count = count_at ? (int)c.read_u32(count_at) : 0;
        const uint32_t first = count > 1 ? std_call(c, kGetRunesBin, {1}) - kRuneSize : 0;
        int complete = 0;
        const int shown = page - kFirstRunesPage;
        for (int i = 0; first && i < count && i < 4096; i++) {
            const uint32_t r = first + (uint32_t)i * kRuneSize;
            if (!rd8(c, r + kRuneComplete) || rd8(c, r + kRuneServer))
                continue;
            complete++;
            if (complete <= shown * kRunesPerPage || complete > (shown + 1) * kRunesPerPage)
                continue;
            uint16_t name_id = 0;
            c.read(r + kRuneNameId, &name_id, 2);
            std::string runes, types;
            for (int k = 0; k < 6; k++) {
                const int32_t rune = (int32_t)c.read_u32(r + kRuneRunes + 4 * k);
                if (rune <= 0)
                    break;
                const uint32_t item = std_call(c, kItemsBin, {(uint32_t)rune});
                const uint32_t gem = item ? std_call(c, kGetGemsBin, {c.read_u32(item + kItemGemOffset)}) : 0;
                char letter[7] = {};
                if (gem)
                    c.read(gem + kGemLetter, letter, 6);
                runes += (k ? " " : "") + std::string(letter);
            }
            for (int k = 0; k < 6; k++) {
                uint16_t type = 0;
                c.read(r + kRuneTypes + 2 * k, &type, 2);
                if (!type)
                    break;
                types += (k ? "/" : "") + type_name(c, type);
            }
            v.lines.push_back((narrow(c, fast_call(c, kStringFromIndex, name_id, 0, {})) + ": " + runes).substr(0, 40));
            v.lines.push_back(("  " + types).substr(0, 40));
        }
        const int pages = complete ? (complete - 1) / kRunesPerPage + 1 : 1;
        g_rune_pages.store(pages, std::memory_order_relaxed);
        std::snprintf(text, sizeof text, "PlugY: rune words, %d of %d", shown + 1, pages);
        v.title = text;
    }
    return v;
}

// ---- NewInterface_CubeListing.cpp ---------------------------------------------------------------
constexpr uint32_t kGetCubeMain = 0x0066a1b0;      // (row): ret 4
constexpr uint32_t kGetNbCubeMain = 0x0066a200;    // (): the rows
constexpr uint32_t kFogGetSavePath = 0x00407050;   // (ecx buffer, edx size)
constexpr uint32_t kTablesUniques = 0xc24, kUniqueSize = 0x14c, kUniqueNameId = 0x22, kTablesSets = 0xc18, kSetSize = 0x1b8,
                   kSetNameId = 0x24, kItemNameStr = 0xf4, kCharStatsName = 0x20;
constexpr const char *kQuality[10] = {nullptr, kStr[STR_CRACKED], kStr[STR_NORMAL], kStr[STR_SUPERIOR], kStr[STR_MAGIC],
                                      kStr[STR_SET], kStr[STR_RARE], kStr[STR_UNIQUE], kStr[STR_CRAFTED], kStr[STR_TEMPERED]};

uint16_t rd16(Cpu &c, uint32_t va)
{
    uint16_t v = 0;
    c.read(va, &v, 2);
    return v;
}
std::string game_string(Cpu &c, uint16_t index) { return narrow(c, fast_call(c, kStringFromIndex, index, 0, {})); }
std::string type_of_row(Cpu &c, uint32_t type)
{
    return fast_call(c, kGetItemTypesBin, type, 0, {}) ? type_name(c, type) : "Unknow Item Type";
}
// A unique's or a set item's name, by quality (7, 5); false: neither.
bool specific_name(Cpu &c, uint8_t quality, uint16_t id, std::string &out)
{
    const uint32_t tables = c.read_u32(kDataTablesVa);
    if (quality == 7)
        out += game_string(c, rd16(c, c.read_u32(tables + kTablesUniques) + (uint32_t)(id - 1) * kUniqueSize + kUniqueNameId));
    else if (quality == 5)
        out += game_string(c, rd16(c, c.read_u32(tables + kTablesSets) + (uint32_t)(id - 1) * kSetSize + kSetNameId));
    else
        return false;
    return true;
}
std::string with_number(const char *format, unsigned n)
{
    char text[96];
    std::snprintf(text, sizeof text, format, n);   // PlugY's own formats: one %u
    return text;
}

// printInputItem
void cube_input(Cpu &c, uint32_t in, std::string &out, int &inputs, bool &no_socket)
{
    const uint16_t flag = rd16(c, in), id = rd16(c, in + 2), specific = rd16(c, in + 4);
    const uint8_t quality = rd8(c, in + 6), quantity = rd8(c, in + 7);
    if (!(flag & 3))
        return;
    if (inputs)
        out += " + ";
    const unsigned nb = quantity > 0 ? quantity : 1;
    inputs += (int)nb;
    if (nb > 1)
        out += std::to_string(nb) + " ";
    static const struct {
        uint16_t bit;
        Str text;
    } kBefore[] = {{0x10, STR_ETHERAL}, {0x20, STR_NOT_ETHERAL}, {0x800, STR_NOT_RUNEWORD}, {0x100, STR_BASIC}, {0x200, STR_EXCEPTIONAL},
                   {0x400, STR_ELITE}};
    for (const auto &b : kBefore)
        if (flag & b.bit)
            out += std::string(kStr[b.text]) + " ";
    if (flag & 0x40) {
        if (!specific_name(c, quality, specific, out)) {
            out += "***Error*** ";
            return;
        }
    } else {
        if (quality >= 1 && quality <= 9)
            out += std::string(kQuality[quality]) + " ";
        if (flag & 2) {
            out += type_of_row(c, id);
        } else if (id == 0xffff) {
            out += kStr[STR_ITEM];
        } else {
            const uint32_t item = std_call(c, kItemsBin, {id});
            out += item ? game_string(c, rd16(c, item + kItemNameStr)) : "?";
        }
    }
    if ((flag & 0x80) && !(flag & 0x400))
        out += std::string(" ") + kStr[STR_INCLUDE_UPGRADED];
    if (flag & 4) {
        out += std::string(" ") + kStr[STR_WITHOUT_SOCKET];
        no_socket = true;
    }
    if (flag & 8)
        out += std::string(" ") + kStr[STR_WITH_SOCKETS];
}

// printOutputItem
void cube_output(Cpu &c, uint32_t o, std::string &out, int &outputs, bool no_socket)
{
    const uint16_t flag = rd16(c, o), id = rd16(c, o + 2), specific = rd16(c, o + 4);
    const uint8_t quality = rd8(c, o + 6), quantity = rd8(c, o + 7), type = rd8(c, o + 8);
    if (!type)
        return;
    if (outputs > 0)
        out += " + ";
    outputs++;
    if (type >= 1 && type <= 3) {
        out += kStr[type == 1 ? STR_COW_PORTAL : type == 2 ? STR_PANDEMONIUM_PORTAL : STR_PANDEMONIUM_FINAL_PORTAL];
        return;
    }
    const bool sockets = (flag & 2) != 0;
    if (quantity > 1 && !sockets)
        out += quantity == 255 ? std::string(kStr[STR_FULL]) + " " : std::to_string(quantity) + " ";
    auto word = [&](Str s) { out += std::string(kStr[s]) + " "; };
    if (flag & 0x200)
        word(STR_REPAIR);
    if ((flag & 0x200) && (flag & 0x400))
        word(STR_AND);
    if (flag & 0x400)
        word(STR_RECHARGE);
    if (flag & 0x10)
        word(STR_DESTROY_FILLERS);
    if (flag & 0x20)
        word(STR_REMOVE_FILLERS);
    if (flag & 0x40)
        word(STR_REGENERATE);
    if (flag & 0x80)
        word(STR_UPGRADE_TO_EXCEPTIONAL);
    if (flag & 0x100)
        word(STR_UPGRADE_TO_ELITE);
    if (flag & 4)
        word(STR_ETHERAL);
    if (flag & 8) {
        if (!specific_name(c, quality, specific, out)) {
            out += "***Error***";
            return;
        }
    } else {
        if (quality >= 1 && quality <= 9)
            out += std::string(kQuality[quality]) + " ";
        switch (type) {
        case 0xfc: {
            const uint32_t item = std_call(c, kItemsBin, {id});
            out += item ? game_string(c, rd16(c, item + kItemNameStr)) : "?";
            break;
        }
        case 0xfd: out += type_of_row(c, id); break;
        case 0xfe: out += kStr[STR_ITEM]; break;
        case 0xff: out += kStr[STR_ITEM_SAME_TYPE]; break;
        default: out += "***Error*** "; return;
        }
    }
    if (sockets || no_socket) {
        out += " ";
        out += quantity >= 1 ? with_number(kStr[STR_WITH_N_SOCKETS], quantity) : std::string(kStr[STR_WITH_SOCKETS]);
    }
}

// print: a recipe as a line; false, the row is not in use.
bool cube_line(Cpu &c, uint32_t row, std::string &out)
{
    if (!row || !rd8(c, row))
        return false;
    bool no_socket = false;
    int inputs = 0, outputs = 0;
    for (uint32_t i = 0; i < 7; i++)
        cube_input(c, row + 0x14 + 8 * i, out, inputs, no_socket);
    if (inputs != rd8(c, row + 0x10)) {
        out += " *** ERROR : numInputs(" + std::to_string(rd8(c, row + 0x10)) + ") != realNbInputs(" + std::to_string(inputs) + ") ***";
        return true;
    }
    out += " => ";
    for (uint32_t i = 0; i < 3; i++)
        cube_output(c, row + 0x4c + 0x54 * i, out, outputs, no_socket);
    const uint8_t min_diff = rd8(c, row + 2), cls = rd8(c, row + 3), op = rd8(c, row + 4);
    if (min_diff == 1)
        out += std::string(" ") + kStr[STR_ONLY_N_H];
    else if (min_diff == 2)
        out += std::string(" ") + kStr[STR_ONLY_HELL];
    if (cls != 0xff) {
        const uint32_t stats = fast_call(c, kGetCharStatsBin, cls, 0, {});
        char name[17] = {};
        if (stats)
            c.read(stats + kCharStatsName, name, 16);
        out += std::string(" (") + name + " only)";   // STR_ONLY_CLASS, "%hs only"
    }
    if (op > 0 && op != 28)
        out += " [op" + std::to_string(op) + "(" + std::to_string(c.read_u32(row + 8)) + "," + std::to_string(c.read_u32(row + 0xc)) + ")]";
    return true;
}

int last_page() { return kFirstRunesPage + g_rune_pages.load(std::memory_order_relaxed) - 1; }

void publish(const PagesView &v)
{
    while (g_lock.test_and_set(std::memory_order_acquire)) {}
    g_view = v;
    g_lock.clear(std::memory_order_release);
}

}  // namespace

void set_pages(bool on)
{
    g_on.store(on, std::memory_order_relaxed);
    if (!on)
        g_page.store(0, std::memory_order_relaxed);
}
bool pages_on() { return g_on.load(std::memory_order_relaxed); }

void pages_go(int page)
{
    if (page < 0 || !pages_on())
        page = 0;
    if (page > last_page())
        page = last_page();
    g_page.store(page, std::memory_order_relaxed);
}

void pages_frame(Cpu &c)
{
    const int page = g_page.load(std::memory_order_relaxed);
    if (!page) {
        if (g_built) {
            publish(PagesView());
            g_built = 0;
        }
        return;
    }
    if (page == g_built && ++g_frames % kEveryFrames)
        return;
    const uint32_t ch = c.read_u32(kClientPlayerVa);
    if (!ch)
        return;
    Saved keep(c);
    publish(build(c, ch, page));
    g_built = page;
}

// listAllCubeFormula: cube.txt in the save folder, a recipe a line.
void pages_list_cube(Cpu &c)
{
    Saved keep(c);
    std::string host;
    {
        Below mem(c, 512);
        wr8(c, mem.va, 0);
        fast_call(c, kFogGetSavePath, mem.va, 512 - 40, {});
        std::string guest;
        for (uint32_t i = 0; i < 512; i++) {
            const char ch8 = (char)rd8(c, mem.va + i);
            if (!ch8)
                break;
            guest += ch8;
        }
        if (!rt::host_path(guest + "cube.txt", true, host))
            return;
    }
    FILE *f = std::fopen(host.c_str(), "w");
    if (!f) {
        rt::logf("plugy: cube.txt could not be written");
        return;
    }
    const int rows = (int)std_call(c, kGetNbCubeMain, {});
    int line = 0;
    for (int i = 0; i < rows && i < 0x4000; i++) {
        std::string text;
        if (cube_line(c, std_call(c, kGetCubeMain, {(uint32_t)i}), text))
            std::fprintf(f, "%3d: %s\n", ++line, text.c_str());
    }
    std::fclose(f);
    rt::logf("plugy: %d cube recipes written to cube.txt in the save folder", line);
}

PagesView pages_view()
{
    while (g_lock.test_and_set(std::memory_order_acquire)) {}
    const PagesView v = g_view;
    g_lock.clear(std::memory_order_release);
    return v;
}

std::vector<std::string> panel_row(bool in_game, uint64_t ui)
{
    const bool character = in_game && (ui >> 2 & 1);
    if (!character || !pages_on())
        g_page.store(0, std::memory_order_relaxed);   // closeStatsPage: the pages go with the character's page
    g_panel_open.store(character, std::memory_order_relaxed);
    if (g_page.load(std::memory_order_relaxed))
        return {"<", ">", "", "", "", "close"};
    std::vector<std::string> row = points_row(in_game, ui);
    if (character && pages_on()) {
        row.resize(6);
        row[5] = "pages";
    }
    return row;
}

void panel_button(int button)
{
    if (button < 0)
        return;
    const int page = g_page.load(std::memory_order_relaxed);
    if (page) {
        if (button == 0)
            pages_go(page > 1 ? page - 1 : last_page());
        else if (button == 1)
            pages_go(page < last_page() ? page + 1 : 1);
        else if (button == 5)
            pages_go(0);
    } else if (button == 5 && g_panel_open.load(std::memory_order_relaxed) && pages_on()) {
        pages_go(1);
    } else {
        points_button(button);
    }
}

}  // namespace plugy
