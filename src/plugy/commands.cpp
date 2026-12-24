// See commands.h. Derived from PlugY v14.03 (GPL-3.0): each function names
// PlugY's it carries over.
#include "plugy/commands.h"

#include "game/native_sites.h"
#include "plugy/extras.h"
#include "plugy/guest.h"
#include "plugy/pages.h"
#include "plugy/stash.h"

#include <algorithm>
#include <atomic>
#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <cstring>

namespace plugy {
namespace {

constexpr uint32_t kSaveGameFn = 0x0052ca10;      // (ecx game): every player of it saved
constexpr uint32_t kFogGetSavePath = 0x00407050;  // (ecx buffer, edx size)
constexpr uint32_t kClientName = 0x0d;            // of a NetClient: 16 characters
constexpr size_t kMaxCommand = 200;

std::atomic<bool> g_on{false};

bool starts(const std::string &s, const char *with) { return s.compare(0, std::strlen(with), with) == 0; }

// The game's save folder with a name in it, as a host path.
bool save_path(Cpu &c, const std::string &name, std::string &host)
{
    Below mem(c, 512);
    wr8(c, mem.va, 0);
    fast_call(c, kFogGetSavePath, mem.va, 512 - 40, {});
    std::string guest;
    for (uint32_t i = 0; i < 512; i++) {
        const char ch8 = (char)rd8(c, mem.va + i);
        if (!ch8)
            break;
        guest += ch8;
    }
    return rt::host_path(guest + name, true, host);
}

// renameCharacter: the save's files moved to the new name, then the server told (and to save). PlugY's
// copy of the files to its backup folder first is not made.
uint32_t rename_character(Cpu &c, uint32_t ch, const std::string &name)
{
    if (name.size() < 2 || name.size() > 15)
        return 1;
    for (char k : name)
        if (!(std::isalpha((unsigned char)k) || k == '_'))
            return 1;
    const uint32_t data = c.read_u32(ch + kUnitData);
    char old[17] = {};
    c.read(data, old, 16);
    static const char *const kExt[] = {"d2s", "d2x", "key", "ma0", "ma1", "ma2", "ma3", "ma4", "map"};
    for (const char *ext : kExt) {
        std::string from, to;
        if (!save_path(c, std::string(old) + "." + ext, from) || !save_path(c, name + "." + ext, to))
            return 0;
        if (std::rename(from.c_str(), to.c_str()) != 0 && ext == kExt[0])
            return 0;   // the .d2s could not be moved: nothing is renamed
    }
    stash_ask(kRenameChar, 0, name);
    char now[16] = {};
    std::memcpy(now, name.c_str(), name.size());
    c.write(data, now, sizeof now);   // the client's own name
    stash_ask(kSaveGame);
    rt::logf("plugy: the character %s is now %s", old, name.c_str());
    return 0;
}

// commands: 0, the line was PlugY's (the game does nothing more with it).
uint32_t command(Cpu &c, const std::string &text)
{
    std::string low = text.substr(0, kMaxCommand - 1);
    for (char &k : low)
        k = (char)std::tolower((unsigned char)k);
    const uint32_t ch = c.read_u32(kClientPlayerVa);
    auto after = [&](const char *name) { return text.substr(std::strlen(name)); };
    auto number = [&](const char *name) { return std::atoi(low.c_str() + std::strlen(name)); };

    if (starts(low, "players set to"))   // the game's own answer to /players: PlugY keeps the number
        return 1;
    if (low == "/save") {
        stash_ask(kSaveGame);
        return 0;
    }
    if (starts(low, "/page")) {
        if (!pages_on())
            return 1;
        pages_go(number("/page") - 1);
        return 0;
    }
    if (starts(low, "/renamechar")) {
        const std::string name = after("/renamechar");
        if (name.empty() || name[0] != ' ' || !ch)
            return 1;
        if (rt::net_role()) {   // the save's files are renamed here while the host holds the character: not in a network game
            rt::logf("plugy: /renamechar is single player's: not in a network game");
            return 0;
        }
        return rename_character(c, ch, name.substr(1));
    }
    const StashView view = stash_view();
    for (const char *name : {"/renamepage", "/rp"})
        if (starts(low, name)) {
            if (!view.active)
                return 1;
            std::string page = after(name);   // renamePage: trimmed, 20 characters
            while (!page.empty() && page.front() == ' ')
                page.erase(page.begin());
            while (!page.empty() && page.back() == ' ')
                page.pop_back();
            stash_ask(kPageName, 0, page.substr(0, 20));
            return 0;
        }
    static const struct {
        const char *name;
        uint32_t command;
    } kPlain[] = {{"/setindex", kSetIndex},     {"/setmainindex", kSetMainIndex}, {"/resetindex", kResetIndex}, {"/insertpage", kInsertPage},
                  {"/ip", kInsertPage},         {"/deletepage", kDeletePage},     {"/dp", kDeletePage}};
    for (const auto &p : kPlain)
        if (low == p.name) {
            if (!view.active)
                return 1;
            stash_ask(p.command);
            return 0;
        }
    static const struct {
        const char *name;
        uint32_t command;
    } kPaged[] = {{"/swappage", kSwapPage}, {"/sp", kSwapPage}, {"/togglepage", kTogglePage}, {"/tp", kTogglePage}};
    for (const auto &p : kPaged)
        if (starts(low, p.name)) {
            if (!view.active || (p.command == kTogglePage && !view.has_shared))
                return 1;
            const int page = number(p.name) - 1;
            if (page < 0)
                return 1;
            stash_ask(p.command, (uint32_t)page);
            return 0;
        }
    if (low == "/dl" || low == "/dm" || low == "/dlm" || low == "/dml") {
        toggle_life_mana();
        return 0;
    }
    if (low == "/listcube") {
        pages_list_cube(c);
        return 0;
    }
    return 1;
}

// caller_Commands: a line typed that is not the game's own first command.
uint32_t command_native(Cpu &c)
{
    const uint32_t text_at = c.arg(0);
    Saved keep(c);
    if (!g_on.load(std::memory_order_relaxed) || !text_at)
        return 1;
    std::string text;
    for (uint32_t i = 0; i < kMaxCommand - 1; i++) {
        const char k = (char)rd8(c, text_at + i);
        if (!k)
            break;
        text += k;
    }
    return command(c, text);
}

}  // namespace

bool install_commands(Cpu &c)
{
    const uint32_t entry = rt::native_entry("PlugyCommand", 1, command_native);
    return entry && game::apply_sites(c, "plugy_commands", {{"PlugyCommand", entry}});
}

void set_commands(bool on) { g_on.store(on, std::memory_order_relaxed); }

bool commands_server(Cpu &c, uint32_t game, uint32_t ch, uint32_t command, const std::string &text)
{
    if ((command == kSaveGame || command == kRenameChar) && !g_on.load(std::memory_order_relaxed))
        return true;   // the host's commands are off: a console's packet for one does nothing
    if (command == kSaveGame) {   // savePlayers
        c.set_reg(d2rt::R_ECX, game);
        rt::guest_call(c, kSaveGameFn, {});
        return true;
    }
    if (command == kRenameChar) {   // US_RENAME: the server's name of the player and of its client
        char name[16] = {};
        std::memcpy(name, text.c_str(), std::min<size_t>(text.size(), 15));
        c.write(c.read_u32(ch + kUnitData), name, sizeof name);
        if (const uint32_t client = fast_call(c, kGetClient, ch, 0, {0}))
            c.write(client + kClientName, name, sizeof name);
        return true;
    }
    return false;
}

}  // namespace plugy
