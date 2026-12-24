// What PlugY's interfaces drawn in the game's panels share (stash_ui.cpp,
// panel_ui.cpp): the game's drawing calls, a button's place, a picture's
// frame drawn, a popup, the mouse and the keys. Game.exe 1.14d. Derived
// from PlugY v14.03 (GPL-3.0): its d2functions.h and Common.cpp.
#ifndef D2_PLUGY_UI_H
#define D2_PLUGY_UI_H

#include "plugy/extras.h"
#include "plugy/guest.h"

#include <string>

namespace plugy::ui {

constexpr uint32_t kLoadImage = 0x004788b0;        // (ecx file name without .dc6, edx 0): the picture
constexpr uint32_t kPrintImage = 0x004f6480;       // (draw info, x, y, -1, 5, 0): ret 0x18
constexpr uint32_t kPrintString = 0x00502320;      // (ecx wide text, edx x; y, colour, 0): ret 0xc
constexpr uint32_t kPrintPopup = 0x00502280;       // (ecx wide text, edx x; y, colour, centred): ret 0xc
constexpr uint32_t kGetPixelLen = 0x00501820;      // (ecx wide text)
constexpr uint32_t kSetFont = 0x00502ef0;          // (ecx font): the font before
constexpr uint32_t kLoadBuySelBtn = 0x00454600;    // (): the game's own buttons' picture
constexpr uint32_t kPlaySound = 0x004b9a00;        // (ecx sound, edx 0; 0, 0, 0): ret 0xc
constexpr uint32_t kFreeWinMessage = 0x00420290;   // (message): ret 4
constexpr uint32_t kGetClientPlayer = 0x00463dd0;  // (): the client's player
constexpr uint32_t kGetKeyStateAt = 0x006cc45c;    // the import's slot: (key), ret 4
constexpr uint32_t kResolutionVa = 0x007c8cb8;     // 0: 640x480
constexpr uint32_t kResolutionY = 0x00711470, kNegWindowStartY = 0x007a285c, kWindowStartX = 0x007a2858, kMouseY = 0x007a6aac,
                   kMouseX = 0x007a6ab0;
constexpr uint32_t kMsgX = 0x0c, kMsgY = 0x0e, kMsgManaged = 0x18, kMsgUnmanaged = 0x1c;
constexpr uint32_t kDrawSize = 0x48, kDrawImage = 0x34, kDrawFrame = 0x00;   // 1.14d's (PlugY's shifting.ptImage, ptFrame)
enum : uint32_t { kWhite = 0, kRed = 1, kGold = 4, kOrange = 8, kYellow = 9, kDarkGreen = 12 };
constexpr uint32_t kVkShift = 0x10, kVkAlt = 0x12;

// RX, RY: a place from the panel's left and from the screen's bottom.
inline uint32_t rx(Cpu &c, uint32_t v) { return c.read_u32(kWindowStartX) + v; }
inline uint32_t ry(Cpu &c, uint32_t v) { return c.read_u32(kResolutionY) + c.read_u32(kNegWindowStartY) - v; }
inline bool big(Cpu &c) { return c.read_u32(kResolutionVa) != 0; }

struct Rect {
    uint32_t x, y, w, h;   // y: the bottom line, as the game draws a picture
};
// isOnRect
inline bool on(const Rect &r, uint32_t x, uint32_t y) { return x >= r.x && x < r.x + r.w && y > r.y - r.h && y <= r.y; }
inline bool mouse_on(Cpu &c, const Rect &r) { return on(r, c.read_u32(kMouseX), c.read_u32(kMouseY)); }

// A text of the port's as the game's wide string at `at` (the two characters \ and n: a new line).
inline uint32_t wide(Cpu &c, uint32_t at, const std::string &text)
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

inline void popup(Cpu &c, const std::string &text, const Rect &r)
{
    Below mem(c, 0x800);
    fast_call(c, kSetFont, 1, 0, {});
    fast_call(c, kPrintPopup, wide(c, mem.va, text), r.x + r.w / 2, {r.y - r.h, kWhite, 1});
}

// One of PlugY's pictures (extras.h's plugy_picture), loaded: 0 if it could not be.
inline uint32_t load_picture(Cpu &c, const char *name)
{
    if (!plugy_picture(name))
        return 0;
    const std::string path = std::string("PlugY\\") + name;
    Below mem(c, 64);
    c.write(mem.va, path.c_str(), (uint32_t)path.size() + 1);
    const uint32_t picture = fast_call(c, kLoadImage, mem.va, 0, {});
    if (!picture)
        rt::logf("plugy: its picture %s could not be loaded", name);
    return picture;
}

inline void draw(Cpu &c, uint32_t picture, uint32_t frame, const Rect &r)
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

inline bool key_held(Cpu &c, uint32_t vk) { return (int16_t)std_call(c, c.read_u32(kGetKeyStateAt), {vk}) < 0; }

struct Click {
    uint32_t x = 0, y = 0;
};
inline Click click_of(Cpu &c, uint32_t msg)
{
    uint16_t x = 0, y = 0;
    c.read(msg + kMsgX, &x, 2);
    c.read(msg + kMsgY, &y, 2);
    return {x, y};
}
// A button of PlugY's taken: the click's sound, and the message marked done as freeMessage does.
inline void take_click(Cpu &c, uint32_t msg, bool sound)
{
    if (sound)
        fast_call(c, kPlaySound, 4, 0, {0, 0, 0});
    c.write_u32(msg + kMsgManaged, 1);
    c.write_u32(msg + kMsgUnmanaged, 0);
    std_call(c, kFreeWinMessage, {msg});
}

}  // namespace plugy::ui

#endif
