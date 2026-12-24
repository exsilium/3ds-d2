// PlugY's new pages of the character's page (issue #175; NewInterfaces.cpp,
// NewInterface_StatsPageTwo.cpp, NewInterface_Runewords.cpp,
// NewInterface_CubeListing.cpp): the stats the game's page leaves out, the
// class's and the mercenaries' breakpoints, and the rune words, drawn over
// the character's page on PlugY's own ground (EmptyPage.dc6) with its
// three buttons under them: close, previous page, next page. PlugY's "next
// page" button on the game's page (panel_ui.h) and /page <n> open them.
// The rune words are on the same ground at both resolutions (PlugY shows
// them at 800x600 alone, on black). Its other page, a redrawn main page
// reached by /page alone, is not carried over. /listcube writes the cube's
// recipes to cube.txt in the save folder. Derived from PlugY v14.03
// (GPL-3.0).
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
// The page shown: 0, the game's own.
int pages_shown();
// From the character's page's natives (panel_ui.cpp): the page drawn over the game's at its drawing's end;
// a click of the left button down and up while a page is shown (true: the click was the page's).
void pages_draw(d2rt::Cpu &c);
bool pages_down(d2rt::Cpu &c, uint32_t msg);
bool pages_up(d2rt::Cpu &c, uint32_t msg);

}  // namespace plugy

#endif
