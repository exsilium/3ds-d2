// See stash_ui.h. Derived from PlugY v14.03 (GPL-3.0): each function names
// PlugY's it carries over.
#include "plugy/stash_ui.h"

#include "game/native_sites.h"
#include "plugy/extras.h"
#include "plugy/guest.h"
#include "plugy/stash.h"
#include "plugy/strings.h"

#include <algorithm>
#include <cstdio>
#include <cstring>
#include <string>

namespace plugy {
namespace {

constexpr uint32_t kLoadImage = 0x004788b0;        // (ecx file name without .dc6, edx 0): the picture
constexpr uint32_t kPrintImage = 0x004f6480;       // (draw info, x, y, -1, 5, 0): ret 0x18
constexpr uint32_t kPrintString = 0x00502320;      // (ecx wide text, edx x; y, colour, 0): ret 0xc
constexpr uint32_t kPrintPopup = 0x00502280;       // (ecx wide text, edx x; y, colour, centred): ret 0xc
constexpr uint32_t kGetPixelLen = 0x00501820;      // (ecx wide text)
constexpr uint32_t kSetFont = 0x00502ef0;          // (ecx font): the font before
constexpr uint32_t kLoadBuySelBtn = 0x00454600;    // (): the game's call the buttons are drawn at
constexpr uint32_t kPlaySound = 0x004b9a00;        // (ecx sound, edx 0; 0, 0, 0): ret 0xc
constexpr uint32_t kFreeWinMessage = 0x00420290;   // (message): ret 4
constexpr uint32_t kTogglePage = 0x00455f20;       // (ecx page, edx 0; 0): 5 the chat
constexpr uint32_t kGetKeyStateAt = 0x006cc45c;    // the import's slot: (key), ret 4
constexpr uint32_t kResolutionVa = 0x007c8cb8;     // 0: 640x480
constexpr uint32_t kResolutionY = 0x00711470, kNegWindowStartY = 0x007a285c, kWindowStartX = 0x007a2858, kMouseY = 0x007a6aac,
                   kMouseX = 0x007a6ab0;
constexpr uint32_t kInputCommand = 0x007bb638, kInputCommandLen = 0x007bb5e8;
constexpr uint32_t kStashDown = 0x007bce3c;        // the game's marks of a stash button held, as PlugY's stubs set them
constexpr uint32_t kStashMarks[] = {0x007bce3c, 0x007bce34, 0x007bce38, 0x007bce9c};
constexpr uint32_t kMsgX = 0x0c, kMsgY = 0x0e, kMsgManaged = 0x18, kMsgUnmanaged = 0x1c;
constexpr uint32_t kDrawSize = 0x48, kDrawImage = 0x34, kDrawFrame = 0x00;   // 1.14d's (PlugY's shifting.ptImage, ptFrame)
enum : uint32_t { kWhite = 0, kRed = 1, kGold = 4, kOrange = 8, kYellow = 9, kDarkGreen = 12 };
// Interface_Stash.cpp's buttons: a picture's first frame (the next is the button held).
enum Button : int { kPrevious, kNext, kToggle, kPreviousIndex, kNextIndex, kBtnPut, kBtnTake, kName, kNone };

// The client's thread's alone.
uint32_t g_buttons = 0, g_gold_buttons = 0;   // the pictures, loaded at the first use
bool g_tried = false;
int g_down = kNone;

uint32_t rx(Cpu &c, uint32_t v) { return c.read_u32(kWindowStartX) + v; }
uint32_t ry(Cpu &c, uint32_t v) { return c.read_u32(kResolutionY) + c.read_u32(kNegWindowStartY) - v; }

struct Rect {
    uint32_t x, y, w, h;   // y: the bottom line, as the game draws a picture
};
// getXPreviousBtn and the others, PlugY's defaults.
Rect rect_of(Cpu &c, int button)
{
    const bool big = c.read_u32(kResolutionVa) != 0;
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
// isOnRect
bool on(const Rect &r, uint32_t x, uint32_t y) { return x >= r.x && x < r.x + r.w && y > r.y - r.h && y <= r.y; }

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

// A text of the port's as the game's wide string, in memory lent under the stack ("\\n": a new line).
uint32_t wide(Cpu &c, uint32_t at, const std::string &text)
{
    uint32_t n = 0;
    for (size_t i = 0; i < text.size() && n < 0x3f0; i++) {
        uint16_t w = (uint8_t)text[i];
        if (text[i] == '\\' && i + 1 < text.size() && text[i + 1] == 'n') {
            w = '\n';
            i++;
        }
        c.write(at + 2 * n++, &w, 2);
    }
    const uint16_t zero = 0;
    c.write(at + 2 * n, &zero, 2);
    return at;
}

void popup(Cpu &c, const std::string &text, const Rect &r)
{
    Below mem(c, 0x800);
    fast_call(c, kPrintPopup, wide(c, mem.va, text), r.x + r.w / 2, {r.y - r.h, kWhite, 1});
}

void load_pictures(Cpu &c)
{
    if (g_tried)
        return;
    g_tried = true;
    Below mem(c, 64);
    if (plugy_picture("StashBtns")) {
        static const char kName[] = "PlugY\\StashBtns";
        c.write(mem.va, kName, sizeof kName);
        g_buttons = fast_call(c, kLoadImage, mem.va, 0, {});
    }
    if (plugy_picture("SharedGoldBtns")) {
        static const char kGoldName[] = "PlugY\\SharedGoldBtns";
        c.write(mem.va, kGoldName, sizeof kGoldName);
        g_gold_buttons = fast_call(c, kLoadImage, mem.va, 0, {});
    }
    if (!g_buttons || !g_gold_buttons)
        rt::logf("plugy stash: its buttons' pictures could not be loaded (%08x, %08x)", (unsigned)g_buttons, (unsigned)g_gold_buttons);
}

void draw(Cpu &c, uint32_t picture, uint32_t frame, const Rect &r)
{
    if (!picture)
        return;
    Below mem(c, kDrawSize);
    uint8_t zero[kDrawSize] = {};
    c.write(mem.va, zero, sizeof zero);
    c.write_u32(mem.va + kDrawImage, picture);
    c.write_u32(mem.va + kDrawFrame, frame);
    std_call(c, kPrintImage, {mem.va, r.x, r.y, 0xffffffffu, 5, 0});
}

bool shift(Cpu &c) { return (int16_t)std_call(c, c.read_u32(kGetKeyStateAt), {0x10}) < 0; }

// getCurrentStashName, with printPageNumber's page for '#'.
std::string page_name(const StashView &v)
{
    const std::string raw = !v.name.empty() ? v.name : kStr[v.shared ? STR_SHARED_PAGE_NUMBER : STR_PERSONAL_PAGE_NUMBER];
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
            fast_call(c, kSetFont, 1, 0, {});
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
        std::string name = page_name(v);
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
    uint16_t x = 0, y = 0;
    c.read(msg + kMsgX, &x, 2);
    c.read(msg + kMsgY, &y, 2);
    const int b = button_at(c, v, x, y);
    if (b == kNone)
        return 0;
    g_down = b;
    fast_call(c, kPlaySound, 4, 0, {0, 0, 0});
    c.write_u32(msg + kMsgManaged, 1);   // freeMessage
    c.write_u32(msg + kMsgUnmanaged, 0);
    std_call(c, kFreeWinMessage, {msg});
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
    uint16_t x = 0, y = 0;
    c.read(msg + kMsgX, &x, 2);
    c.read(msg + kMsgY, &y, 2);
    const int b = button_at(c, v, x, y);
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
                const std::string line = "/rp " + page_name(v);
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
