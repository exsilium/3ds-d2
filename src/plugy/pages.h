// PlugY's new pages of the character's page (issue #175; NewInterfaces.cpp,
// NewInterface_StatsPageTwo.cpp, NewInterface_Runewords.cpp,
// NewInterface_CubeListing.cpp): the stats the game's page leaves out, the
// class's and the mercenaries' breakpoints, and the rune words. PlugY draws
// them over the game's page; here they are pages of text on the bottom
// screen, opened by a button of the character's page's row there and by
// /page <n>. /listcube writes the cube's recipes to cube.txt in the save
// folder. Derived from PlugY v14.03 (GPL-3.0).
#ifndef D2_PLUGY_PAGES_H
#define D2_PLUGY_PAGES_H

#include "runtime/cpu.h"

#include <cstdint>
#include <string>
#include <vector>

namespace plugy {

// The GAMEPLAY row.
void set_pages(bool on);
bool pages_on();
// /page <n>: 0 the game's own page (none of these shown), 1 and 2 the stats, 3 and 4 the breakpoints,
// from 5 the rune words.
void pages_go(int page);
// /listcube
void pages_list_cube(d2rt::Cpu &c);
// From the server frame's native: the page shown is read from the game again a few times a second.
void pages_frame(d2rt::Cpu &c);

// The page shown, for the bottom screen (second_screen.h's set_text_page): no lines, none.
struct PagesView {
    std::string title;
    std::vector<std::string> lines;
};
PagesView pages_view();
// The bottom screen's row while a page is shown (ui: GameState::ui; the pages go with the character's
// page): < and > round the pages, close. And one of its buttons tapped (-1: none). The pages are opened
// by PlugY's "next page" button on the character's page (panel_ui.h) and by /page.
std::vector<std::string> panel_row(bool in_game, uint64_t ui);
void panel_button(int button);

}  // namespace plugy

#endif
