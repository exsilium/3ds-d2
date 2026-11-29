// PlugY's stat and skill points (issue #175; StatsPoints.cpp,
// SkillsPoints.cpp, StatPerLevelUp.cpp, SkillPerLevelUp.cpp): points put
// into strength, dexterity, vitality or energy taken back, one or
// kShiftPoints at a time, and all the skills' points taken back. Its
// buttons on the character's and the skills' pages are here the bottom
// screen's (second_screen.h's tool row); what they ask for is carried out
// by the server for the client's player, as PlugY's packets ask it.
// Derived from PlugY v14.03 (GPL-3.0).
#ifndef D2_PLUGY_POINTS_H
#define D2_PLUGY_POINTS_H

#include "runtime/cpu.h"

#include <cstdint>
#include <string>
#include <vector>

namespace plugy {

// The GAMEPLAY rows: stat points and skill points may be taken back.
void set_points(bool stats, bool skills);
bool stat_points_on();
bool skill_points_on();

// updatingConst.h's US_UNASSIGN_...: one point, kShiftPoints points, all skills.
enum : uint32_t {
    kUnassignStrPoint = 0x10, kUnassignEnePoint, kUnassignDexPoint, kUnassignVitPoint,
    kUnassignStrPoints, kUnassignEnePoints, kUnassignDexPoints, kUnassignVitPoints, kUnassignSkills,
};
constexpr int kShiftPoints = 5;   // PlugY's limitValueToShiftClick

// The bottom screen's row (second_screen.h's set_tool_row) for the panels open (ui: GameState::ui), and
// one of its buttons tapped (-1: none). The character's page: a point taken back from strength,
// dexterity, vitality or energy, and how many a tap takes (1 or kShiftPoints). The skills' page: all
// the skills' points taken back, on a second tap.
std::vector<std::string> points_row(bool in_game, uint64_t ui);
void points_button(int button);

// handleServerUpdate's part for the points: true if the command was one of them. ch: the server's player.
bool points_command(d2rt::Cpu &c, uint32_t ch, uint32_t command);

}  // namespace plugy

#endif
