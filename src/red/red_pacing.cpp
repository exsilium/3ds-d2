// Monster and player mode pacing in the red build (issue #153, docs/red-parity.md row D6).
// The shared files (src/game/monster_pace.cpp, player_modes.cpp) are compiled into the red
// build unchanged; their natives are served through the seam (src/red/red_native.cpp): a hook
// in the Redivivus source (patch 0017-pacing.patch, in D2Client/Engine/Gfx.cpp) calls the
// extern "C" entries below, which set up a Frame with what the x86 site's registers held and
// invoke the native by name.
//
// MonsterMode: the AOT site at 0x46ff31 (in sPrecacheMonsterModeSprites, 0x46feb0) replaces the
// call of sAsyncLoadMonsterSprites (0x46fda0) with a stub that asks the native first. The
// native reads EAX the mode, ESI the unit, [EBP+8] the async-block id (non-zero: a load in the
// background, which is paced; zero: the loading screen's, let through). It returns the mode to
// go on with, or -1 to leave the mode to a later walk. The hook passes nModeId, pUnit and
// nAsyncBlockId from the source's own loop.
//
// PlayerModes: the AOT site at 0x470377 (in ProcessGameGfxLists, 0x470350) replaces the call of
// sUpdateNearbyUnitGfx (0x470070) with the native, which makes the call itself (through
// rt::guest_call, answered in red_calls.cpp's stash_call by the patch's RedUpdateNearbyUnitGfx
// wrapper) and then asks for one of the player's modes every 300 ms (through AsyncLoadUnitSprites,
// 0x46fb60, by the patch's RedAsyncLoadUnitSprites wrapper; EAX the unit, EBX the mode, one stack
// argument set for a load in the background). The hook passes bShowLoadingUi, which the x86 site
// had in EAX.
//
// The walk's interval (0x47036b: 600 ms, the AOT build's monster_pace site makes it 100) is the
// patch's RedMonsterPaceInterval, set here from the knob at install.
#include "red/red_pacing.h"
#include "red/red_native.h"
#include "game/monster_pace.h"
#include "game/player_modes.h"
#include "runtime/cpu.h"
#include "runtime/rt_host.h"

#include <cstdio>

// Set by install_pacing from the monsterpace= knob; read by the patch's hook in
// ProcessGameGfxLists in place of the game's 600 ms. Defined in the patch (Gfx.cpp).
extern "C" unsigned RedMonsterPaceInterval;

extern "C" int RedMonsterMode(unsigned mode, void *unit, int async_id)
{
    red::Frame frame;
    frame.cpu.set_reg(d2rt::R_EAX, mode);
    frame.cpu.set_reg(d2rt::R_ESI, uintptr_t(unit));
    // [EBP+8] the async-block id: with EBP at stack, that is stack[2].
    frame.cpu.set_reg(d2rt::R_EBP, uintptr_t(frame.stack));
    frame.stack[2] = (uint32_t)async_id;
    return (int)frame.invoke("MonsterMode");
}

extern "C" void RedPlayerModes(int show_loading_ui)
{
    red::Frame frame;
    // The x86 site had bShowLoadingUi in EAX (sUpdateNearbyUnitGfx's argument place).
    frame.cpu.set_reg(d2rt::R_EAX, (uint32_t)show_loading_ui);
    frame.invoke("PlayerModes");
}

namespace red {

void install_pacing(d2rt::Cpu &cpu, bool monster_on, int player_level)
{
    RedMonsterPaceInterval = monster_on ? 100 : 600;
    game::install_monster_pace(cpu, monster_on);
    game::install_player_modes(cpu, player_level);
}

void pacing_lines()
{
    for (const auto &line : game::monster_pace_lines()) std::puts(line.c_str());
    for (const auto &line : game::player_modes_lines()) std::puts(line.c_str());
}

}   // namespace red
