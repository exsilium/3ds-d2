// See stash_ui.h. Derived from PlugY v14.03 (GPL-3.0): each function names
// PlugY's it carries over.
#include "plugy/stash_ui.h"

#include "game/native_sites.h"
#include "plugy/extras.h"
#include "plugy/guest.h"
#include "plugy/stash.h"
#include "plugy/strings.h"
#include "plugy/ui.h"

#include <algorithm>
#include <cstdio>
#include <cstring>
#include <string>

namespace plugy {
namespace {

using namespace ui;

constexpr uint32_t kTogglePage = 0x00455f20;       // (ecx page, edx 0; 0): 5 the chat
constexpr uint32_t kInputCommand = 0x007bb638, kInputCommandLen = 0x007bb5e8;
constexpr uint32_t kStashDown = 0x007bce3c;        // the game's marks of a stash button held, as PlugY's stubs set them
constexpr uint32_t kStashMarks[] = {0x007bce3c, 0x007bce34, 0x007bce38, 0x007bce9c};
// Interface_Stash.cpp's buttons: a picture's first frame (the next is the button held).
enum Button : int { kPrevious, kNext, kToggle, kPreviousIndex, kNextIndex, kBtnPut, kBtnTake, kName, kNone };

// The client's thread's alone.
uint32_t g_buttons = 0, g_gold_buttons = 0;   // the pictures, loaded at the first use
bool g_tried = false;
int g_down = kNone;

// getXPreviousBtn and the others, PlugY's defaults.
Rect rect_of(Cpu &c, int button)
{
    const bool big = ui::big(c);
    switch (button) {
    case kPrevious: return {rx(c, big ? 0x80 : 0xaf), ry(c, 0x40), 32, 32};
    case kNext: return {rx(c, big ? 0xa0 : 0xcf), ry(c, 0x40), 32, 32};
    case kToggle: return {rx(c, big ? 0x10 : 0x6f), ry(c, 0x40), 32, 32};
    case kPreviousIndex: return {rx(c, big ? 0x60 : 0x8f), ry(c, 0x40), 32, 32};
    case kNextIndex: return {rx(c, big ? 0xc0 : 0xef), ry(c, 0x40), 32, 32};
    case kBtnPut: return {rx(c, 0x1c), ry(c, 0x1a8), 32, 32};
    case kBtnTake: return {rx(c, 0x105), ry(c, 0x1a8), 32, 32};
    default: return {rx(c, 0x4a), ry(c, 0x19a), 175, 20};
    }
}
Rect gold_field(Cpu &c) { return {rx(c, 0x61), ry(c, 0x1b6), 152, 18}; }
int button_at(Cpu &c, const StashView &v, uint32_t x, uint32_t y)
{
    for (int b = kPrevious; b < kNone; b++) {
        if ((b == kToggle || b == kBtnPut || b == kBtnTake) && !v.has_shared)
            continue;
        if (on(rect_of(c, b), x, y))
            return b;
    }
    return kNone;
}

void load_pictures(Cpu &c)
{
    if (g_tried)
        return;
    g_tried = true;
    g_buttons = load_picture(c, "StashBtns");
    g_gold_buttons = load_picture(c, "SharedGoldBtns");
}

bool shift(Cpu &c) { return key_held(c, kVkShift); }

// getCurrentStashName, with printPageNumber's page for '#'.
// getDefaultStashName's AutoRenameStashPage: the page shown named after what it holds, where every item
// in it is the one unique item, of one set, or the one plain kind. As PlugY has it (its compare of a
// second unique is with the set's name, so two uniques give no name).
std::string name_by_content(Cpu &c)
{
    constexpr uint32_t kFirstItem = 0x0063b2c0, kNextItem = 0x0063dfa0, kItemPage = 0x00628250, kUniqueId = 0x00629da0,
                       kItemsBin = 0x006335f0, kStringFromIndex = 0x00524a30;
    constexpr uint32_t kTablesSets = 0xc0c, kSetsSize = 0x128, kSetsName = 0x02, kTablesSetItems = 0xc18, kSetItemSize = 0x1b8,
                       kSetItemSet = 0x2c, kTablesUniques = 0xc24, kUniqueSize = 0x14c, kUniqueName = 0x22, kItemNameStr = 0xf4,
                       kDataQuality = 0x00, kDataUniqueId = 0x28;
    const uint32_t ch = rt::guest_call(c, kGetClientPlayer, {});
    const uint32_t tables = c.read_u32(kDataTablesVa);
    if (!ch || !tables)
        return std::string();
    auto word = [&](uint32_t at) {
        uint16_t w = 0;
        c.read(at, &w, 2);
        return (int)w;
    };
    int one_unique = -1, unique_name = -1, one_set = -1, set_name = -1, one_misc = -1, misc_name = -1;
    for (uint32_t item = std_call(c, kFirstItem, {c.read_u32(ch + kUnitInventory)}); item; item = std_call(c, kNextItem, {item})) {
        if ((std_call(c, kItemPage, {item}) & 0xff) != 4)
            continue;
        const uint32_t data = c.read_u32(item + kUnitData);
        const uint32_t quality = c.read_u32(data + kDataQuality);
        if (one_unique != 0) {
            if (quality != 7) {
                one_unique = 0;
                unique_name = -1;
            } else {
                const int name = word(c.read_u32(tables + kTablesUniques) + std_call(c, kUniqueId, {item}) * kUniqueSize + kUniqueName);
                if (one_unique < 0) {
                    one_unique = 1;
                    unique_name = name;
                } else if (set_name != name) {
                    one_unique = 0;
                    unique_name = -1;
                }
            }
        }
        if (one_set != 0) {
            if (quality != 5) {
                one_set = 0;
                set_name = -1;
            } else {
                const int set = word(c.read_u32(tables + kTablesSetItems) + c.read_u32(data + kDataUniqueId) * kSetItemSize + kSetItemSet);
                const int name = word(c.read_u32(tables + kTablesSets) + (uint32_t)set * kSetsSize + kSetsName);
                if (one_set < 0) {
                    one_set = 1;
                    set_name = name;
                } else if (set_name != name) {
                    one_set = 0;
                    set_name = -1;
                }
            }
        }
        if (one_misc != 0) {
            const uint32_t bin = quality == 2 ? std_call(c, kItemsBin, {c.read_u32(item + kUnitClass)}) : 0;
            if (!bin) {
                one_misc = 0;
                misc_name = -1;
            } else if (one_misc < 0) {
                one_misc = 1;
                misc_name = word(bin + kItemNameStr);
            } else if (misc_name != word(bin + kItemNameStr)) {
                one_misc = 0;
                misc_name = -1;
            }
        }
    }
    const int index = one_unique == 1 && unique_name >= 0 ? unique_name : one_set == 1 && set_name >= 0 ? set_name : one_misc == 1 ? misc_name : -1;
    std::string out;
    if (index < 0)
        return out;
    const uint32_t wide_at = fast_call(c, kStringFromIndex, (uint32_t)index, 0, {});
    for (uint32_t i = 0; wide_at && i < 40; i++) {
        uint16_t w = 0;
        c.read(wide_at + 2 * i, &w, 2);
        if (!w || w == '\n')
            break;
        if (w == 0xff) {   // a colour's code
            i += 2;
            continue;
        }
        out += w >= 0x20 && w < 0x7f ? (char)w : '?';
    }
    return out;
}

std::string page_name(Cpu &c, const StashView &v)
{
    std::string raw = v.name;
    if (raw.empty() && stash_auto_names()) {
        // The walk of the page's items is a game call an item: made again when the page changes, and
        // twice a second for what is put in or taken out, not at every frame's drawing.
        static std::string kept;
        static uint32_t kept_page = ~0u, draws = 0;
        const uint32_t key = v.page * 2 + (v.shared ? 1 : 0);
        if (key != kept_page || ++draws >= 12) {
            kept = name_by_content(c);
            kept_page = key;
            draws = 0;
        }
        raw = kept;
    }
    if (raw.empty())
        raw = kStr[v.shared ? STR_SHARED_PAGE_NUMBER : STR_PERSONAL_PAGE_NUMBER];
    std::string out;
    for (char k : raw.substr(0, 20))
        out += k == '#' ? std::to_string(v.page + 1) : std::string(1, k);
    return out;
}

// printBtns: at the game's call of 0x454600 while it draws the stash.
uint32_t buttons_native(Cpu &c)
{
    Saved keep(c);
    const StashView v = stash_view();
    if (v.active) {
        load_pictures(c);
        draw(c, g_buttons, 0 + (g_down == kPrevious), rect_of(c, kPrevious));
        draw(c, g_buttons, 2 + (g_down == kNext), rect_of(c, kNext));
        if (v.has_shared)
            draw(c, g_buttons, 4 + (g_down == kToggle) + (v.shared ? 2 : 0), rect_of(c, kToggle));
        draw(c, g_buttons, 8 + (g_down == kPreviousIndex), rect_of(c, kPreviousIndex));
        draw(c, g_buttons, 10 + (g_down == kNextIndex), rect_of(c, kNextIndex));
        if (v.has_shared) {
            draw(c, g_gold_buttons, 0 + (g_down == kBtnPut), rect_of(c, kBtnPut));
            draw(c, g_gold_buttons, 2 + (g_down == kBtnTake), rect_of(c, kBtnTake));
        }
        static const Str kHelp[] = {STR_STASH_PREVIOUS_PAGE, STR_STASH_NEXT_PAGE, STR_TOGGLE_TO_SHARED, STR_STASH_PREVIOUS_INDEX,
                                    STR_STASH_NEXT_INDEX,    STR_PUT_GOLD,        STR_TAKE_GOLD};
        const int over = button_at(c, v, c.read_u32(kMouseX), c.read_u32(kMouseY));
        if (over < kName) {
            popup(c, kStr[over == kToggle && v.shared ? STR_TOGGLE_TO_PERSONAL : kHelp[over]], rect_of(c, over));
        }
    }
    return rt::guest_call(c, kLoadBuySelBtn, {});
}

// printPageNumber: at the game's print of the stash's gold limit; the page's name is printed in its place.
uint32_t page_name_native(Cpu &c)
{
    const uint32_t text = c.reg(d2rt::R_ECX), x = c.reg(d2rt::R_EDX), y = c.arg(0), colour = c.arg(1), flag = c.arg(2);
    Saved keep(c);
    const StashView v = stash_view();
    if (!v.active)
        return fast_call(c, kPrintString, text, x, {y, colour, flag});
    const uint32_t mx = c.read_u32(kMouseX), my = c.read_u32(kMouseY);
    {
        Below mem(c, 0x100);
        std::string name = page_name(c, v);
        wide(c, mem.va, name);
        while (!name.empty() && fast_call(c, kGetPixelLen, mem.va, 0, {}) > 175 - 5) {
            name.pop_back();
            wide(c, mem.va, name);
        }
        const uint32_t ink = v.shared ? (v.main_index ? kRed : v.index ? kOrange : kGold) : (v.main_index ? kYellow : v.index ? kDarkGreen : kWhite);
        fast_call(c, kPrintString, mem.va, x, {y, ink, flag});
    }
    if (on(rect_of(c, kName), mx, my)) {
        char help[0x400];
        std::snprintf(help, sizeof help, kStr[STR_PAGE_TYPE_CHANGE], (unsigned)v.page + 1);   // PlugY's own format
        popup(c, help, rect_of(c, kName));
    }
    const Rect gold = gold_field(c);
    if (on(gold, mx, my)) {   // the gold limit the name took the place of, and the shared gold
        std::string limit;
        for (uint32_t i = 0; i < 80; i++) {
            uint16_t w = 0;
            c.read(text + 2 * i, &w, 2);
            if (!w)
                break;
            limit += w >= 0x20 && w < 0x7f ? (char)w : '?';
        }
        if (v.has_shared)
            limit += std::string("\\n") + kStr[STR_SHARED_GOLD_QUANTITY] + ": " + std::to_string(v.shared_gold);
        popup(c, limit, {gold.x, gold.y - 2, gold.w, gold.h});
    }
    return 0;
}

// manageBtnDown: 1, the click was on one of PlugY's buttons (the game's own handler is not asked).
uint32_t down_native(Cpu &c)
{
    const uint32_t msg = c.arg(0);
    Saved keep(c);
    const StashView v = stash_view();
    if (!v.active || !msg)
        return 0;
    const Click at = click_of(c, msg);
    const int b = button_at(c, v, at.x, at.y);
    if (b == kNone)
        return 0;
    g_down = b;
    take_click(c, msg, true);
    c.write_u32(kStashDown, 1);          // as PlugY's stub leaves the game's handler
    return 1;
}

// manageBtnUp
uint32_t up_native(Cpu &c)
{
    const uint32_t msg = c.arg(0);
    Saved keep(c);
    const int was = g_down;
    g_down = kNone;
    const StashView v = stash_view();
    if (!v.active || !msg)
        return 0;
    const Click at = click_of(c, msg);
    const int b = button_at(c, v, at.x, at.y);
    if (b == kNone)
        return 0;
    if (b == was) {
        const bool far = shift(c);
        switch (b) {
        case kPrevious: stash_ask(far ? kSelectFirst : kSelectPrevious); break;
        case kNext: stash_ask(far ? kSelectLast : kSelectNext); break;
        case kToggle: stash_ask(v.shared ? kSelectSelf : kSelectShared); break;
        case kPreviousIndex: stash_ask(far ? kSelectPreviousIndex2 : kSelectPreviousIndex); break;
        case kNextIndex: stash_ask(far ? kSelectNextIndex2 : kSelectNextIndex); break;
        case kBtnPut: stash_ask(plugy::kPutGold); break;
        case kBtnTake: stash_ask(plugy::kTakeGold); break;
        default:
            if (far) {   // the chat opened with /rp and the page's name
                fast_call(c, kTogglePage, 5, 0, {0});
                const std::string line = "/rp " + page_name(c, v);
                wide(c, kInputCommand, line.substr(0, 24));
                c.write_u32(kInputCommandLen, (uint32_t)std::min<size_t>(line.size(), 24));
            } else {
                stash_ask(v.main_index ? kResetIndex : v.index ? kSetMainIndex : kSetIndex);
            }
        }
    }
    for (uint32_t mark : kStashMarks)   // as PlugY's stub leaves the game's handler
        c.write_u32(mark, 0);
    return 1;
}

}  // namespace

bool install_stash_ui(Cpu &c)
{
    const uint32_t buttons = rt::native_entry("PlugyStashButtons", 0, buttons_native);
    const uint32_t name = rt::native_entry("PlugyStashPageName", 3, page_name_native);
    const uint32_t down = rt::native_entry("PlugyStashDown", 1, down_native);
    const uint32_t up = rt::native_entry("PlugyStashUp", 1, up_native);
    return buttons && name && down && up &&
           game::apply_sites(c, "plugy_stash_ui",
                             {{"PlugyStashButtons", buttons}, {"PlugyStashPageName", name}, {"PlugyStashDown", down}, {"PlugyStashUp", up}});
}

}  // namespace plugy
