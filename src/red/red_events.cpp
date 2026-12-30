// PlugY's World Event and Uber Quest on the red build (issue #206, docs/red-parity.md row H4;
// docs/red-plugy.md's sites W1-W4 and U1-U6): the adapters the hooks in
// tools/redivivus/patches/0008-plugy-extras.patch call. src/plugy/world_event.cpp and
// src/plugy/uber_quest.cpp are compiled unchanged; their natives are registered by
// plugy::install_world_event and plugy::install_uber_quest and invoked by name through
// red::Frame, as red_stash.cpp does for the stash. The GAMEPLAY rows are re-read by
// red_extras.cpp's server-frame turn (RedExtrasFrame), which sets these too; the install sets
// them once before the game starts, so a client's join (W4) already sees them.
#include "red/red_shell.h"
#include "red/red_native.h"
#include "red_core.h"
#include "game/second_screen.h"
#include "plugy/world_event.h"
#include "plugy/uber_quest.h"
#include "runtime/rt_host.h"

#include <cstdlib>
#include <cstring>

namespace {
using red::Frame;
using namespace d2rt;
uint32_t word(const void *p) { return uintptr_t(p); }
game::SecondScreen *screen;

void configure()
{
    if (!screen) return;
    const uint32_t play = screen->play_options();
    plugy::set_world_event((play & game::kPlayPlugyWorldEvent) != 0);
    plugy::set_uber_quest((play & game::kPlayPlugyUberQuest) != 0);
}

// Each hook's first run is its line in the log (the natives log their own doings; these say the
// hook itself ran, which for the World Event and the Uber Quest is what a scripted run can show).
void said_once(const char *what)
{
    static const char *said[16];
    static unsigned nsaid;
    for (unsigned i = 0; i < nsaid; i++)
        if (std::strcmp(said[i], what) == 0) return;
    if (nsaid < 16) said[nsaid++] = what;
    rt::logf("plugy events: the %s hook ran", what);
}
}   // namespace

void *RedSpawnClone(void *game, void *room, uint32_t x, uint32_t y, uint32_t which)
{
    said_once("super-unique spawn (W1)");
    Frame f;
    f.cpu.set_reg(R_EDI, word(game));
    f.cpu.set_reg(R_EBX, which);
    return (void *)(uintptr_t)f.invoke("PlugySpawnClone", {word(room), 0, x, y, 0xffffffffu, 0});
}

int RedItemSold(void *item, uint32_t flags, uint32_t line, const char *file)
{
    said_once("item sold (W2)");
    return (int)Frame().invoke("PlugyItemSold", {word(item), flags, line, word(file)});
}

void *RedWorldEventManage(uint32_t token)
{
    said_once("game look-up (W3)");
    Frame f;
    f.cpu.set_reg(R_ECX, token);
    return (void *)(uintptr_t)f.invoke("PlugyWorldEvent");
}

uint32_t RedAddClientForWE(uint32_t client_id)
{
    said_once("client join (W4)");
    Frame f;
    f.cpu.set_reg(R_ECX, client_id);
    return f.invoke("PlugyAddClient");
}

int RedPandPortal(void *game, void *ch)
{
    said_once("Pandemonium portal (U1)");
    Frame f;
    f.cpu.set_reg(R_ECX, word(game));
    f.cpu.set_reg(R_EDX, word(ch));
    return (int)f.invoke("PlugyPandPortal");
}

int RedPandFinalPortal(void *game, void *ch)
{
    said_once("final Pandemonium portal (U2)");
    Frame f;
    f.cpu.set_reg(R_ECX, word(game));
    f.cpu.set_reg(R_EDX, word(ch));
    return (int)f.invoke("PlugyPandFinalPortal");
}

void RedSpawnUber(void *game, void *room)
{
    said_once("room init (U6)");
    Frame f;
    f.cpu.set_reg(R_ECX, word(game));
    f.cpu.set_reg(R_EDX, word(room));
    f.invoke("PlugySpawnUber");
}

void RedUberBaal(void *game, void *monster, void *args)
{
    said_once("uber Baal AI (U3)");
    Frame f;
    f.cpu.set_reg(R_ECX, word(game));
    f.cpu.set_reg(R_EDX, word(monster));
    f.invoke("PlugyUberBaal", {word(args)});
}

void RedUberMeph(void *game, void *monster, void *args)
{
    said_once("uber Mephisto AI (U4)");
    Frame f;
    f.cpu.set_reg(R_ECX, word(game));
    f.cpu.set_reg(R_EDX, word(monster));
    f.invoke("PlugyUberMeph", {word(args)});
}

void RedUberDiablo(void *game, void *monster, void *args)
{
    said_once("uber Diablo AI (U5)");
    Frame f;
    f.cpu.set_reg(R_ECX, word(game));
    f.cpu.set_reg(R_EDX, word(monster));
    f.invoke("PlugyUberDiablo", {word(args)});
}

void red::install_events(game::SecondScreen &ss)
{
    screen = &ss;
    d2rt::Cpu cpu;
    if (!plugy::install_world_event(cpu) || !plugy::install_uber_quest(cpu)) std::abort();
    configure();
}
