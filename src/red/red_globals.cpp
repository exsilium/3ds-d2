// The table src/red/red_globals.h describes. None yet: the list is being made
// (docs/red-accessors.md), and until a variable is here the port's readers are told it cannot
// be read, which they take as "not in a game".
#include "red/red_globals.h"

namespace red {
const Global globals[] = {{0, 0, nullptr}};
const size_t globals_count = 0;
const Call calls[] = {{0, nullptr}};
const size_t calls_count = 0;
}   // namespace red
