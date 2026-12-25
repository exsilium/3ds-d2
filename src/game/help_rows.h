// The bottom screen's HELP page (MAP's "?"): the buttons and what each does, as the controls'
// options have them now (issue #208). With skills on the buttons R is a skill's and ZR the layer,
// with the auto-target A and B aim, and so on: the page says the mapping in force, not the one a
// new install has. A row is 12 letters of buttons and 27 of what they do; the page holds 20.
#ifndef D2_GAME_HELP_ROWS_H
#define D2_GAME_HELP_ROWS_H

#include "game/auto_target.h"

#include <string>
#include <vector>

namespace game {

struct HelpRow {
    std::string keys, action;
};
constexpr int kHelpMostRows = 20, kHelpKeysWidth = 12, kHelpActionWidth = 27;

// The font is code page 437: 0x18 to 0x1B are the arrows up, down, right, left.
inline std::vector<HelpRow> help_rows(const AimSettings &s)
{
    const bool pad = s.skill_buttons;            // B, Y, X and R are skills; ZR is the layer
    const std::string layer = pad ? "ZR" : "R";  // the panels' layer
    std::vector<HelpRow> r;
    r.push_back({"Circle pad", s.walk_native ? (s.run_tilt ? "walk, run (game's own)" : "walk (the game's own)")
                               : s.run_tilt  ? "walk; pushed out: run"
                                             : "walk; cursor in menus"});
    r.push_back({"C-stick", "move the cursor"});
    if (pad) {
        r.push_back({"A", s.enabled ? "aims, then left button" : "left mouse button"});
        r.push_back({"B Y X R", s.enabled ? "skills 1-4, at the target" : "skills 1-4"});
        r.push_back({"ZL", "held: skills 5-8; tap: swap"});
        r.push_back({"Y (panel)", "sell or drop the item"});
    } else {
        r.push_back({"A / B", s.enabled ? "aim, then left / right" : "left / right mouse button"});
        r.push_back({"X / Y", "inv. / items; sell or drop"});
        r.push_back({"ZL", "weapon swap"});
    }
    r.push_back({"L", "stand still (held)"});
    r.push_back({"D-pad", s.menu_nav ? "belt 1-4; menus: one step" : "belt potions 1-4"});
    if (s.menu_nav)
        r.push_back({"ZL / ZR", "store tabs, stash pages"});
    r.push_back({"Start", "game menu, close panels"});
    r.push_back({"Select", "top: whole frame / 1:1 zoom"});
    const size_t start_row = r.size() - 2;
    if (pad) {
        if (s.enabled)   // (one row for what ZR does by itself and with the D-pad)
            r.push_back({"ZR, ZR+\x18\x1a\x19", "items shown; pick up"});
        else
            r.push_back({"ZR (held)", "items shown"});
        r.push_back({"ZR+A / ZR+B", "character / skill tree"});
        r.push_back({"ZR+X / ZR+Y", "inventory / quests"});
    } else {
        r.push_back({"R+A / R+B", "character / skill tree"});
        r.push_back({"R+X / R+Y", "automap / quests"});
        r.push_back({"ZR+A/B/Y/X", "skills F1-F4, or R+D-pad"});
    }
    if (s.enabled && !pad)
        r.push_back({"ZR+\x18/\x1a/\x19", "pick up: best / gold / all"});
    r.push_back({layer + "+Start", "Enter (confirm)"});
    r.push_back({layer + "+Select", "on-screen keyboard"});
    r.push_back({"L+" + layer + "+Select", "screenshot to Camera album"});
    r.push_back({"Sel+\x1b\x1a\x18\x19", "tabs; map and its size"});
    if (s.menu_nav)
        r.push_back({"Flick", "menus: one cell or option"});
    r.push_back({"Touch", "touchpad; ZOOM: tap, hold"});
    if (!s.menu_nav && !s.enabled)
        r.push_back({"A,B,Start", "skip a cinematic"});
    r.push_back({"INFO>options", "controls: all of these"});
    if ((int)r.size() > kHelpMostRows) {   // one row too many: Start and Select share one
        r[start_row] = {"Start/Select", "game menu / top screen zoom"};
        r.erase(r.begin() + start_row + 1);
    }
    if ((int)r.size() > kHelpMostRows)     // (the last row says where the options are: it stays)
        r.erase(r.begin() + kHelpMostRows - 1, r.end() - 1);
    return r;
}

}  // namespace game

#endif
