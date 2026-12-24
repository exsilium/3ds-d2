// PlugY's stat and skill points (issue #175; StatsPoints.cpp,
// SkillsPoints.cpp, StatPerLevelUp.cpp, SkillPerLevelUp.cpp): points put
// into strength, dexterity, vitality or energy taken back, one or
// kShiftPoints at a time, and all the skills' points taken back. Its
// buttons on the character's and the skills' pages are panel_ui.h's; what
// they ask for is carried out by the server for the client's player, as
// PlugY's packets ask it.
// Derived from PlugY v14.03 (GPL-3.0).
#ifndef D2_PLUGY_POINTS_H
#define D2_PLUGY_POINTS_H

#include "runtime/cpu.h"

#include <cstdint>
#include <string>
#include <vector>

namespace plugy {

// The GAMEPLAY rows: stat points and skill points may be taken back.
// one_for_one: a skill point back for each level of a skill, whatever a level cost (PlugY.ini's
// ActiveSkillsUnassignmentOneForOne).
void set_points(bool stats, bool skills, bool one_for_one = false);
bool stat_points_on();
bool skill_points_on();

// updatingConst.h's US_UNASSIGN_...: one point, kShiftPoints points, all skills.
enum : uint32_t {
    kUnassignStrPoint = 0x10, kUnassignEnePoint, kUnassignDexPoint, kUnassignVitPoint,
    kUnassignStrPoints, kUnassignEnePoints, kUnassignDexPoints, kUnassignVitPoints, kUnassignSkills,
};
constexpr int kShiftPoints = 5;   // PlugY's limitValueToShiftClick

// handleServerUpdate's part for the points: true if the command was one of them. ch: the server's player.
bool points_command(d2rt::Cpu &c, uint32_t ch, uint32_t command);

}  // namespace plugy

#endif
