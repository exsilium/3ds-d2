// The table src/red/red_globals.h describes, made at the build from src/red/red_globals.txt
// (tools/redivivus/ctr-build.sh: the names looked up in the linked game, and the game linked
// again with what was found). A variable not in it cannot be read, which the port's readers
// take as "not in a game".
#include "red/red_globals.h"

// What d2_state.cpp's check of the game's version reads: four bytes of Game.exe's code at
// 0045B450, the operand of a mov, which in 1.14d is the address 007A5204. The game compiled
// from source is 1.14d's by construction; the check is given what it wants.
static const uint32_t layout_check = 0x007A5204;

namespace red {
// The installer writes its scratch address here. Fog passes StormRate's
// return value to the source setter, so its original destination is local.
static uint32_t stormSlot, stormRate;
const Global globals[] = {
    {0x006cb7dc, 4, 4, (uintptr_t)&stormSlot},
    {0x0077904c, 4, 4, (uintptr_t)&stormRate},
    {0x0045B450u, 4, 4, (uintptr_t)&layout_check},
#include "red_globals_table.inc"
    {0, 0, 0, 0}};
const size_t globals_count = sizeof globals / sizeof globals[0] - 1;
// The calls table lives in red_calls.cpp (task 20): this file's empty placeholder is gone, or
// the two definitions would not link — ctr-project.cmake compiles every src/red/*.cpp.
}   // namespace red
