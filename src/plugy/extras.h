// PlugY's extra options and its points a level (issue #175;
// ExtraOptions.cpp, StatPerLevelUp.cpp, SkillPerLevelUp.cpp). An option
// PlugY turns on by writing other bytes over the game's is here a stub
// that reads a byte of its own (the site is compiled either way), so a
// GAMEPLAY row changes it while the game runs. Derived from PlugY v14.03
// (GPL-3.0).
#ifndef D2_PLUGY_EXTRAS_H
#define D2_PLUGY_EXTRAS_H

#include "runtime/cpu.h"

#include <cstdint>

namespace plugy {

// The sites; false if the game's bytes are not the expected.
bool install_extras(d2rt::Cpu &c);

struct Extras {
    bool item_level = false;        // an item's level in its popup (DisplayItemLevel)
    bool regen_map = false;         // a new map at each single-player game (AlwaysRegenMapInSP)
    bool life_mana = false;         // life and mana written over their globes always (AlwaysDisplayLifeMana)
    bool cow_portal = false;        // the cow level's portal though the Cow King was killed
    bool nihlathak_portal = false;  // Nihlathak's portal stays open
    bool skill_button = false;      // the skills' page's "remaining" label gives its place to PlugY's button (panel_ui.h)
    bool shift_limit = false;       // Shift on a stat's button gives five points, not all (ActiveShiftClickLimit)
    bool no_battle_net = false;     // the main menu's Battle.net button does nothing (ActiveDisableBattleNet)
    // Read as the game reads its tables and its maps' files: a change is the next start's.
    bool ladder_runewords = false;  // the ladder's rune words made anywhere (LadderRunewords)
    bool full_experience = false;   // no less experience from level 70 on (RemoveExperienceDiminushingReturn)
    bool big_stash = false;         // the stash ten squares by ten, with PlugY's panel (BigStash.cpp)
    bool cain_at_waypoint = false;  // Deckard Cain beside Harrogath's waypoint (MoveCainNearHarrogathWaypoint)
    uint32_t stats_per_level = 5;   // 5: the game's own (the class's row of CharStats)
    uint32_t skills_per_level = 1;  // 1: the game's own
    uint32_t players = 1;           // /players at a game's start; 1: the game's own
};
// Any thread; the bytes are written by the server's next frame.
void set_extras(const Extras &e);
// The GAMEPLAY page's ticks and numbers (src/game/play_options.h) as an Extras.
Extras extras_of(uint32_t play_bits, const uint8_t *numbers);
// One of PlugY's pictures of its buttons ("StashBtns", "SharedGoldBtns", "UnassignStatsBtns", "UnassignSkillsBtns") written beside the saves
// as PlugY\<name>.dc6, if it is not there: carried in the program, as the stash panel is.
bool plugy_picture(const char *name);
// /dl, /dm, /dlm, /dml: life and mana over the globes switched, until the GAMEPLAY page's next change.
void toggle_life_mana();
// From the server frame's native, with its game.
void extras_frame(d2rt::Cpu &c, uint32_t game);

}  // namespace plugy

#endif
