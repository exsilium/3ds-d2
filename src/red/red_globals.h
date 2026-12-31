// The game's variables and functions that the port reaches by their address in Game.exe 1.14d,
// and where each is in the game compiled from Redivivus' source (issue #206; src/red/red_rt.cpp
// reads them; docs/red-accessors.md is the list they come from).
#pragma once
#include <cstddef>
#include <cstdint>

namespace d2rt { class Cpu; }
namespace red {
bool stash_call(d2rt::Cpu &, uint32_t, const uint32_t *, uint32_t &);

constexpr uint32_t kExeImageBegin = 0x00400000, kExeImageEnd = 0x008a0000;

struct Global {
    uint32_t exe;    // the variable's address in Game.exe
    uint32_t size;   // how much of it the port may read, in bytes
    uint32_t have;   // how much the source's own variable has: past it reads as zero
    uintptr_t at;    // the source's own variable, where the link put it (0: not in this build)
};
struct Call {
    uint32_t exe;                                              // the function's address in Game.exe
    // The source's own function, called with what the port gave Game.exe's: a fastcall's
    // first two arguments (ECX, EDX) and those it pushed.
    uint32_t (*call)(uint32_t ecx, uint32_t edx, const uint32_t *args, uint32_t nargs);
};

extern const Global globals[];
extern const size_t globals_count;
extern const Call calls[];
extern const size_t calls_count;

}   // namespace red
