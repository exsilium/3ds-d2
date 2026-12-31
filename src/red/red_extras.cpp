// PlugY's extras on the red build (issue #206, docs/red-parity.md row H3; docs/red-plugy.md's
// sites E1-E30): the adapters the hooks in tools/redivivus/patches/0008-plugy-extras.patch call,
// and the port's own flag bytes the AOT build keeps at 0x6cbfe0-0x6cbfe8 in Game.exe's .text
// slack. src/plugy/extras.cpp is compiled unchanged: its extras_frame writes the flags through
// the stand-in CPU, which the red_globals.txt row at 0x6cbfe0 lands in red_plugy_flags here, and
// the hooks read them back through RedPlugyFlag. The natives themselves are registered by
// plugy::install_extras and invoked by name through red::Frame, as red_stash.cpp does.
//
// The order the game loads in (D2Client's WINMAIN): the window, the string tables, every data
// table (InitTxtFiles), and only then the mode loop whose message pump is this port's first
// pump — where red_app.cpp's setup installs the natives. So the file and table hooks (E27, E17,
// E18, E22, and E19 if a map file came early) can run before the install: their adapters then
// do the game's own work (or nothing, where the hook only adds a call), and the tables they met
// are kept here and given to their natives at the install, which also writes the flag bytes at
// once (extras_frame with no game), so no hook reads them before they are set.
#include "red/red_shell.h"
#include "red/red_native.h"
#include "red_core.h"
#include "game/second_screen.h"
#include "plugy/extras.h"
#include "plugy/world_event.h"
#include "plugy/uber_quest.h"
#include "runtime/rt_host.h"

#include <cctype>
#include <cstdlib>
#include <cstring>

namespace {
using red::Frame;
using namespace d2rt;
uint32_t word(const void *p) { return uintptr_t(p); }
game::SecondScreen *screen;
bool g_ready;   // the natives are registered: the adapters may invoke them
void *g_runes_table, *g_experience_table, *g_inventory_table;   // met before the install

// The GAMEPLAY rows as they are now: the AOT build's app watches them every frame and tells
// PlugY when they change; here the server frame's turn (RedExtrasFrame) does the same, and the
// install does it once before the game starts (the tables are read as the game loads them).
void configure()
{
    if (!screen) return;
    const uint32_t play = screen->play_options();
    const auto numbers = screen->play_numbers();
    plugy::set_extras(plugy::extras_of(play, numbers.v));
    plugy::set_world_event((play & game::kPlayPlugyWorldEvent) != 0);
    plugy::set_uber_quest((play & game::kPlayPlugyUberQuest) != 0);
}

// Each hook's first run is its line in the log (the natives log their own doings; these say the
// hook itself ran, as red_events.cpp's do for the World Event and the Uber Quest).
void said_once(const char *what)
{
    static const char *said[16];
    static unsigned nsaid;
    for (unsigned i = 0; i < nsaid; i++)
        if (std::strcmp(said[i], what) == 0) return;
    if (nsaid < 16) said[nsaid++] = what;
    rt::logf("plugy extras: the %s hook ran", what);
}
}   // namespace

// The port's own flag bytes (red_globals.txt maps 0x6cbfe0 here; extras.cpp's kFlags and
// kFlagBigStash). A global variable keeps its plain name in the link (the red_key_entry
// pattern in red_calls.cpp), so the row's name is this definition's; an extern "C" without an
// initializer would only declare it. Volatile because the writes come through the stand-in
// CPU's memory, which the compiler does not see.
volatile uint8_t red_plugy_flags[9] = {};

int RedPlugyFlag(int which)
{
    if (which < 0 || which > 8) return 0;
    static bool said[9];
    if (!said[which]) {   // each hook's first read is its line in the log
        said[which] = true;
        static const char *const kNames[9] = {"regen map", "cow portal", "Nihlathak's portal", "life and mana",
                                              "Battle.net off", "shift limit", "skill button", "", "big stash panel"};
        rt::logf("plugy extras: the %s hook read its flag: %s", kNames[which], red_plugy_flags[which] ? "on" : "off");
    }
    return red_plugy_flags[which];
}

void RedExtrasFrame(void *game)
{
    said_once("server frame");
    configure();
    Frame f;
    plugy::extras_frame(f.cpu, word(game));
}

void RedItemLevel(void *popup, void *item)
{
    said_once("item level (E11/E13)");
    if (!g_ready) return;   // no item popup exists before the first pump
    Frame().invoke("PlugyItemLevel", {word(popup), word(item)});
}

void RedLevelStats(void *unit, uint32_t stat, uint32_t amount, uint32_t index, uint32_t levels)
{
    said_once("stat points a level (E15)");
    if (!g_ready) {   // a level-up cannot come before the first pump; the game's own call if it did
        d2rt::Cpu cpu;
        rt::guest_call(cpu, 0x6272b0, {word(unit), stat, amount, index});
        return;
    }
    Frame f;
    f.cpu.set_reg(R_EDI, levels);
    f.invoke("PlugyLevelStats", {word(unit), stat, amount, index});
}

void RedLevelSkills(void *unit, uint32_t stat, uint32_t amount, uint32_t index, uint32_t levels)
{
    said_once("skill points a level (E16)");
    if (!g_ready) {
        d2rt::Cpu cpu;
        rt::guest_call(cpu, 0x6272b0, {word(unit), stat, amount, index});
        return;
    }
    Frame f;
    f.cpu.set_reg(R_EDI, levels);
    f.invoke("PlugyLevelSkills", {word(unit), stat, amount, index});
}

void RedRunesTxt(void *table)
{
    said_once("rune words table (E17)");
    if (!g_ready) { g_runes_table = table; return; }   // the tables load before the first pump
    Frame f;
    f.cpu.set_reg(R_EAX, word(table));
    f.invoke("PlugyRunesTxt");
}

void RedExperienceTxt(void *table)
{
    said_once("experience table (E18)");
    if (!g_ready) { g_experience_table = table; return; }
    Frame f;
    f.cpu.set_reg(R_EAX, word(table));
    f.invoke("PlugyExperienceTxt");
}

void RedInventoryTxt(void *table)
{
    said_once("inventory table (E22)");
    if (!g_ready) { g_inventory_table = table; return; }
    Frame f;
    f.cpu.set_reg(R_EAX, word(table));
    f.invoke("PlugyInventoryTxt");
}

void *RedTownFile(void *pool, const char *name, void *size_at, const char *file, uint32_t line)
{
    said_once("town file (E19)");
    if (!g_ready) {   // the game's own read, as the hook's #else has it
        d2rt::Cpu cpu;
        cpu.set_reg(R_ECX, word(pool));
        cpu.set_reg(R_EDX, word(name));
        return (void *)(uintptr_t)rt::guest_call(cpu, 0x517079, {word(size_at), word(file), line});
    }
    Frame f;
    f.cpu.set_reg(R_ECX, word(pool));
    f.cpu.set_reg(R_EDX, word(name));
    return (void *)(uintptr_t)f.invoke("PlugyTownFile", {word(size_at), word(file), line});
}

int RedModFile(const char *name)
{
    said_once("mod file (E27)");
    if (!g_ready) return 0;   // every file the game opens at its start comes through here first
    return (int)Frame().invoke("PlugyModFile", {word(name)});
}

int RedModFilePath(const char *name, char *out, uint32_t size)
{
    if (!name || !out || !size) return 0;
    // The native checks the name lowercased and at most 63 bytes; the same name here.
    char lower[64] = {};
    uint32_t n = 0;
    while (name[n] && n < sizeof lower - 1) { lower[n] = (char)tolower((unsigned char)name[n]); n++; }
    std::string host;
    if (!rt::host_path(lower, false, host)) return 0;
    if (host.size() + 1 > size) return 0;
    std::memcpy(out, host.c_str(), host.size() + 1);
    return 1;
}

void red::install_extras(game::SecondScreen &ss)
{
    screen = &ss;
    d2rt::Cpu cpu;
    if (!plugy::install_extras(cpu)) std::abort();
    configure();
    plugy::extras_frame(cpu, 0);   // the flag bytes now, before any hook reads them (no game: no /players)
    g_ready = true;
    // The tables the hooks met before the install, given to their natives as the hooks would have.
    if (g_runes_table) {
        Frame f;
        f.cpu.set_reg(R_EAX, word(g_runes_table));
        f.invoke("PlugyRunesTxt");
    }
    if (g_experience_table) {
        Frame f;
        f.cpu.set_reg(R_EAX, word(g_experience_table));
        f.invoke("PlugyExperienceTxt");
    }
    if (g_inventory_table) {
        Frame f;
        f.cpu.set_reg(R_EAX, word(g_inventory_table));
        f.invoke("PlugyInventoryTxt");
    }
}
