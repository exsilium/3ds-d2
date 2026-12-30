#include "red/red_shell.h"
#include "red/red_native.h"
#include "red_core.h"
#include "game/second_screen.h"
#include "game/gold_pickup.h"
#include "plugy/stash.h"
#include "plugy/stash_ui.h"
#include "plugy/commands.h"
#include "plugy/points.h"
#include "runtime/rt_host.h"

namespace {
using red::Frame;
using namespace d2rt;
uint32_t word(const void *p) { return uintptr_t(p); }
game::SecondScreen *screen;
void configure()
{
    const auto play = screen->play_options();
    const auto numbers = screen->play_numbers();
    plugy::set_stash(play & game::kPlayPlugyStash, play & game::kPlayPlugyShared);
    plugy::set_stash_limits(numbers.v[game::kPlayOwnPages], numbers.v[game::kPlaySharedPages],
                            play & game::kPlayPlugyOpenShared, play & game::kPlayPlugyAutoNames);
}
}

void red::install_stash(game::SecondScreen &ss)
{
    screen = &ss;
    d2rt::Cpu cpu;
    if (!plugy::install_stash_ui(cpu) || !plugy::install_stash(cpu)) std::abort();
    configure();
}

// Network play and the other button handlers are not installed yet.
void game::set_gold_panel(uint32_t, bool) {}
int rt::net_role() { return 0; }
void rt::host_path_changed(const std::string &) {}
bool plugy::points_command(d2rt::Cpu &, uint32_t, uint32_t) { return false; }
bool plugy::commands_server(d2rt::Cpu &, uint32_t, uint32_t, uint32_t, const std::string &) { return false; }

int RedLoad(void *ch)
{
    configure();
    return Frame().invoke("PlugyLoadSP", {word(ch)});
}
void RedSave(void *game, void *ch, int trade, int check)
{
    Frame f;
    f.cpu.set_reg(R_ECX, word(game));
    f.cpu.set_reg(R_EDX, word(ch));
    f.invoke("PlugySaveSP", {unsigned(trade), unsigned(check)});
}
void RedUnplaced(void *game, void *item)
{
    Frame f;
    f.cpu.set_reg(R_ECX, word(game));
    f.cpu.set_reg(R_EDX, word(item));
    f.invoke("PlugyItemUnplaced");
}
void RedFreeData(void *pool, void *data)
{
    Frame f;
    f.cpu.set_reg(R_ECX, word(pool));
    f.cpu.set_reg(R_EDX, word(data));
    f.invoke("PlugyFreePlayerData", {0, 0xf76, 0});
}
void *RedNext(void *ch, void *item, int server)
{
    Frame f;
    f.locals[server ? 0 : 1] = word(ch);
    return (void*)f.invoke(server ? "PlugyNextItemServer" : "PlugyNextItemClient", {word(item)});
}
void *RedUpdateItem(void *game, void *ch, uint32_t type, uint32_t id)
{
    Frame f;
    f.cpu.set_reg(R_ECX, word(game));
    f.cpu.set_reg(R_EDX, type);
    f.cpu.set_reg(R_EDI, word(ch));
    return (void*)f.invoke("PlugyUpdateItem", {id});
}
void RedOnLoading(void *ch) { Frame().invoke("PlugyOnLoading", {word(ch)}); }
int RedClientUpdate(void *packet) { return Frame().invoke("PlugyClientUpdate", {word(packet)}); }
int RedServerUpdate(void *ch, uint32_t command)
{
    Frame f;
    f.cpu.set_reg(R_EBX, word(ch));
    f.cpu.set_reg(R_ESI, command);
    return f.invoke("PlugyServerUpdate");
}
int RedCarry(void *ch, void *item, uint32_t id, uint32_t page)
{
    return Frame().invoke("PlugyCarry1", {word(ch), word(item), id, page});
}
int RedInStash(void *item) { return Frame().invoke("PlugyInStash", {word(item)}); }
void *RedSetItem(void *p, int first)
{
    return (void*)Frame().invoke(first ? "PlugySetFirstItem" : "PlugySetNextItem", {word(p)});
}
void *RedStashButtons(void) { return (void*)Frame().invoke("PlugyStashButtons"); }
void RedPageName(void *text, uint32_t x, uint32_t y, uint32_t colour, uint32_t flag)
{
    Frame f;
    f.cpu.set_reg(R_ECX, word(text));
    f.cpu.set_reg(R_EDX, x);
    f.invoke("PlugyStashPageName", {y, colour, flag});
}
int RedStashClick(void *msg, int down)
{
    return Frame().invoke(down ? "PlugyStashDown" : "PlugyStashUp", {word(msg)});
}
void RedStashFrame(void *game)
{
    Frame f;
    plugy::stash_frame(f.cpu, word(game));
}
