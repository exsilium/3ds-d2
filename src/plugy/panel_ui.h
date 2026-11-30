// PlugY's buttons on the character's and the skills' pages (issue #175;
// StatsPoints.cpp, Interface_Stats.cpp, Interface_Skills.cpp), drawn in the
// game's panels with its own pictures.
//
// The character's page: with Alt held (Y) the four stat buttons are
// PlugY's "take back" buttons, there whether or not points are left to
// spend; a click takes a point back from the stat, five with Shift (L)
// too. A stat at the class's own shows the button greyed. And PlugY's
// "next page" button opens its pages (pages.h), which here are text on
// the bottom screen.
//
// The skills' page: PlugY's button where the game writes "Skill Choices
// Remaining" takes every skill point back; here it wants a second click
// (the first's popup says so), as a touch is easier made by mistake than
// a click.
//
// Derived from PlugY v14.03 (GPL-3.0).
#ifndef D2_PLUGY_PANEL_UI_H
#define D2_PLUGY_PANEL_UI_H

#include "runtime/cpu.h"

namespace plugy {

// The sites; false if the game's bytes are not the expected.
bool install_panel_ui(d2rt::Cpu &c);

}  // namespace plugy

#endif
