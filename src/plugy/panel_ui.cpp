// See panel_ui.h. Derived from PlugY v14.03 (GPL-3.0): each function names
// PlugY's it carries over.
#include "plugy/panel_ui.h"

#include "game/native_sites.h"
#include "plugy/pages.h"
#include "plugy/points.h"
#include "plugy/stash.h"
#include "plugy/strings.h"
#include "plugy/ui.h"

#include <cstdio>

namespace plugy {
namespace {

using namespace ui;

constexpr uint32_t kGetCharStatsBin = 0x004833e0;   // (ecx class): its row of CharStats
// The game's four stat buttons (0x4a7fb0 draws them): 14 bytes each, x and y from the panel's corner, held, the stat.
constexpr uint32_t kStatButtons = 0x00724a48, kStatButtonSize = 0x0e;
constexpr uint32_t kBaseAt[4] = {0x30, 0x32, 0x31, 0x33};   // CharStatsBIN's own strength, energy, dexterity, vitality

// The client's thread's alone.
uint32_t g_stat_picture = 0, g_skill_picture = 0;
bool g_stat_tried = false, g_skill_tried = false;
int g_stat_down = -1;        // which of the four is held
bool g_page_down = false, g_skill_down = false;
int g_skill_sure = 0;        // frames left in which a second click takes the points back

struct StatButton {
    Rect r;
    uint32_t stat = 0;
    bool spare = false;   // points over the class's own
};
StatButton stat_button(Cpu &c, int i)
{
    const uint32_t e = kStatButtons + kStatButtonSize * (uint32_t)i;
    StatButton b;
    uint16_t stat = 0;
    c.read(e + 0x0c, &stat, 2);
    b.stat = stat & 3;
    // As the game draws its button: 32 by 32, its bottom line at y.
    b.r = {c.read_u32(e) + c.read_u32(kWindowStartX) + 8, c.read_u32(e + 4) + c.read_u32(kNegWindowStartY) + c.read_u32(kResolutionY) - 0x1e0 + 1,
           32, 32};
    const uint32_t ch = rt::guest_call(c, kGetClientPlayer, {});
    const uint32_t bin = ch ? fast_call(c, kGetCharStatsBin, c.read_u32(ch + kUnitClass), 0, {}) : 0;
    b.spare = bin && (int32_t)std_call(c, kGetPlayerBaseStat, {ch, b.stat, 0}) > (int32_t)rd8(c, bin + kBaseAt[b.stat]);
    return b;
}
// Interface_Stats.cpp's next page button.
Rect page_button(Cpu &c) { return {rx(c, big(c) ? 0x43 : 0x8a), ry(c, big(c) ? 0x40 : 0x70), 32, 32}; }
// Interface_Skills.cpp's button.
Rect skill_button(Cpu &c) { return {rx(c, 0x243), ry(c, 0x1b1), 32, 32}; }

// printDisabledStatsBtn and printStatsPageBtns, at the end of the character's page's drawing.
uint32_t stats_draw_native(Cpu &c)
{
    Saved keep(c);
    if (pages_shown()) {   // one of PlugY's pages is the character's page now
        if (pages_on())
            pages_draw(c);
        else
            pages_go(0);
        return 0;
    }
    if (stat_points_on() && key_held(c, kVkAlt)) {
        if (!g_stat_tried) {
            g_stat_tried = true;
            g_stat_picture = load_picture(c, "UnassignStatsBtns");
        }
        for (int i = 0; i < 4; i++) {
            const StatButton b = stat_button(c, i);
            draw(c, g_stat_picture, !b.spare ? 2 : g_stat_down == i ? 1 : 0, b.r);
            if (mouse_on(c, b.r)) {
                char text[100];
                std::snprintf(text, sizeof text, kStr[STR_STATS_UNASSIGN_WITH_LIMIT], kShiftPoints);   // PlugY's own format: one %d
                popup(c, text, b.r);
            }
        }
    }
    if (pages_on()) {
        const Rect r = page_button(c);
        draw(c, rt::guest_call(c, kLoadBuySelBtn, {}), 14 + (g_page_down ? 1 : 0), r);
        if (mouse_on(c, r))
            popup(c, kStr[STR_NEXT_PAGE], r);
    }
    return 0;
}

// statsPageMouseDown, and pushDown's part: 0, the click was one of PlugY's (the game then does nothing with it).
uint32_t stats_down_native(Cpu &c)
{
    const uint32_t msg = c.read_u32(c.reg(d2rt::R_ESP) + 0x18);
    Saved keep(c);
    if (msg) {
        if (pages_down(c, msg))
            return 0;
        const Click at = click_of(c, msg);
        if (pages_on() && on(page_button(c), at.x, at.y)) {
            g_page_down = true;
            take_click(c, msg, true);
            return 0;
        }
        if (stat_points_on() && key_held(c, kVkAlt))
            for (int i = 0; i < 4; i++) {
                const StatButton b = stat_button(c, i);
                if (!on(b.r, at.x, at.y))
                    continue;
                if (b.spare)
                    g_stat_down = i;
                take_click(c, msg, b.spare);
                return 0;   // Alt held: the game's own button does not spend a point
            }
    }
    return rt::guest_call(c, kGetClientPlayer, {});
}

// statsPageMouseUp, and UnassignStats' part.
uint32_t stats_up_native(Cpu &c)
{
    const uint32_t msg = c.read_u32(c.reg(d2rt::R_EBP) + 8);
    Saved keep(c);
    const int was = g_stat_down;
    const bool page_was = g_page_down;
    g_stat_down = -1;
    g_page_down = false;
    if (msg) {
        if (pages_up(c, msg))
            return 0;
        const Click at = click_of(c, msg);
        if (pages_on() && on(page_button(c), at.x, at.y)) {
            if (page_was)
                pages_go(1);
            take_click(c, msg, false);
            return 0;
        }
        if (stat_points_on() && key_held(c, kVkAlt))
            for (int i = 0; i < 4; i++) {
                const StatButton b = stat_button(c, i);
                if (!on(b.r, at.x, at.y))
                    continue;
                if (was == i) {
                    static const uint32_t kOne[4] = {kUnassignStrPoint, kUnassignEnePoint, kUnassignDexPoint, kUnassignVitPoint};
                    stash_ask(kOne[b.stat] + (key_held(c, kVkShift) ? 4 : 0));
                }
                take_click(c, msg, false);
                return 0;
            }
    }
    return rt::guest_call(c, kGetClientPlayer, {});
}

// printSkillsPageBtns, at the end of the skills' page's drawing.
uint32_t skills_draw_native(Cpu &c)
{
    Saved keep(c);
    if (!skill_points_on())
        return 0;
    if (!g_skill_tried) {
        g_skill_tried = true;
        g_skill_picture = load_picture(c, "UnassignSkillsBtns");
    }
    if (g_skill_sure > 0)
        g_skill_sure--;
    const Rect r = skill_button(c);
    draw(c, g_skill_picture, g_skill_down ? 1 : 0, r);
    if (g_skill_sure > 0)
        popup(c, "Click again: every skill point back", r);
    else if (mouse_on(c, r))
        popup(c, kStr[STR_SKILLS_UNASSIGN], r);
    return 0;
}

// skillsPageMouseDown, in the place of the handler's mov [esi+0x18],0 (a click on no skill).
uint32_t skills_down_native(Cpu &c)
{
    const uint32_t msg = c.arg(0);
    Saved keep(c);
    if (!msg)
        return 0;
    if (skill_points_on() && mouse_on(c, skill_button(c))) {
        g_skill_down = true;
        take_click(c, msg, true);
    } else {
        c.write_u32(msg + kMsgManaged, 0);   // the game's own instruction
    }
    return 0;
}

// skillsPageMouseUp, then the game's call of 0x420290.
uint32_t skills_up_native(Cpu &c)
{
    const uint32_t msg = c.arg(0);
    Saved keep(c);
    if (skill_points_on() && g_skill_down && mouse_on(c, skill_button(c))) {
        if (g_skill_sure > 0) {
            stash_ask(kUnassignSkills);
            g_skill_sure = 0;
        } else {
            g_skill_sure = 75;   // three seconds of frames
        }
    }
    g_skill_down = false;
    return std_call(c, kFreeWinMessage, {msg});
}

}  // namespace

bool install_panel_ui(Cpu &c)
{
    const uint32_t stats_draw = rt::native_entry("PlugyStatsDraw", 0, stats_draw_native);
    const uint32_t stats_down = rt::native_entry("PlugyStatsDown", 0, stats_down_native);
    const uint32_t stats_up = rt::native_entry("PlugyStatsUp", 0, stats_up_native);
    const uint32_t skills_draw = rt::native_entry("PlugySkillsDraw", 0, skills_draw_native);
    const uint32_t skills_down = rt::native_entry("PlugySkillsDown", 1, skills_down_native);
    const uint32_t skills_up = rt::native_entry("PlugySkillsUp", 1, skills_up_native);
    return stats_draw && stats_down && stats_up && skills_draw && skills_down && skills_up &&
           game::apply_sites(c, "plugy_panel_ui",
                             {{"PlugyStatsDraw", stats_draw},
                              {"PlugyStatsDown", stats_down},
                              {"PlugyStatsUp", stats_up},
                              {"PlugySkillsDraw", skills_draw},
                              {"PlugySkillsDown", skills_down},
                              {"PlugySkillsUp", skills_up}});
}

}  // namespace plugy
