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
};

struct PlayOptionInfo {
    uint32_t bit;
    const char *name;    // in settings.txt
    const char *label;   // on the page
    const char *note;    // under it: what it does
};

// In the GAMEPLAY page's order.
inline constexpr PlayOptionInfo kPlayOptions[] = {
    {kPlayGoldPickup, "gold", "gold pickup", "gold within three tiles picked up"},
    {kPlayItemButtons, "items", "item pickup with Y", "Y held: D-pad chooses, B picks up"},
    {kPlayItemList, "itemlist", "item list on the map", "nearest items; tap one to pick up"},
    {kPlayPlugyStash, "stash", "PlugY: stash pages", "more stash pages, at the next game"},
    {kPlayPlugyShared, "shared", "PlugY: shared stash", "one stash for all your characters"},
    {kPlayPlugyStatPoints, "statpts", "PlugY: stat points back", "buttons under the character page"},
    {kPlayPlugySkillPoints, "skillpts", "PlugY: skill points back", "a button under the skill tree"},
};
inline constexpr int kPlayOptionCount = sizeof kPlayOptions / sizeof kPlayOptions[0];
constexpr bool play_options_fit(int i = 0)
{
    return i == kPlayOptionCount ||
           (port_text_fits(kPlayOptions[i].label) && port_text_fits(kPlayOptions[i].note) && play_options_fit(i + 1));
}
static_assert(play_options_fit(), "a GAMEPLAY label or note is longer than the 36 characters the page shows");
inline constexpr uint32_t kPlayDefault = 0;   // the vanilla game
inline constexpr uint32_t kPlayAll = kPlayGoldPickup | kPlayItemButtons | kPlayItemList | kPlayPlugyStash | kPlayPlugyShared |
                                     kPlayPlugyStatPoints | kPlayPlugySkillPoints;

// settings.txt's "play=": the options that are on, by name ("gold"); none,
// "-". Unknown names are left out.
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

inline std::string play_names(uint32_t bits)
{
    std::string s;
    for (const PlayOptionInfo &o : kPlayOptions)
        if (bits & o.bit) {
            if (!s.empty())
                s += ',';
            s += o.name;
        }
    return s.empty() ? "-" : s;
}

}  // namespace game

#endif
