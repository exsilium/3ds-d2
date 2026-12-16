// Gameplay options (issue #173): changes to how the game plays, for those
// who want more than the vanilla game. Apart from the port's options
// (port_options.h: how the engine runs): every one is off unless asked for,
// a session's log says which were on, and a save made with them loads in
// the vanilla game. They live on the GAMEPLAY page, reached from the INFO
// tab's OPTIONS page (second_screen.h), and are saved in settings.txt as
// "play=" (play_names).
#ifndef D2_GAME_PLAY_OPTIONS_H
#define D2_GAME_PLAY_OPTIONS_H

#include "game/port_options.h"   // port_text_fits

#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <string>

namespace game {

enum PlayOption : uint32_t {
    // Gold on the ground near the player is picked up without walking onto
    // it (gold_pickup.h).
    kPlayGoldPickup = 1u << 0,
    // The item pickup helper (item_pick.h, issue #174). Its buttons: with Y
    // (show items) held, D-pad left and right choose an item on the ground
    // and B picks it up.
    kPlayItemButtons = 1u << 1,
    // Its list: the nearest items as rows on the bottom screen's MAP tab,
    // a tap picks one up, and a "pick nearest" button. A row of its own:
    // the list covers part of the map.
    kPlayItemList = 1u << 2,
    // PlugY's stash (src/plugy/stash.h, issue #175): more pages of a
    // character's own, kept in <name>.d2x beside its save. Read when a
    // character enters a game.
    kPlayPlugyStash = 1u << 3,
    // And a stash the characters share (_LOD_SharedStashSave.sss); with
    // the pages on.
    kPlayPlugyShared = 1u << 4,
    // PlugY's points (src/plugy/points.h): stat points taken back on the
    // character's page, all skill points on the skills' page, by buttons
    // on the bottom screen.
    kPlayPlugyStatPoints = 1u << 5,
    kPlayPlugySkillPoints = 1u << 6,
    // PlugY's extra options (src/plugy/extras.h).
    kPlayPlugyItemLevel = 1u << 7,
    kPlayPlugyLifeMana = 1u << 8,
    kPlayPlugyRegenMap = 1u << 9,
    kPlayPlugyCowPortal = 1u << 10,
    kPlayPlugyNihlathak = 1u << 11,
    kPlayPlugyLadderRunes = 1u << 12,
    kPlayPlugyFullExperience = 1u << 13,
    kPlayPlugyCain = 1u << 14,
    // PlugY's World Event (src/plugy/world_event.h).
    kPlayPlugyWorldEvent = 1u << 15,
    // PlugY's Uber Quest (src/plugy/uber_quest.h).
    kPlayPlugyUberQuest = 1u << 16,
    kPlayPlugyNoBattleNet = 1u << 17,
    // PlugY's commands typed into the chat (src/plugy/commands.h) and its
    // pages of the character's page (src/plugy/pages.h).
    kPlayPlugyCommands = 1u << 18,
    kPlayPlugyPages = 1u << 19,
    kPlayPlugyBigStash = 1u << 20,
    kPlayPlugyShiftLimit = 1u << 21,
    // PlugY.ini's AutoRenameStashPage, OpenSharedStashOnLoading and
    // ActiveSkillsUnassignmentOneForOne.
    kPlayPlugyAutoNames = 1u << 22,
    kPlayPlugyOpenShared = 1u << 23,
    kPlayPlugySkillOneForOne = 1u << 24,
    // The game's TCP/IP games played between consoles nearby over local
    // wireless, with no access point (issue #178, app/ctr_uds.cpp): Host
    // Game makes the network, Join Game with 10.255.0.1 enters the one
    // found. Read when the TCP/IP menu is entered.
    kPlayWireless = 1u << 25,
    // The bot port (bot_port.h, issue #189): a controller on the network plays the game, for tests
    // and their telemetry. For the session it is turned on in: never saved, never read from
    // settings.txt, so a game started again has it off (kPlaySessionOnly).
    kPlayBotPort = 1u << 26,
};

struct PlayOptionInfo {
    uint32_t bit;
    const char *name;    // in settings.txt
    const char *label;   // on the page
    const char *note;    // under it: what it does
    uint32_t needs = 0;  // a row that must be on for this one to do anything (the page says so)
};

// In the GAMEPLAY page's order.
inline constexpr PlayOptionInfo kPlayOptions[] = {
    {kPlayGoldPickup, "gold", "gold pickup", "gold within three tiles picked up"},
    {kPlayItemButtons, "items", "item pickup with Y", "Y held: D-pad chooses, B picks up"},
    {kPlayItemList, "itemlist", "item list on the map", "nearest items; tap one to pick up"},
    {kPlayWireless, "wireless", "TCP/IP games over local wireless", "no access point; join 10.255.0.1"},
    {kPlayPlugyStash, "stash", "PlugY: stash pages", "more stash pages, at the next game"},
    {kPlayPlugyShared, "shared", "PlugY: shared stash", "one stash for all your characters", kPlayPlugyStash},
    {kPlayPlugyOpenShared, "openshared", "PlugY: stash opens on shared", "the shared pages first, in a game", kPlayPlugyShared},
    {kPlayPlugyAutoNames, "autonames", "PlugY: pages named by content", "one unique, set or kind: its name", kPlayPlugyStash},
    {kPlayPlugyBigStash, "bigstash", "PlugY: big stash, 10 by 10", "read at the next start"},
    {kPlayPlugyStatPoints, "statpts", "PlugY: stat points back", "buttons under the character page"},
    {kPlayPlugyShiftLimit, "shiftlimit", "PlugY: L gives five stat points", "L on a stat's button: 5, not all"},
    {kPlayPlugySkillPoints, "skillpts", "PlugY: skill points back", "a button under the skill tree"},
    {kPlayPlugySkillOneForOne, "skill1for1", "PlugY: a point back a skill level", "not each level's own cost", kPlayPlugySkillPoints},
    {kPlayPlugyItemLevel, "ilvl", "PlugY: item level shown", "in an item's description"},
    {kPlayPlugyLifeMana, "lifemana", "PlugY: life and mana shown", "their numbers always over the globes"},
    {kPlayPlugyRegenMap, "regenmap", "PlugY: a new map each game", "single player's maps are not kept"},
    {kPlayPlugyCowPortal, "cowportal", "PlugY: cow portal always", "though the Cow King was killed"},
    {kPlayPlugyNihlathak, "nihlathak", "PlugY: Nihlathak's portal stays", "it is not closed after the quest"},
    {kPlayPlugyLadderRunes, "ladder", "PlugY: ladder rune words", "made anywhere; at the next start"},
    {kPlayPlugyFullExperience, "fullexp", "PlugY: full experience past 70", "no less of it; at the next start"},
    {kPlayPlugyCain, "cain", "PlugY: Cain by Harrogath's waypoint", "he stands beside it; the next start"},
    {kPlayPlugyWorldEvent, "worldevent", "PlugY: World Event", "Stones of Jordan sold; Hell's Clone"},
    {kPlayPlugyPages, "pages", "PlugY: more character pages", "stats, breakpoints, rune words"},
    {kPlayPlugyCommands, "commands", "PlugY: chat commands", "/save /renamepage /swappage ..."},
    {kPlayPlugyUberQuest, "uber", "PlugY: Uber Quest", "Hell's Pandemonium portals, bosses"},
    {kPlayPlugyNoBattleNet, "nobnet", "PlugY: Battle.net button off", "the main menu's button does nothing"},
    {kPlayBotPort, "botport", "test: bot port, this session only", "TCP 4777: whoever connects plays"},
};
inline constexpr int kPlayOptionCount = sizeof kPlayOptions / sizeof kPlayOptions[0];
constexpr bool play_options_fit(int i = 0)
{
    return i == kPlayOptionCount ||
           (port_text_fits(kPlayOptions[i].label) && port_text_fits(kPlayOptions[i].note) && play_options_fit(i + 1));
}
static_assert(play_options_fit(), "a GAMEPLAY label or note is longer than the 36 characters the page shows");
inline constexpr uint32_t kPlayDefault = 0;   // the vanilla game
// The rows that are off while a network game is on (issue #178): what they do is done at this console's
// own server with this console's own player, which is not how a network game works (a joined console
// runs no server; a host's serves every player). Each comes back as it is made for network games.
// PlugY's points are: their buttons' commands go to the host in packets (plugy/stash.cpp), and it is the
// host's rows that say whether points are given back.
// So are its stash pages: a console's .d2x goes to the host with its save and comes back at each save.
// The shared stash is not sent: single player's alone, as PlugY has it unless told otherwise.
// And gold pickup: the host's server picks up for every player in its game (gold_pickup.cpp). The item
// helper is each console's own: its list is made at the client's frame there.
// PlugY's commands go as its buttons' do; /renamechar alone is refused there (plugy/commands.cpp).
inline constexpr uint32_t kPlayNetworkOff = kPlayPlugyShared | kPlayPlugyOpenShared;
inline constexpr uint32_t kPlayAll = kPlayGoldPickup | kPlayItemButtons | kPlayItemList | kPlayPlugyStash | kPlayPlugyShared |
                                     kPlayPlugyStatPoints | kPlayPlugySkillPoints | kPlayPlugyItemLevel | kPlayPlugyLifeMana |
                                     kPlayPlugyRegenMap | kPlayPlugyCowPortal | kPlayPlugyNihlathak | kPlayPlugyLadderRunes |
                                     kPlayPlugyFullExperience | kPlayPlugyCain | kPlayPlugyWorldEvent | kPlayPlugyUberQuest |
                                     kPlayPlugyNoBattleNet | kPlayPlugyCommands | kPlayPlugyPages | kPlayPlugyBigStash |
                                     kPlayPlugyShiftLimit | kPlayPlugyAutoNames | kPlayPlugyOpenShared | kPlayPlugySkillOneForOne | kPlayWireless |
                                     kPlayBotPort;
// The rows that are a session's alone: not written to settings.txt and not taken from it.
inline constexpr uint32_t kPlaySessionOnly = kPlayBotPort;

// The page's rows with a number (issue #175, PlugY's): a tap steps to the
// next of its values, round to the first, which is the game's own.
struct PlayNumberInfo {
    const char *name;    // in settings.txt, as name:value
    const char *label;
    const char *note;
    uint8_t values[8];
    int count;
    uint32_t needs = 0;  // as PlayOptionInfo's
};
// The label of the row with this bit, for "needs: ..." (the label without its "PlugY: ").
constexpr const char *play_label(uint32_t bit);
enum PlayNumber : int { kPlayStatsPerLevel, kPlaySkillsPerLevel, kPlayPlayers, kPlayOwnPages, kPlaySharedPages, kPlayNumberCount };
inline constexpr PlayNumberInfo kPlayNumbers[kPlayNumberCount] = {
    {"statlvl", "PlugY: stat points a level", "5 is the game's own", {5, 6, 7, 8, 10, 12, 15, 20}, 8},
    {"skilllvl", "PlugY: skill points a level", "1 is the game's own", {1, 2, 3, 4, 5}, 5},
    {"players", "PlugY: /players at a game's start", "monsters as for so many players", {1, 2, 3, 4, 5, 6, 7, 8}, 8},
    {"ownpages", "PlugY: most pages of one's own", "0: no limit", {0, 1, 2, 5, 10, 20, 50, 100}, 8, kPlayPlugyStash},
    {"sharedpages", "PlugY: most shared pages", "0: no limit", {0, 1, 2, 5, 10, 20, 50, 100}, 8, kPlayPlugyShared},
};
constexpr const char *play_label(uint32_t bit)
{
    for (const PlayOptionInfo &o : kPlayOptions)
        if (o.bit == bit)
            return o.label[0] == 'P' && o.label[5] == ':' ? o.label + 7 : o.label;
    return "";
}
constexpr bool play_numbers_fit(int i = 0)
{
    return i == kPlayNumberCount ||
           (port_text_fits(kPlayNumbers[i].label) && port_text_fits(kPlayNumbers[i].note) && play_numbers_fit(i + 1));
}
static_assert(play_numbers_fit(), "a GAMEPLAY number's label or note is longer than the 36 characters the page shows");
// Each row's value.
struct PlayNumbers {
    uint8_t v[kPlayNumberCount];
    constexpr PlayNumbers() : v{}
    {
        for (int i = 0; i < kPlayNumberCount; i++)
            v[i] = kPlayNumbers[i].values[0];
    }
    bool operator==(const PlayNumbers &o) const { return std::memcmp(v, o.v, sizeof v) == 0; }
    bool operator!=(const PlayNumbers &o) const { return !(*this == o); }
};
inline uint8_t play_number_next(int row, uint8_t value)
{
    const PlayNumberInfo &n = kPlayNumbers[row];
    for (int i = 0; i < n.count; i++)
        if (n.values[i] == value)
            return n.values[(i + 1) % n.count];
    return n.values[0];
}

// settings.txt's "play=": the options that are on, by name ("gold"), and
// the numbers that are not the game's own ("statlvl:7"); none, "-".
// Unknown names are left out.
inline PlayNumbers play_numbers(const char *names)
{
    PlayNumbers out;
    while (*names) {
        const size_t n = std::strcspn(names, ", \r\n");
        for (int i = 0; i < kPlayNumberCount; i++) {
            const size_t len = std::strlen(kPlayNumbers[i].name);
            if (n > len + 1 && std::strncmp(names, kPlayNumbers[i].name, len) == 0 && names[len] == ':') {
                const int value = std::atoi(names + len + 1);
                for (int k = 0; k < kPlayNumbers[i].count; k++)
                    if (kPlayNumbers[i].values[k] == value)
                        out.v[i] = (uint8_t)value;
            }
        }
        names += n;
        names += *names ? 1 : 0;
    }
    return out;
}

inline uint32_t play_bits(const char *names)
{
    uint32_t bits = 0;
    while (*names) {
        const size_t n = std::strcspn(names, ", \r\n");
        for (const PlayOptionInfo &o : kPlayOptions)
            if (n == std::strlen(o.name) && std::strncmp(names, o.name, n) == 0)
                bits |= o.bit;
        names += n;
        names += *names ? 1 : 0;
    }
    return bits;
}

inline std::string play_names(uint32_t bits, const PlayNumbers &numbers = PlayNumbers())
{
    std::string s;
    for (const PlayOptionInfo &o : kPlayOptions)
        if (bits & o.bit) {
            if (!s.empty())
                s += ',';
            s += o.name;
        }
    for (int i = 0; i < kPlayNumberCount; i++)
        if (numbers.v[i] != kPlayNumbers[i].values[0]) {
            if (!s.empty())
                s += ',';
            s += kPlayNumbers[i].name;
            s += ':';
            s += std::to_string(numbers.v[i]);
        }
    return s.empty() ? "-" : s;
}

// A network game's rows (issue #178). The host's rows are the game's rules: it says them in its hello
// (rt::net_set_hello: "3ds-d2 1 play=<names>"), and a console that joined plays by the host's for the
// rows where its own would not agree with the server (kPlayFromHost), by its own for those that are
// its screen's alone. A host that says no hello is not this port: none of those rows.
inline constexpr uint32_t kPlayFromHost = kPlayPlugyStatPoints | kPlayPlugySkillPoints | kPlayPlugySkillOneForOne | kPlayPlugyStash |
                                          kPlayGoldPickup | kPlayPlugyCommands;
inline std::string play_hello(uint32_t bits, const PlayNumbers &numbers)
{
    return "3ds-d2 1 play=" + play_names(bits & ~kPlayNetworkOff, numbers);
}
inline bool play_of_hello(const std::string &line, uint32_t *bits)
{
    if (line.rfind("3ds-d2 ", 0) != 0)
        return false;
    const size_t at = line.find(" play=");
    *bits = at == std::string::npos ? 0 : play_bits(line.c_str() + at + 6);
    return true;
}
// role: rt::net_role's; host_bits: the host's rows, 0 when it said none.
inline uint32_t play_in_network(uint32_t set, int role, uint32_t host_bits)
{
    if (!role)
        return set;
    const uint32_t mine = set & ~kPlayNetworkOff;
    return role == 2 ? (mine & ~kPlayFromHost) | (host_bits & kPlayFromHost) : mine;
}

}  // namespace game

#endif
