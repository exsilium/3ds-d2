// See pages.h. Derived from PlugY v14.03 (GPL-3.0): each function names
// PlugY's it carries over; the breakpoints are its tables.
#include "plugy/pages.h"

#include "plugy/guest.h"
#include "plugy/points.h"
#include "plugy/strings.h"
#include "plugy/ui.h"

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
constexpr uint32_t kFillArea = 0x004f6300;         // (x1, y1, x2, y2, colour, translucency): ret 0x18
constexpr uint32_t kTogglePage = 0x00455f20;       // (ecx page, edx 1; 0): 2 the character's page
constexpr int kRunesPerPage = 13, kFirstRunesPage = 5;

// strings.inc (scripts/docker.sh plugy-strings).
struct TypeName {
    const char *code, *text, *item;
};
constexpr TypeName kTypes[] = {
#define PLUGY_STR(name, text)
#define PLUGY_TYPE(code, text, item) {code, text, item},
#define PLUGY_STAT_LINE(name, page, stat, x, y, colour, font)
#include "plugy/strings.inc"
#undef PLUGY_STR
#undef PLUGY_TYPE
#undef PLUGY_STAT_LINE
};
struct StatLine {
    const char *name;
    int page;
    uint32_t stat, x, y, colour, font;   // x from the page's left, y from the screen's bottom
};
constexpr StatLine kStatLines[] = {
#define PLUGY_STR(name, text)
#define PLUGY_TYPE(code, text, item)
#define PLUGY_STAT_LINE(name, page, stat, x, y, colour, font) {name, page, stat, x, y, colour, font},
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
// The client's thread's alone.
uint32_t g_page_picture = 0, g_buttons_back = 0;
bool g_tried = false;
enum Held : int { kNoButton, kClose, kPrevious, kNext };
int g_held = kNoButton;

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

// ---- the pages drawn (NewInterface_StatsPageTwo.cpp, NewInterface_Runewords.cpp) ----------------
using namespace ui;

int last_page() { return kFirstRunesPage + g_rune_pages.load(std::memory_order_relaxed) - 1; }

// The three buttons under a page.
Rect page_rect(Cpu &c, int button)
{
    const bool wide_mode = big(c);
    switch (button) {
    case kClose: return {rx(c, 0x110), ry(c, 0x40), 32, 32};
    case kPrevious: return {rx(c, wide_mode ? 0x19 : 0x77), ry(c, 0x40), 32, 32};
    default: return {rx(c, wide_mode ? 0x43 : 0xa1), ry(c, 0x40), 32, 32};
    }
}

void print(Cpu &c, uint32_t wide_at, uint32_t x, uint32_t y, uint32_t colour) { fast_call(c, kPrintString, wide_at, x, {y, colour, 0}); }
void print(Cpu &c, const std::string &text, uint32_t x, uint32_t y, uint32_t colour)
{
    Below mem(c, 0x800);
    print(c, wide(c, mem.va, text), x, y, colour);
}

// printStat
void stat_line(Cpu &c, uint32_t ch, const StatLine &l)
{
    if (l.font)
        fast_call(c, kSetFont, l.font, 0, {});
    const uint32_t x = rx(c, l.x), y = ry(c, l.y);
    const int32_t value = (int32_t)std_call(c, kGetPlayerStat, {ch, l.stat, 0});
    static const struct {
        uint32_t stat;
        const char *name;
    } kResist[] = {{39, "Fire Resist"}, {41, "Lightning Resist"}, {43, "Cold Resist"}, {45, "Poison Resist"}};
    for (const auto &r : kResist)
        if (r.stat == l.stat) {
            char text[64];
            std::snprintf(text, sizeof text, "%s %+d%%", r.name, (int)value);
            print(c, text, x, y, l.colour);
            return;
        }
    // The game's own text for the stat's value; nothing for a value of none, as in PlugY.
    Below mem(c, 0x400);
    c.write_u32(mem.va, 0);
    c.set_reg(d2rt::R_ESI, mem.va);
    std_call(c, kPrintStat, {ch, 0, l.stat, 0, (uint32_t)value});
    print(c, mem.va, x, y, l.colour);
}

// printCharacterBreakpoints, printMercBreakpoints
void breakpoints(Cpu &c, int cls, const StatLine &l)
{
    uint32_t y = ry(c, l.y);
    const uint32_t x = rx(c, l.x);
    fast_call(c, kSetFont, 1, 0, {});
    print(c, std::string(kStr[STR_BREAKPOINTS]) + " : " + (cls < 0 ? kStr[STR_MERCENARIES] : cls < 7 ? kClassNames[cls] : "?"), x, y, l.colour);
    y += 33;
    fast_call(c, kSetFont, 6, 0, {});
    char kind = 0;
    for (const Breakpoints &b : kBreakpoints) {
        if (b.cls != cls)
            continue;
        if (kind && kind != b.what[0])
            y += 13;   // between the block's, the casting's and the hit recovery's
        kind = b.what[0];
        char text[160];
        std::snprintf(text, sizeof text, "%s : %s\\n%s: %d", kStr[STR_BREAKPOINT], b.points, b.what, b.frames);
        print(c, text, x, y, l.colour);
        y += 29;
    }
}

// printRuneword's lines, on the page's ground: a name and its runes, the item types under them.
void rune_words(Cpu &c, int shown)
{
    const uint32_t count_at = std_call(c, kGetNbRunes, {});
    const int count = count_at ? (int)c.read_u32(count_at) : 0;
    const uint32_t first = count > 1 ? std_call(c, kGetRunesBin, {1}) - kRuneSize : 0;
    int complete = 0, row = 0;
    fast_call(c, kSetFont, 6, 0, {});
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
        const uint32_t y = ry(c, 445) + 26 * (uint32_t)row++;
        print(c, fast_call(c, kStringFromIndex, name_id, 0, {}), rx(c, 25), y, kGold);
        {
            Below mem(c, 0x200);
            const uint32_t w = fast_call(c, kGetPixelLen, wide(c, mem.va, runes), 0, {});
            print(c, mem.va, rx(c, 294) - (w < 270 ? w : 270), y, kWhite);
        }
        print(c, types.substr(0, 48), rx(c, 35), y + 11, kDarkGreen);
    }
    g_rune_pages.store(complete ? (complete - 1) / kRunesPerPage + 1 : 1, std::memory_order_relaxed);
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

int pages_shown() { return g_page.load(std::memory_order_relaxed); }

// printNewStatsPageTwo, printRunewordsPage: over the character's page, at its drawing's end.
void pages_draw(Cpu &c)
{
    const int page = pages_shown();
    const uint32_t ch = page ? rt::guest_call(c, kGetClientPlayer, {}) : 0;
    if (!ch)
        return;
    if (!g_tried) {
        g_tried = true;
        g_page_picture = load_picture(c, "EmptyPage");
        g_buttons_back = load_picture(c, "StatsBackground");
    }
    std_call(c, kFillArea, {rx(c, 0), ry(c, 480), rx(c, 0) + 320, ry(c, 480) + 432, 0, 5});
    draw(c, g_page_picture, 0, {rx(c, 0), ry(c, 224), 256, 256});
    draw(c, g_page_picture, 1, {rx(c, 256), ry(c, 224), 64, 256});
    draw(c, g_page_picture, 2, {rx(c, 0), ry(c, 48), 256, 176});
    draw(c, g_page_picture, 3, {rx(c, 256), ry(c, 48), 64, 176});
    fast_call(c, kSetFont, 1, 0, {});
    if (page >= kFirstRunesPage) {
        rune_words(c, page - kFirstRunesPage);
    } else {
        for (const StatLine &l : kStatLines) {
            if (l.page != page)
                continue;
            if (l.stat == 10000)
                breakpoints(c, (int)(c.read_u32(ch + kUnitClass) & 0xff), l);
            else if (l.stat == 10001)
                breakpoints(c, -1, l);
            else
                stat_line(c, ch, l);
        }
    }
    const Rect previous = page_rect(c, kPrevious), next = page_rect(c, kNext), close = page_rect(c, kClose);
    draw(c, g_buttons_back, big(c) ? 1 : 0, {previous.x - 7, previous.y + 8, 88, 46});
    const uint32_t buttons = rt::guest_call(c, kLoadBuySelBtn, {});
    draw(c, buttons, 10 + (g_held == kClose), close);
    draw(c, buttons, 12 + (g_held == kPrevious), previous);
    draw(c, buttons, 14 + (g_held == kNext), next);
    if (mouse_on(c, close)) {
        Below mem(c, 0x100);
        fast_call(c, kSetFont, 1, 0, {});
        fast_call(c, kPrintPopup, fast_call(c, kStringFromIndex, 0x1030, 0, {}), close.x + 16, {close.y - 32, kWhite, 1});
    } else if (mouse_on(c, previous)) {
        popup(c, kStr[STR_PREVIOUS_PAGE], previous);
    } else if (mouse_on(c, next)) {
        char text[64];
        std::snprintf(text, sizeof text, "%s (%d/%d)", kStr[STR_NEXT_PAGE], page, last_page());
        popup(c, text, next);
    }
}

// mouseNewStatsPageTwoLeftDown: a page shown takes every click on the character's page.
bool pages_down(Cpu &c, uint32_t msg)
{
    if (!pages_shown())
        return false;
    const Click at = click_of(c, msg);
    g_held = kNoButton;
    for (int b : {kClose, kPrevious, kNext})
        if (on(page_rect(c, b), at.x, at.y))
            g_held = b;
    take_click(c, msg, g_held != kNoButton);
    return true;
}

// mouseNewStatsPageTwoLeftUp
bool pages_up(Cpu &c, uint32_t msg)
{
    const int page = pages_shown();
    if (!page)
        return false;
    const Click at = click_of(c, msg);
    const int held = g_held;
    g_held = kNoButton;
    if (held != kNoButton && on(page_rect(c, held), at.x, at.y)) {
        if (held == kClose) {
            pages_go(0);
            fast_call(c, kTogglePage, 2, 1, {0});   // the character's page closed, as PlugY's close does
        } else if (held == kPrevious) {
            pages_go(page - 1);   // from the first, the game's own page
        } else {
            pages_go(page < last_page() ? page + 1 : 0);
        }
    }
    take_click(c, msg, false);
    return true;
}

}  // namespace plugy
