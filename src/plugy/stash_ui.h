// PlugY's stash interface (issue #175; Interface_Stash.cpp): its buttons
// drawn in the stash panel with its own pictures (previous and next page,
// previous and next index, own or shared stash, the shared gold put in and
// taken out), the page's name where the game writes the stash's gold
// limit, and the clicks on them. As in PlugY they are part of the game's
// panel: clicked with the cursor, or touched on the bottom screen's 1:1
// view of the panel. L held (Shift) with a click: the first or last page,
// the main indexes. A click on the page's name steps its index mark; with
// L it opens the chat with /rp and the name. Derived from PlugY v14.03
// (GPL-3.0).
#ifndef D2_PLUGY_STASH_UI_H
#define D2_PLUGY_STASH_UI_H

#include "runtime/cpu.h"

namespace plugy {

// The sites; false if the game's bytes are not the expected.
bool install_stash_ui(d2rt::Cpu &c);

}  // namespace plugy

#endif
