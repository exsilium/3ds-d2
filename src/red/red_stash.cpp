#include "red/red_shell.h"
#include "red/red_native.h"
#include "red_core.h"
#include "game/second_screen.h"
#include "game/gold_pickup.h"
#include "plugy/stash.h"
#include "plugy/stash_ui.h"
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

// Network play and gold pickup are not installed yet.
void game::set_gold_panel(uint32_t, bool) {}
// (rt::net_role is the sockets' own answer now: src/red/red_net.cpp.)
void rt::host_path_changed(const std::string &) {}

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

// Network game: the character's .d2x between a console and its host (patches/0012, S26-S40).
// The natives are src/plugy/stash.cpp's own, registered by its install_stash; these wrappers
// set the registers the native reads and call it. Where a native reads a guest-stack slot the
// red build does not have (save_mp_native's [ebp-0x2008]), the wrapper answers the value the
// source hook needs itself; the native's side effect is what the hook is for.
void RedSendFiles(void *buf, uint32_t size)
{
    Frame f;
    f.cpu.set_reg(R_ECX, word(buf));
    f.cpu.set_reg(R_EDX, size);
    f.invoke("PlugySendFiles");
}
uint32_t RedReceiveFiles(void *esi)
{
    Frame f;
    f.cpu.set_reg(R_ESI, word(esi));
    return f.invoke("PlugyReceiveFiles");
}
uint32_t RedLoadMP(void *ch)
{
    return Frame().invoke("PlugyLoadMP", {word(ch)});
}
void RedSaveMP(void *ch, void *client)
{
    Frame f;
    f.cpu.set_reg(R_EBX, word(ch));
    f.cpu.set_reg(R_ESI, word(client));
    f.invoke("PlugySaveMP");   // the return reads [ebp-0x2008], a guest slot the red build lacks; ignored
}
uint32_t RedSendNext(void *client)
{
    Frame f;
    f.cpu.set_reg(R_ESI, word(client));
    return f.invoke("PlugySendNext");
}
uint32_t RedReceive(void *msg, uint32_t size)
{
    Frame f;
    f.cpu.set_reg(R_ECX, word(msg));
    f.cpu.set_reg(R_EDX, size);
    return f.invoke("PlugyReceive");
}
uint32_t RedSaveClient(uint32_t eax)
{
    Frame f;
    f.cpu.set_reg(R_EAX, eax);
    return f.invoke("PlugySaveClient");
}
