// See second_screen.h.
#include "game/second_screen.h"

#include "game/aim_faq.h"
#include "game/aim_settings.h"
#include "game/help_rows.h"
#include "game/automap.h"
#include "game/profiler.h"

#include <algorithm>
#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

namespace game {
namespace {

constexpr int kW = SecondScreen::kWidth, kBarH = SecondScreen::kBarH, kAreaH = SecondScreen::kAreaH;

constexpr uint8_t VK_TAB = 0x09, VK_RETURN = 0x0D, VK_MENU = 0x12, VK_SPACE = 0x20, VK_F1 = 0x70;

// Touch: a tap is short and nearly still; a long press is still for longer.
constexpr int kTapMs = 300, kTapSlop = 6, kLongMs = 500;
constexpr int kClickHoldMs = 120;   // a click holds the button this long (one 40 ms game frame is not enough)
constexpr int kSettleMs = 60;       // the cursor rests this long before a click: the game resolves a
                                    // click against what the cursor hovered in the previous frame
constexpr int kEdge = 16, kEdgeStep = 6;   // dragging this close to the area's edge scrolls this much per poll

// KEYS: four columns of five rows.
struct KeyButton {
    const char *label, *hint;
    uint8_t vk;
    bool latch;   // a tap turns it on, the next one off (Alt: items stay shown)
};
const KeyButton kKeys[SecondScreen::kKeyCount] = {
    {"Skill 1", "F1", VK_F1, false},          {"Skill 2", "F2", VK_F1 + 1, false},
    {"Skill 3", "F3", VK_F1 + 2, false},      {"Skill 4", "F4", VK_F1 + 3, false},
    {"Skill 5", "F5", VK_F1 + 4, false},      {"Skill 6", "F6", VK_F1 + 5, false},
    {"Skill 7", "F7", VK_F1 + 6, false},      {"Skill 8", "F8", VK_F1 + 7, false},
    {"Character", "C", 'C', false},           {"Inventory", "I", 'I', false},
    {"Skills", "T", 'T', false},              {"Quests", "Q", 'Q', false},
    {"Party", "P", 'P', false},               {"Merc", "O", 'O', false},
    {"Map", "Tab", VK_TAB, false},            {"Run/Walk", "R", 'R', false},
    {"Swap", "W", 'W', false},                {"Items", "Alt", VK_MENU, true},
    {"Chat", "Enter", VK_RETURN, false},      {"Close all", "Space", VK_SPACE, false},
};
constexpr int kKeyCols = 4, kKeyW = kW / kKeyCols, kKeyH = 44;

// HELP: the controls as the options have them now (help_rows.h).
constexpr int kHelpRowH = 10;

// Panels: the UI table entries (d2_state.h) by the half of the frame they
// cover at 640x480. Entries not listed draw nothing over the world.
// Inventory 0x01, quest log 0x0F and game menu 0x09 were seen on the lane;
// the others are the community's names for the 1.13/1.14 UI table.
constexpr uint64_t bit(int i) { return 1ull << i; }
constexpr uint64_t kLeftPanels = bit(0x02)     // character sheet
                               | bit(0x0C)     // shop (with the inventory on the right)
                               | bit(0x0E)     // socketing (anvil)
                               | bit(0x0F)     // quest log
                               | bit(0x14)     // waypoints
                               | bit(0x16)     // party
                               | bit(0x17)     // trade
                               | bit(0x19)     // stash
                               | bit(0x1A)     // Horadric Cube
                               | bit(0x24);    // mercenary
constexpr uint64_t kRightPanels = bit(0x01)    // inventory
                                | bit(0x04);   // skill tree
// The game menu (Escape, 0x09) is left out: it fills the top screen,
// readable as it is.
constexpr uint64_t kCentrePanels = bit(0x08);  // NPC dialogue menu

inline uint16_t rgb(uint32_t r, uint32_t g, uint32_t b)
{
    return (uint16_t)(((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3));
}

int clampi(int v, int lo, int hi) { return v < lo ? lo : v > hi ? hi : v; }

}  // namespace

const char *bottom_tab_name(BottomTab t)
{
    switch (t) {
    case BottomTab::Map: return "map";
    case BottomTab::Keys: return "keys";
    case BottomTab::Zoom: return "zoom";
    case BottomTab::Info: return "info";
    case BottomTab::Panel: return "panel";
    }
    return "map";
}

bool bottom_tab_from_name(const char *s, BottomTab &t)
{
    for (BottomTab c : {BottomTab::Map, BottomTab::Keys, BottomTab::Zoom, BottomTab::Info})
        if (std::strcmp(s, bottom_tab_name(c)) == 0) {
            t = c;
            return true;
        }
    return false;
}

void SecondScreen::set_tab(BottomTab t)
{
    if (t == BottomTab::Panel)
        return;   // not a choice to keep: it comes with the panels
    if (t != tab_)
        settings_changed_ = true;
    tab_ = t;
    dirty_ = true;
}

void SecondScreen::set_frame(int width, int height)
{
    if (width > 0 && height > 0) {
        fw_ = width;
        fh_ = height;
    }
}

BottomTab SecondScreen::shown_tab() const
{
    if (panel_sides_ && !panel_dismissed_)
        return BottomTab::Panel;
    return tab_;
}

BottomView::Kind SecondScreen::shown_kind() const
{
    if (osk_ && osk_->is_open())
        return BottomView::kKeyboard;
    if (video_)
        return BottomView::kVideo;
    switch (shown_tab()) {
    case BottomTab::Map: return help_ ? BottomView::kHelp : BottomView::kMap;
    case BottomTab::Keys: return BottomView::kKeys;
    case BottomTab::Zoom:
    case BottomTab::Panel: return BottomView::kViewport;
    case BottomTab::Info: return options_ && controls_ ? BottomView::kAim : BottomView::kInfo;   // CONTROLS, a page of OPTIONS'
    }
    return BottomView::kInfo;
}

// --- For scripted runs (issue #67): what is shown, and where its things are. ---

std::string SecondScreen::state() const
{
    switch (shown_kind()) {
    case BottomView::kKeyboard: return "keyboard";
    case BottomView::kVideo: return "video";
    case BottomView::kHelp: return "help";
    case BottomView::kMap: return "map";
    case BottomView::kKeys: return "keys";
    case BottomView::kViewport: return shown_tab() == BottomTab::Panel ? "panel" : "zoom";
    case BottomView::kInfo:
        if (checklist_)
            return "checklist";
        if (options_ && gameplay_)
            return "gameplay:" + std::to_string(play_page_ + 1);
        // (OPTIONS' first page is "options", as it was when there was one; the others say which.)
        return options_ ? (opt_page_ ? "options:" + std::to_string(opt_page_ + 1) : "options") : "info";
    case BottomView::kAim:   // OPTIONS' CONTROLS page ("controls", "controls:2" its second page)
        return aim_faq_ ? "controls:faq" : aim_page_ ? "controls:" + std::to_string(aim_page_ + 1) : "controls";
    default: return "none";
    }
}

namespace {

// "skill 1" and "Close all" as skill1 and closeall.
std::string plain(const char *label)
{
    std::string out;
    for (const char *c = label; *c; c++)
        if (std::isalnum((unsigned char)*c))
            out += (char)std::tolower((unsigned char)*c);
    return out;
}

// A row's number: "3" (from 1), or the name one of `count` rows has; -1 if neither.
template <typename Name> int row_of(const std::string &what, int count, Name name)
{
    if (!what.empty() && std::isdigit((unsigned char)what[0])) {
        const int n = std::atoi(what.c_str());
        return n >= 1 && n <= count ? n - 1 : -1;
    }
    for (int i = 0; i < count; i++)
        if (what == name(i))
            return i;
    return -1;
}

int play_row_of(const std::string &what)
{
    return row_of(what, SecondScreen::kPlayRowCount, [](int i) {
        return std::string(i < kPlayOptionCount ? kPlayOptions[i].name : kPlayNumbers[i - kPlayOptionCount].name);
    });
}

}  // namespace

bool SecondScreen::is(const std::string &what) const
{
    if (!what.empty() && what[0] == '!')
        return !is(what.substr(1));
    if (what == "choice")
        return choice_.size() > 1;
    if (what == "notice")
        return !notice_.empty();
    if (what == "profiling")
        return profiling_;
    if (what == "report")
        return report_;
    if (what == "paneltab")
        return panel_sides_ != 0;
    if (what.compare(0, 6, "typed:") == 0)
        return osk_ && osk_->taken() == (uint32_t)std::atoi(what.c_str() + 6);
    if (what.compare(0, 7, "ticked:") == 0) {
        const std::string row = what.substr(7);
        const size_t colon = row.find(':');
        const std::string page = row.substr(0, colon), name = colon == std::string::npos ? "" : row.substr(colon + 1);
        if (page == "checklist") {
            const int i = row_of(name, kProfileOptionCount, [](int k) { return std::string(kProfileOptions[k].name); });
            return i >= 0 && (profile_ & kProfileOptions[i].bit);
        }
        if (page == "options") {
            const int i = row_of(name, kPortOptionCount, [](int k) { return std::string(kPortOptions[k].name); });
            return i >= 0 && (port_ & kPortOptions[i].bit);
        }
        if (page == "gameplay") {
            const int i = play_row_of(name);
            return i >= 0 && i < kPlayOptionCount && (play_ & kPlayOptions[i].bit);
        }
        return false;
    }
    return what == state();
}

bool SecondScreen::target(const std::string &name, int &x, int &y, std::string &why) const
{
    const size_t colon = name.find(':');
    const std::string group = name.substr(0, colon), what = colon == std::string::npos ? "" : name.substr(colon + 1);
    const BottomView::Kind kind = shown_kind();
    const std::string shown = state();
    const auto not_shown = [&](const char *wanted) {
        why = std::string("the screen shows ") + shown + ", not " + wanted;
        return false;
    };
    const auto no_such = [&] {
        why = "no such thing as " + name;
        return false;
    };
    const int strip_y = kMapBtnY + kMapBtnH / 2;
    if (group == "key") {   // the keyboard's
        if (kind != BottomView::kKeyboard)
            return not_shown("keyboard");
        const std::string want = what == "ok" ? "OK" : what == "shift" ? "Shift" : what == "close" ? "Close" : what == "space" ? "Space"
                                 : what == "del" ? "<-" : what;
        for (const Osk::KeyView &k : osk_->keys()) {
            std::string label = k.label;
            if (label.size() == 1)
                label[0] = (char)std::tolower((unsigned char)label[0]);
            if (label == want) {
                x = k.x + k.w / 2;
                y = kOskY + k.y + k.h / 2;
                return true;
            }
        }
        return no_such();
    }
    if (kind == BottomView::kKeyboard || kind == BottomView::kVideo)
        return not_shown(group.c_str());
    if (group == "choice") {
        if (choice_.size() <= 1)
            return not_shown("a choice");
        const int rows = (int)choice_.size() - 1, y0 = choice_y(rows) + kChoiceTop;
        x = kW / 2;
        if (what == "none") {
            y = kBarH + 2;   // anywhere off the rows gives it up
            return true;
        }
        const int n = std::atoi(what.c_str());
        if (n < 1 || n > rows)
            return no_such();
        y = y0 + (n - 1) * kChoiceRowH + kChoiceRowH / 2;
        return true;
    }
    if (group == "tab") {
        BottomTab t;
        if (!bottom_tab_from_name(what.c_str(), t))
            return no_such();
        const int n = panel_sides_ ? 5 : 4;
        if ((int)t >= n) {
            why = "PANEL is not offered: no panel is open";
            return false;
        }
        x = ((int)t * 2 + 1) * kW / (2 * n);
        y = kBarH / 2;
        return true;
    }
    if (group == "map" || group == "item" || group == "place") {
        if (kind != BottomView::kMap)
            return not_shown("map");
        y = strip_y;
        if (group == "map" && what == "help") {
            x = kHelpBtnX + kHelpBtnW / 2;
            return true;
        }
        if (!gs_.in_game) {
            why = "the map's buttons are there in a game only";
            return false;
        }
        if (group == "map" && what == "refresh")
            x = kMsBtnX + kMsBtnW / 2;
        else if (group == "map" && what == "size")
            x = kScaleBtnX + kScaleBtnW / 2;
        else if (group == "map" && what == "nearest" && !item_rows_.empty())
            x = kNearBtnX + kNearBtnW / 2;
        else if (group == "place" && std::atoi(what.c_str()) >= 1 && std::atoi(what.c_str()) <= (int)place_rows_.size()) {
            x = kPlaceRowX + kPlaceRowW / 2;
            y = kPlaceRowY + (std::atoi(what.c_str()) - 1) * kPlaceRowH + kPlaceRowH / 2;
        } else if (group == "item" && std::atoi(what.c_str()) >= 1 && std::atoi(what.c_str()) <= (int)item_rows_.size()) {
            x = kItemRowX + kItemRowW / 2;
            y = kItemRowY + (std::atoi(what.c_str()) - 1) * kItemRowH + kItemRowH / 2;
        } else if (group == "item" || what == "nearest") {
            why = "the item list has " + std::to_string(item_rows_.size()) + " rows";
            return false;
        } else {
            return no_such();
        }
        return true;
    }
    if (group == "help") {
        if (kind != BottomView::kHelp)
            return not_shown("help");
        if (what != "map")
            return no_such();
        x = kHelpBtnX + kHelpBtnW / 2;
        y = strip_y;
        return true;
    }
    if (group == "keys") {
        if (kind != BottomView::kKeys)
            return not_shown("keys");
        const int i = row_of(what, kKeyCount, [](int k) { return plain(kKeys[k].label); });
        if (i < 0)
            return no_such();
        x = (i % kKeyCols) * kKeyW + kKeyW / 2;
        y = kBarH + (i / kKeyCols) * kKeyH + kKeyH / 2;
        return true;
    }
    if (group == "controls") {   // OPTIONS' CONTROLS page: its three buttons
        if (shown.compare(0, group.size(), group) != 0)
            return not_shown(group.c_str());
        y = strip_y;
        x = what == "settings" ? kAimSettingsBtnX + kAimBtnW / 2 : what == "faq" ? kAimFaqBtnX + kAimBtnW / 2 : what == "back" ? kAimBackBtnX + kAimBtnW / 2 : -1;
        return x >= 0 || no_such();
    }
    if (group == "info" || group == "checklist" || group == "options" || group == "gameplay") {
        if (shown.compare(0, group.size(), group) != 0)
            return not_shown(group.c_str());
        y = strip_y;
        const int left = kInfoBtnX0 + kInfoBtnW / 2, right = kInfoBtnX2 + kInfoBtnW / 2;
        if (group == "info") {
            x = what == "profiler" ? left : what == "options" ? kInfoBtnX1 + kInfoBtnW / 2 : what == "report" ? right : -1;
            return x >= 0 || no_such();
        }
        if (group == "options") {   // its three buttons, where INFO's are
            if (what == "gameplay" || what == "controls" || what == "more" || what == "next" || what == "back") {
                x = kOptBtnX0 + (what == "gameplay" ? 0 : what == "controls" ? 1 : what == "back" ? 3 : 2) * kOptBtnStep + kOptBtnW / 2;
                return true;
            }
        }
        if (what == "back") {
            x = kReportBtnX + kReportBtnW / 2;
            return true;
        }
        if (group == "checklist" && what == "next") {
            x = kInfoBtnX1 + kInfoBtnW / 2;
            return true;
        }
        if (group == "checklist" && what == "run") {
            x = kInfoBtnX0 + kInfoBtnW / 2;
            return true;
        }
        if ((group == "options" && what == "gameplay") ||
            (group == "gameplay" && what == "next")) {
            x = kProfBtnX + kProfBtnW / 2;
            return true;
        }
        x = kW / 2;
        int row = -1;
        if (group == "checklist") {
            row = what == "writes" ? kProfileOptionCount
                                   : row_of(what, kProfileOptionCount, [](int k) { return std::string(kProfileOptions[k].name); });
            if (row >= 0 && row < kProfileOptionCount && row / kProfPageRows != prof_page_) {
                why = name + " is on the checklist's page " + std::to_string(row / kProfPageRows + 1) + ", and page " +
                      std::to_string(prof_page_ + 1) + " is shown";
                return false;
            }
            y = kProfRowY + (row == kProfileOptionCount ? kProfPageRows : row % kProfPageRows) * kProfRowH + kProfRowH / 2;
        } else if (group == "options") {
            row = row_of(what, kPortOptionCount, [](int k) { return std::string(kPortOptions[k].name); });
            row = row >= 0 ? opt_row(row) : row;
            if (row >= 0 && row / kOptPageRows != opt_page_) {
                why = name + " is on the OPTIONS page's page " + std::to_string(row / kOptPageRows + 1) + ", and page " +
                      std::to_string(opt_page_ + 1) + " is shown";
                return false;
            }
            y = kOptRowY + (row % kOptPageRows) * kOptRowH + kOptRowH / 2;
        } else {
            row = play_row_of(what);
            if (row >= 0 && row / kPlayPageRows != play_page_) {
                why = name + " is on the GAMEPLAY page's page " + std::to_string(row / kPlayPageRows + 1) + ", and page " +
                      std::to_string(play_page_ + 1) + " is shown";
                return false;
            }
            y = kOptRowY + (row % kPlayPageRows) * kOptRowH + kOptRowH / 2;
        }
        return row >= 0 || no_such();
    }
    return no_such();
}

bool SecondScreen::wants_automap() const { return gs_.in_game && shown_kind() == BottomView::kMap; }

void SecondScreen::step_tab(int dir)
{
    if (shown_kind() == BottomView::kKeyboard)
        return;
    const int n = panel_sides_ ? 5 : 4;
    const BottomTab to = (BottomTab)(((int)shown_tab() + dir + n) % n);
    if (to == BottomTab::Panel) {
        panel_dismissed_ = false;
    } else {
        panel_dismissed_ = panel_sides_ != 0;
        set_tab(to);
    }
    dirty_ = true;
}

void SecondScreen::show_map()
{
    if (shown_kind() == BottomView::kKeyboard)
        return;
    panel_dismissed_ = panel_sides_ != 0;
    set_tab(BottomTab::Map);
    set_map_help(false);
    dirty_ = true;
}

void SecondScreen::set_map_help(bool on)
{
    if (on != help_)
        settings_changed_ = true;
    help_ = on;
    dirty_ = true;
}

void SecondScreen::set_profile_choice(uint32_t bits)
{
    bits &= kProfileAll;
    if (bits != profile_)
        settings_changed_ = true;
    profile_ = bits;
    dirty_ = true;
}

void SecondScreen::set_profiling(bool on)
{
    profiling_ = on && profile_ != 0;
    dirty_ = true;
}

void SecondScreen::set_place_rows(const std::vector<std::string> &rows, int walking)
{
    std::vector<std::string> r = rows;
    if (!map_lists_)
        r.clear();   // put away: the map is seen
    if ((int)r.size() > kPlaceRows)
        r.resize(kPlaceRows);
    if (r != place_rows_ || walking != place_walking_)
        dirty_ = true;
    place_rows_ = r;
    place_walking_ = walking;
}

void SecondScreen::set_item_rows(const std::vector<BottomView::ItemRow> &rows)
{
    if (!map_lists_) {   // put away: the map is seen
        if (!item_rows_.empty())
            dirty_ = true;
        item_rows_.clear();
        return;
    }
    bool same = rows.size() == item_rows_.size();
    for (size_t i = 0; same && i < rows.size(); i++)
        same = rows[i].name == item_rows_[i].name && rows[i].chosen == item_rows_[i].chosen &&
               rows[i].steps == item_rows_[i].steps && rows[i].quality == item_rows_[i].quality;
    if (same)
        return;
    item_rows_ = rows;
    if ((int)item_rows_.size() > kItemRows)
        item_rows_.resize(kItemRows);
    dirty_ = true;
}

void SecondScreen::set_notice(const std::vector<std::string> &lines)
{
    if (lines.empty() || lines == notice_)
        return;
    notice_ = lines;
    dirty_ = true;
}

void SecondScreen::set_choice(const std::vector<std::string> &lines)
{
    std::vector<std::string> kept(lines.begin(), lines.begin() + std::min<size_t>(lines.size(), 1 + kChoiceRows));
    if (kept == choice_)
        return;
    choice_ = std::move(kept);
    dirty_ = true;
}

void SecondScreen::set_play_numbers(const PlayNumbers &numbers)
{
    if (numbers != play_numbers_)
        settings_changed_ = true;
    play_numbers_ = numbers;
    dirty_ = true;
}

void SecondScreen::set_port_note(uint32_t bit, const char *note)
{
    char next[sizeof port_note_] = {};
    std::snprintf(next, sizeof next, "%s", note ? note : "");
    if (bit == port_note_bit_ && std::strcmp(next, port_note_) == 0)
        return;
    port_note_bit_ = next[0] ? bit : 0;
    std::memcpy(port_note_, next, sizeof port_note_);
    dirty_ = true;
}

void SecondScreen::set_play_options(uint32_t bits)
{
    bits &= kPlayAll;
    if (bits != play_)
        settings_changed_ = true;
    play_ = bits;
    dirty_ = true;
}

void SecondScreen::set_port_options(uint32_t bits)
{
    bits &= kPortAll;
    if (bits != port_)
        settings_changed_ = true;
    port_ = bits;
    dirty_ = true;
}

void SecondScreen::set_stereo_mode(int mode)
{
    mode = mode < 0 || mode >= kStereoModeCount ? kStereoFlat : mode;
    if (mode != stereo_mode_)
        settings_changed_ = true;
    stereo_mode_ = mode;
    dirty_ = true;
}

void SecondScreen::set_stereo_max(int pixels)
{
    int best = kStereoMax[0];
    for (int c : kStereoMax)
        if (std::abs(c - pixels) < std::abs(best - pixels))
            best = c;
    if (best != stereo_max_)
        settings_changed_ = true;
    stereo_max_ = best;
    dirty_ = true;
}

void SecondScreen::set_trace_writes(TraceWrites m)
{
    if (m != trace_writes_)
        settings_changed_ = true;
    trace_writes_ = m;
    dirty_ = true;
}

void SecondScreen::request(Controls::Bottom r)
{
    switch (r) {
    case Controls::Bottom::kNextTab: step_tab(1); break;
    case Controls::Bottom::kPrevTab: step_tab(-1); break;
    case Controls::Bottom::kMap:   // Select + D-pad up: to the map; there already, its next size
        if (shown_tab() == BottomTab::Map && !help_ && shown_kind() != BottomView::kKeyboard)
            switch_map_size();
        else
            show_map();
        break;
    case Controls::Bottom::kMapSize:   // Select + D-pad down: the map's lists put away, or back
        if (shown_kind() != BottomView::kKeyboard) {
            if (shown_tab() != BottomTab::Map || help_)
                show_map();
            set_map_lists(!map_lists_);
            settings_changed_ = true;
        }
        break;
    case Controls::Bottom::kNone: break;
    }
}

void SecondScreen::set_map_lists(bool on)
{
    if (on == map_lists_)
        return;
    map_lists_ = on;
    if (!on) {   // put away at once (they come back at the app's next setting of them)
        place_rows_.clear();
        item_rows_.clear();
        place_walking_ = -1;
    }
    dirty_ = true;
}

void SecondScreen::switch_map_size()
{
    if (shown_kind() == BottomView::kKeyboard)
        return;
    if (shown_tab() != BottomTab::Map || help_)
        show_map();
    set_map_scale(map_scale_ == 1 ? 2 : 1);
    settings_changed_ = true;
}

void SecondScreen::set_map_ms(uint32_t ms)
{
    // The nearest of the choices.
    uint32_t best = kMapMs[0];
    for (uint32_t c : kMapMs)
        if ((c > ms ? c - ms : ms - c) < (best > ms ? best - ms : ms - best))
            best = c;
    map_ms_ = best;
    dirty_ = true;
}

// MAP's button under (x, y): 0 size, 1 refresh, 2 HELP, -1 none. Size and
// refresh are there only over the map in the game.
static int map_button(int x, int y, bool map)
{
    if (y < SecondScreen::kMapBtnY)
        return -1;
    if (x >= SecondScreen::kHelpBtnX && x < SecondScreen::kHelpBtnX + SecondScreen::kHelpBtnW)
        return 2;
    if (!map)
        return -1;
    if (x >= SecondScreen::kScaleBtnX && x < SecondScreen::kScaleBtnX + SecondScreen::kScaleBtnW)
        return 0;
    if (x >= SecondScreen::kMsBtnX && x < SecondScreen::kMsBtnX + SecondScreen::kMsBtnW)
        return 1;
    return -1;
}

// Which halves hold a panel, and which one to show.
void SecondScreen::panel_geometry()
{
    const uint64_t ui = gs_.in_game ? gs_.ui : 0;
    uint32_t sides = 0;
    if (ui & kLeftPanels)
        sides |= 1;
    if (ui & kRightPanels)
        sides |= 2;
    if (!sides && (ui & kCentrePanels))
        sides |= 4;
    const uint64_t panels = ui & (kLeftPanels | kRightPanels | kCentrePanels);
    if (panels != panel_ui_) {
        // A panel opened or closed: show the panels again (unless all closed).
        if ((panels & ~panel_ui_) != 0)
            panel_dismissed_ = false;
        panel_ui_ = panels;
        dirty_ = true;
    }
    if (sides != panel_sides_) {
        panel_sides_ = sides;
        dirty_ = true;
    }
    if (sides & 4)
        side_ = 2;
    else if (sides == 1)
        side_ = 0;
    else if (sides == 2)
        side_ = 1;
    else if (sides == 3 && grip_ != Grip::Point)
        side_ = cx_ < fw_ / 2 ? 0 : 1;   // both: the cursor's half
}

bool SecondScreen::wants_tip() const
{
    return gs_.in_game && gs_.panel_open && shown_kind() == BottomView::kViewport;
}

void SecondScreen::set_tip(bool has, int x0, int y0, int x1, int y1, uint64_t now_ms)
{
    has = has && wants_tip() && x1 > x0 && y1 > y0;
    // Another box (another item, or the same one moved): its top first.
    if (has && (!tip_.has || std::abs(x0 - tip_.x0) > 2 || std::abs(y0 - tip_.y0) > 2 || std::abs(x1 - tip_.x1) > 2 ||
                std::abs(y1 - tip_.y1) > 2))
        tip_since_ms_ = now_ms;
    tip_ = {has, x0, y0, x1, y1};
}

// Shown in place of the panel: while nothing touches the screen (a touch points at the panel, as it did).
bool SecondScreen::tip_focus() const
{
    return tip_.has && wants_tip() && grip_ == Grip::None;
}

// The viewport, while nothing holds it: ZOOM centres the cursor; PANEL keeps
// its half and scrolls only to keep the cursor in view.
void SecondScreen::follow_cursor()
{
    if (shown_tab() == BottomTab::Panel) {
        const int panel_h = fh_ - 48;   // the panels end at the control panel
        scroll_h_ = panel_h;
        vx_ = side_ == 0 ? 0 : side_ == 1 ? fw_ - kW : (fw_ - kW) / 2;
        if (grip_ != Grip::Point) {
            if (cy_ < vy_ + 24)
                vy_ = cy_ - 24;
            else if (cy_ > vy_ + kAreaH - 24)
                vy_ = cy_ - kAreaH + 24;
        }
        vy_ = clampi(vy_, 0, panel_h > kAreaH ? panel_h - kAreaH : 0);
    } else {
        scroll_h_ = 0;
        if (grip_ != Grip::Point) {
            vx_ = cx_ - kW / 2;
            vy_ = cy_ - kAreaH / 2;
        }
        vx_ = clampi(vx_, 0, fw_ > kW ? fw_ - kW : 0);
        vy_ = clampi(vy_, 0, fh_ > kAreaH ? fh_ - kAreaH : 0);
    }
}

void SecondScreen::tab_tapped(int x, Pad &pad)
{
    const int n = panel_sides_ ? 5 : 4;
    const int i = clampi(x * n / kW, 0, n - 1);
    const BottomTab hit = (BottomTab)i;
    if (hit == shown_tab()) {
        // The shown tab again: its second function.
        if (hit == BottomTab::Map && help_) {
            set_map_help(false);   // HELP: back to the map
        } else if (hit == BottomTab::Map) {
            set_map_scale(map_scale_ == 1 ? 2 : 1);
            settings_changed_ = true;
        } else if (hit == BottomTab::Panel && panel_sides_ == 3) {
            // Panels on both sides: the cursor crosses to the same spot on the other.
            pad.pointing = true;
            pad.point_x = clampi(side_ == 0 ? cx_ + fw_ / 2 : cx_ - fw_ / 2, 0, fw_ - 1);
            pad.point_y = cy_;
            side_ ^= 1;
        }
        dirty_ = true;
        return;
    }
    if (hit == BottomTab::Panel) {
        panel_dismissed_ = false;
    } else {
        panel_dismissed_ = panel_sides_ != 0;
        set_tab(hit);
    }
    dirty_ = true;
}

void SecondScreen::update(Pad &pad, const GameState &gs, int cursor_x, int cursor_y, uint64_t now_ms)
{
    if (gs.in_game != gs_.in_game)
        dirty_ = true;   // into or out of a game: the map or its note again
    gs_ = gs;
    cx_ = cursor_x;
    cy_ = cursor_y;
    panel_geometry();
    const BottomView::Kind kind = shown_kind();
    bool down = pad.touching && !prev_touch_;
    const bool up = !pad.touching && prev_touch_;
    prev_touch_ = pad.touching;
    if (down && choice_.size() > 1 && !pad.touchpad && kind != BottomView::kKeyboard && kind != BottomView::kVideo) {
        // A choice: the touch is its own, on a row or not.
        const int rows = (int)choice_.size() - 1, y0 = choice_y(rows) + kChoiceTop;
        const int row = pad.touch_y >= y0 ? (pad.touch_y - y0) / kChoiceRowH : -1;
        choice_tap_ = row >= 0 && row < rows ? row : -2;
        choice_.clear();
        dirty_ = true;
        down = false;
    }
    if (down && !notice_.empty() && !pad.touchpad) {   // a notice: the touch that reads it takes it away
        notice_.clear();
        dirty_ = true;
    }

    if (kind == BottomView::kKeyboard || kind == BottomView::kVideo || pad.touchpad) {
        // The keyboard has the touch screen (the platform gives it the
        // touch); a scripted tap is the touchpad's, and so is any touch
        // during a video (a tap skips it).
        if (grip_ == Grip::Key || grip_ == Grip::Point)
            grip_ = Grip::None;
    } else {
        if (down) {
            tx0_ = pad.touch_x;
            ty0_ = pad.touch_y;
            t0_ = moved_at_ = now_ms;
            moved_ = 0;
            long_fired_ = scrolled_ = false;
            if (pad.touch_y < kBarH) {
                grip_ = Grip::Bar;
                tab_tapped(pad.touch_x, pad);
            } else if (kind == BottomView::kKeys) {
                const int col = clampi(pad.touch_x / kKeyW, 0, kKeyCols - 1);
                const int row = clampi((pad.touch_y - kBarH) / kKeyH, 0, kKeyCount / kKeyCols - 1);
                grip_ = Grip::Key;
                key_ = row * kKeyCols + col;
                if (kKeys[key_].latch)
                    alt_latched_ = !alt_latched_;
                dirty_ = true;
            } else if (kind == BottomView::kViewport && gs_.in_game) {
                grip_ = Grip::Point;
            } else if (kind == BottomView::kMap && gs_.in_game && !place_rows_.empty() && pad.touch_x >= kPlaceRowX &&
                       pad.touch_x < kPlaceRowX + kPlaceRowW && pad.touch_y >= kPlaceRowY &&
                       pad.touch_y < kPlaceRowY + (int)place_rows_.size() * kPlaceRowH) {
                grip_ = Grip::MapButton;
                key_ = kKeyPlaceRows + (pad.touch_y - kPlaceRowY) / kPlaceRowH;   // a place to walk to
            } else if (kind == BottomView::kMap && gs_.in_game && !item_rows_.empty() && pad.touch_x >= kItemRowX &&
                       pad.touch_x < kItemRowX + kItemRowW && pad.touch_y >= kItemRowY &&
                       pad.touch_y < kItemRowY + (int)item_rows_.size() * kItemRowH) {
                grip_ = Grip::MapButton;
                key_ = 300 + (pad.touch_y - kItemRowY) / kItemRowH;   // a row of the item list
            } else if (kind == BottomView::kMap && gs_.in_game && !item_rows_.empty() && pad.touch_y >= kMapBtnY &&
                       pad.touch_x >= kNearBtnX && pad.touch_x < kNearBtnX + kNearBtnW) {
                grip_ = Grip::MapButton;
                key_ = 300;   // "pick nearest": the first row
            } else if ((kind == BottomView::kMap || kind == BottomView::kHelp) &&
                       map_button(pad.touch_x, pad.touch_y, kind == BottomView::kMap && gs_.in_game) >= 0) {
                grip_ = Grip::MapButton;
                key_ = map_button(pad.touch_x, pad.touch_y, kind == BottomView::kMap && gs_.in_game);
            } else if (kind == BottomView::kAim && pad.touch_y >= kMapBtnY) {
                grip_ = Grip::MapButton;   // CONTROLS' pages, SETTINGS and FAQ, and the way back to OPTIONS
                key_ = pad.touch_x < kAimFaqBtnX ? kKeyAimPage : pad.touch_x < kAimBackBtnX ? kKeyAimPage + 1 : kKeyAimPage + 2;
            } else if (kind == BottomView::kAim && aim_faq_) {
                grip_ = Grip::Scroll;      // the FAQ follows the finger
                aim_faq_grab_top_ = aim_faq_top_;
            } else if (kind == BottomView::kAim) {
                // A SETTINGS row's "-" or "+" (key 200 + row * 2, + 1 for "+").
                const int row = (pad.touch_y - kAimRowY) / kAimRowH;
                const int which = pad.touch_y >= kAimRowY ? aim_setting_row_at(aim_page_, row) : -1;   // the row at that place on the page
                const bool on_row = which >= 0;
                grip_ = Grip::MapButton;
                key_ = !on_row                                                   ? kKeyAimNothing
                       : pad.touch_x >= kAimMinusX && pad.touch_x < kAimValueX ? kKeyAimRows + which * 2
                       : pad.touch_x >= kAimPlusX                               ? kKeyAimRows + 1 + which * 2
                                                                                 : kKeyAimNothing;
            } else if (kind == BottomView::kInfo && pad.touch_y >= kMapBtnY && !checklist_ && !options_) {
                // INFO's own buttons: the profiler run, the OPTIONS page, the report.
                grip_ = Grip::MapButton;
                // OPTIONS is 99: 5 and up are the checklist's rows, and its third
                // (5 + 2) used to open OPTIONS instead of ticking the file-read trace.
                key_ = pad.touch_x < kInfoBtnX1 ? 4 : pad.touch_x < kInfoBtnX2 ? kKeyOptions : 3;
            } else if (kind == BottomView::kInfo && pad.touch_y >= kMapBtnY && checklist_) {
                // The checklist's three: the run, its next page, back to INFO.
                grip_ = Grip::MapButton;
                key_ = pad.touch_x < kInfoBtnX1 ? 4 : pad.touch_x < kInfoBtnX2 ? kKeyProfMore : 3;
            } else if (kind == BottomView::kInfo && pad.touch_y >= kMapBtnY && options_ && !gameplay_) {
                // OPTIONS' four: GAMEPLAY, CONTROLS, its next page, back to INFO.
                grip_ = Grip::MapButton;
                const int b = clampi((pad.touch_x - kOptBtnX0) / kOptBtnStep, 0, 3);
                key_ = b == 0 ? 4 : b == 1 ? kKeyOptControls : b == 2 ? kKeyOptMore : 3;
            } else if (kind == BottomView::kInfo && pad.touch_y >= kMapBtnY && pad.touch_x >= kReportBtnX) {
                grip_ = Grip::MapButton;
                key_ = 3;   // the checklist's and the OPTIONS page's way back
            } else if (kind == BottomView::kInfo && pad.touch_y >= kMapBtnY && pad.touch_x >= kProfBtnX &&
                       pad.touch_x < kProfBtnX + kProfBtnW) {
                grip_ = Grip::MapButton;
                key_ = 4;   // the checklist's start/stop
            } else if (kind == BottomView::kInfo && checklist_ && pad.touch_y >= kProfRowY &&
                       pad.touch_y < kProfRowY + kProfRows * kProfRowH) {
                grip_ = Grip::MapButton;
                // A row of the checklist: an option of the page shown, or under them the log writes.
                const int slot = (pad.touch_y - kProfRowY) / kProfRowH, option = prof_page_ * kProfPageRows + slot;
                key_ = slot == kProfPageRows          ? 5 + kProfileOptionCount
                       : option < kProfileOptionCount ? 5 + option
                                                      : kKeyAimNothing;
            } else if (kind == BottomView::kInfo && options_ && gameplay_ && pad.touch_y >= kOptRowY &&
                       pad.touch_y < kOptRowY + kPlayPageRows * kOptRowH) {
                grip_ = Grip::MapButton;
                const int row = play_page_ * kPlayPageRows + (pad.touch_y - kOptRowY) / kOptRowH;
                key_ = row < kPlayRowCount ? 200 + row : 499;   // a row of the GAMEPLAY page
            } else if (kind == BottomView::kInfo && options_ && !gameplay_ && pad.touch_y >= kOptRowY &&
                       pad.touch_y < kOptRowY + kOptPageRows * kOptRowH) {
                grip_ = Grip::MapButton;
                const int row = opt_page_ * kOptPageRows + (pad.touch_y - kOptRowY) / kOptRowH;
                key_ = row < kOptRowCount ? 100 + row : 499;   // a row of the OPTIONS page (499: under its last)
            } else {
                grip_ = Grip::Pad;
            }
        }
        if (pad.touching && grip_ != Grip::None) {
            const int d = std::abs(pad.touch_x - tx0_) + std::abs(pad.touch_y - ty0_);
            if (d > moved_)
                moved_ = d;
        }
        if (grip_ == Grip::Scroll && pad.touching) {
            const int top = clampi(aim_faq_grab_top_ - (pad.touch_y - ty0_) / kAimFaqRowH, 0,
                                   std::max(0, kAimFaqLines - kAimFaqRows));
            if (top != aim_faq_top_) {
                aim_faq_top_ = top;
                dirty_ = true;
            }
        }
        if (grip_ == Grip::Point && pad.touching) {
            // Resting at the edge scrolls (the spot under the finger moves on),
            // once the touch is too long for a tap: a quick tap there clicks.
            const int ay = pad.touch_y - kBarH, vx0 = vx_, vy0 = vy_;
            const bool hold = now_ms - t0_ >= (uint64_t)kTapMs;
            if (hold && ay < kEdge)
                vy_ -= kEdgeStep;
            else if (hold && ay >= kAreaH - kEdge)
                vy_ += kEdgeStep;
            if (hold && shown_tab() == BottomTab::Zoom) {
                if (pad.touch_x < kEdge)
                    vx_ -= kEdgeStep;
                else if (pad.touch_x >= kW - kEdge)
                    vx_ += kEdgeStep;
            }
            follow_cursor();   // clamps
            scrolled_ |= vx_ != vx0 || vy_ != vy0;   // holding at the edge to scroll is not a long press
            const int x = clampi(vx_ + pad.touch_x, 0, fw_ - 1), y = clampi(vy_ + ay, 0, fh_ - 1);
            if (x != px_ || y != py_)
                moved_at_ = now_ms;
            px_ = x;
            py_ = y;
            if (!long_fired_ && !scrolled_ && moved_ <= kTapSlop && now_ms - t0_ >= (uint64_t)kLongMs) {
                long_fired_ = true;   // a long press: right click
                right_until_ = now_ms + kClickHoldMs;
            }
        }
        if (up && grip_ == Grip::Point && !long_fired_ && !scrolled_ && moved_ <= kTapSlop && now_ms - t0_ < (uint64_t)kTapMs) {
            left_from_ = moved_at_ + kSettleMs > now_ms ? moved_at_ + kSettleMs : now_ms;
            left_until_ = left_from_ + kClickHoldMs;
        }
        if (up && grip_ == Grip::Key)
            dirty_ = true;
        if (up && grip_ == Grip::MapButton && moved_ <= kTapSlop) {
            // A tap: the size switches; the refresh steps through its
            // choices; the corner one switches between the map and HELP.
            // INFO's ask for a report, or take the request back; its
            // profiler run's checklist, where the ticks change only between
            // runs, and a run starts only with something ticked.
            if (key_ >= kKeyPlaceRows && key_ < kKeyPlaceRows + kPlaceRows) {
                if (key_ - kKeyPlaceRows < (int)place_rows_.size())
                    place_tap_ = key_ - kKeyPlaceRows;
            } else if (key_ == kKeyAimPage + 2) {
                controls_ = false;   // back to OPTIONS
                dirty_ = true;
            } else if (key_ == kKeyOptControls) {
                controls_ = true;
                gameplay_ = false;
                dirty_ = true;
            } else if (key_ == kKeyAimPage || key_ == kKeyAimPage + 1) {
                // The settings' button: from the FAQ back to them, and from them on to their next page.
                if (key_ == kKeyAimPage && !aim_faq_)
                    aim_page_ = (aim_page_ + 1) % kAimPages;
                aim_faq_ = key_ == kKeyAimPage + 1;
                dirty_ = true;
            } else if (key_ == kKeyAimNothing) {
                // a SETTINGS row's label or value: nothing
            } else if (key_ >= kKeyAimRows) {
                // AIM's "-" or "+": applied at once, saved like the other settings.
                if (aim_setting_step(aim_, (key_ - kKeyAimRows) / 2, key_ & 1 ? 1 : -1)) {
                    aim_changed_ = true;
                    settings_changed_ = true;
                    dirty_ = true;
                }
            } else if (key_ == 3 && gameplay_) {
                gameplay_ = false;   // back to OPTIONS
                dirty_ = true;
            } else if (key_ == 3 && (checklist_ || options_)) {
                checklist_ = options_ = controls_ = false;
                dirty_ = true;
            } else if (key_ == kKeyOptions) {
                options_ = true;
                gameplay_ = controls_ = false;
                opt_page_ = 0;
                dirty_ = true;
            } else if (key_ == kKeyOptMore) {
                opt_page_ = (opt_page_ + 1) % kOptPages;
                dirty_ = true;
            } else if (key_ >= 300) {
                if (key_ - 300 < (int)item_rows_.size())
                    item_tap_ = item_rows_[key_ - 300].row;
            } else if (key_ >= 200) {
                if (key_ - 200 < kPlayOptionCount) {
                    set_play_options(play_ ^ kPlayOptions[key_ - 200].bit);   // at once
                } else {
                    PlayNumbers n = play_numbers_;
                    const int row = key_ - 200 - kPlayOptionCount;
                    n.v[row] = play_number_next(row, n.v[row]);
                    set_play_numbers(n);
                }
            } else if (key_ >= 100 && opt_item(key_ - 100) < 0) {   // the 3D experiment's two rows: the next choice
                if (!(port_ & kPortStereo)) {
                    // Grey: the top screen is not at 3D.
                } else if (opt_item(key_ - 100) == -1) {
                    set_stereo_mode((stereo_mode_ + 1) % kStereoModeCount);
                } else {
                    int i = 0;
                    while (i < kStereoMaxCount && kStereoMax[i] != stereo_max_)
                        i++;
                    set_stereo_max(kStereoMax[(i + 1) % kStereoMaxCount]);
                }
            } else if (key_ >= 100) {
                set_port_options(port_option_tap(port_, kPortOptions[opt_item(key_ - 100)]));   // at once
            } else if (key_ == 4 && options_) {
                if (!gameplay_) {   // OPTIONS' left-hand button: the GAMEPLAY page
                    gameplay_ = true;
                    play_page_ = 0;
                } else {            // the GAMEPLAY page's: its next page
                    play_page_ = (play_page_ + 1) % kPlayPages;
                }
                dirty_ = true;
            } else if (key_ == 3) {
                report_ = !report_;
                dirty_ = true;
            } else if (key_ == 4 && !checklist_) {
                checklist_ = true;
                dirty_ = true;
            } else if (key_ == 4) {
                profiling_ = !profiling_ && profile_ != 0;
                dirty_ = true;
            } else if (key_ == kKeyProfMore) {
                prof_page_ = (prof_page_ + 1) % kProfPages;
                dirty_ = true;
            } else if (key_ == 5 + kProfileOptionCount) {
                set_trace_writes(next_trace_writes(trace_writes_));   // a run on or not
            } else if (key_ >= 5 && key_ < 5 + kProfileOptionCount) {
                if (!profiling_)
                    set_profile_choice(profile_ ^ kProfileOptions[key_ - 5].bit);
            } else if (key_ == 2) {
                set_map_help(!help_);
            } else if (key_ == 0) {
                set_map_scale(map_scale_ == 1 ? 2 : 1);
            } else {
                size_t i = 0;
                while (i < sizeof kMapMs / sizeof kMapMs[0] && kMapMs[i] != map_ms_)
                    i++;
                set_map_ms(kMapMs[(i + 1) % (sizeof kMapMs / sizeof kMapMs[0])]);
            }
            settings_changed_ |= key_ < 3;
        }
        if (up)
            grip_ = Grip::None;
    }

    // What the touch does instead of the touchpad.
    const bool clicking = now_ms < left_until_ || now_ms < right_until_;
    if (grip_ == Grip::Point || clicking) {
        pad.pointing = true;
        pad.point_x = px_;
        pad.point_y = py_;
        pad.point_left = now_ms >= left_from_ && now_ms < left_until_;
        pad.point_right = now_ms < right_until_;
    }
    int nk = 0;
    if (grip_ == Grip::Key && pad.touching && !kKeys[key_].latch)
        pad.keys[nk++] = kKeys[key_].vk;
    if (alt_latched_ && gs_.in_game && kind != BottomView::kKeyboard && kind != BottomView::kVideo)
        pad.keys[nk++] = VK_MENU;
    if (grip_ == Grip::Bar || grip_ == Grip::Key || grip_ == Grip::Point || grip_ == Grip::MapButton ||
        grip_ == Grip::Scroll)
        pad.touching = false;
    if (grip_ != Grip::Point)
        follow_cursor();
}

void SecondScreen::set_stats(std::vector<BottomView::Line> lines)
{
    stats_ = std::move(lines);
    if (shown_kind() == BottomView::kInfo || shown_kind() == BottomView::kKeyboard)
        dirty_ = true;
}

void SecondScreen::set_video(const char *file, uint32_t at_ms, uint32_t length_ms)
{
    if (!video_ || video_file_ != (file ? file : "")) {
        video_file_ = file ? file : "";
        video_title_ = video_title(video_file_);
        dirty_ = true;
    }
    video_ = true;
    video_s_ = at_ms / 1000;
    video_length_s_ = length_ms / 1000;
}

void SecondScreen::end_video()
{
    if (!video_)
        return;
    video_ = false;
    last_video_s_ = UINT32_MAX;
    dirty_ = true;   // the tab as it was, with the game's next frame
}

std::string video_title(const std::string &file)
{
    // The name without its folders, extension and size ("640x292").
    std::string s = file.substr(file.find_last_of("\\/") + 1);
    if (const size_t dot = s.rfind('.'); dot != std::string::npos)
        s.erase(dot);
    size_t size = s.find_last_not_of("0123456789x") + 1;
    while (size < s.size() && s[size] == 'x')
        size++;
    if (s.find('x', size) != std::string::npos)
        s.erase(size);
    while (!s.empty() && s.back() == '_')
        s.pop_back();
    std::string key = s;
    for (char &c : key)
        c = (char)std::tolower((unsigned char)c);
    static const struct { const char *key, *title; } kTitles[] = {
        {"new_bliz", "Blizzard Entertainment"},
        {"bliznorth", "Blizzard North"},
        {"d2intro", "Diablo II: the intro"},
        {"act02start", "Act II"},
        {"act03start", "Act III"},
        {"act04start", "Act IV"},
        {"act04end", "Diablo II: the ending"},
        {"d2x_intro", "Lord of Destruction: the intro"},
        {"d2x_out", "Lord of Destruction: the ending"},
    };
    for (const auto &t : kTitles)
        if (key == t.key)
            return t.title;
    return s.empty() ? std::string("A cinematic") : s;
}

void SecondScreen::log(const char *s)
{
    // A ring of 40-column lines; longer messages are cut, as the console did.
    char *line = log_[log_head_ % kLogLines];
    std::snprintf(line, 41, "%s", s);
    log_head_++;
}

bool SecondScreen::stage(BottomView &v, uint64_t now_ms)
{
    presents_++;
    const BottomView::Kind kind = shown_kind();
    const BottomTab tab = shown_tab();
    bool redraw = dirty_ || kind != last_kind_ || tab != last_tab_ || (panel_sides_ != 0) != last_panel_tab_;
    v.kind = kind;
    v.tab = tab;
    v.aim = aim_;   // (OPTIONS' "controls" button is lit by them; the CONTROLS page shows them)
    v.panel_tab = panel_sides_ != 0;
    v.note.clear();
    v.notice = notice_;
    v.choice = choice_;
    v.lines.clear();
    v.osk_keys.clear();
    v.items.clear();
    switch (kind) {
    case BottomView::kMap: {
        v.map_scale = map_scale_;
        if (gs_.in_game)
            v.items = item_rows_;
            v.places = place_rows_;
            v.place_walking = place_walking_;
        v.map_ms = map_ms_;
        const uint64_t state = gs_.in_game ? automap_state(map_scale_) : 0;
        if (!gs_.in_game) {
            v.map.clear();
            v.note = "The map shows here in the game.";
        } else if (state && (state != last_map_state_ || redraw || map_scale_ != last_scale_ || v.map.empty())) {
            // The player moved a pixel (at this size), new units, or the
            // screen was taken away: the map again, around the player.
            v.map.assign((size_t)kW * kAreaH, 0);
            if (automap_draw(v.map.data(), kW, kAreaH, map_scale_)) {
                last_map_state_ = state;
                last_scale_ = map_scale_;
                redraw = true;
            } else {
                v.map.clear();
            }
        }
        if (gs_.in_game && v.map.empty())
            v.note = "Drawing the map...";
        break;
    }
    case BottomView::kHelp:
        break;   // nothing changes: drawn when shown
    case BottomView::kKeys: {
        uint32_t lit = 0;
        if (grip_ == Grip::Key && key_ >= 0)
            lit |= 1u << key_;
        for (int i = 0; i < kKeyCount; i++)
            if (kKeys[i].latch && alt_latched_)
                lit |= 1u << i;
        redraw |= lit != last_keys_;
        v.keys_lit = last_keys_ = lit;
        break;
    }
    case BottomView::kViewport:
        v.vx = vx_;
        v.vy = vy_;
        v.scroll_h = scroll_h_;
        if (tip_focus()) {
            // The box with a margin, as wide as the screen: enlarged at most twice, made smaller
            // at most by half. Not as high as the screen at that size: in its middle. Higher: its
            // top for a while, down to its foot, that for a while, and up again.
            const int w = tip_.x1 - tip_.x0 + 2 * kTipMargin, h = tip_.y1 - tip_.y0 + 2 * kTipMargin;
            v.tip_scale = clampi(kW * 256 / w, 128, 512);
            v.tip_step = 256 * 256 / v.tip_scale;
            const int shown_w = kW * v.tip_step, shown_h = kAreaH * v.tip_step;   // of the frame, 1/256 pixel
            v.tip_x = (tip_.x0 - kTipMargin) * 256 - (shown_w - w * 256) / 2;
            v.tip_y = (tip_.y0 - kTipMargin) * 256 - (shown_h - h * 256) / 2;
            if (h * 256 > shown_h) {
                const int range = h * 256 - shown_h;   // 1/256 pixel of the frame
                const uint64_t move_ms = (uint64_t)range * 1000 / (256 * kTipPanPxS) + 1;
                const uint64_t t = (now_ms - tip_since_ms_) % (2 * (kTipHoldMs + move_ms));
                const uint64_t down = t < kTipHoldMs ? 0 : t < kTipHoldMs + move_ms ? t - kTipHoldMs : move_ms;
                const uint64_t back = t < 2 * kTipHoldMs + move_ms ? 0 : t - (2 * kTipHoldMs + move_ms);
                const int at = (int)((uint64_t)range * (down - back) / move_ms);
                v.tip_y = (tip_.y0 - kTipMargin) * 256 + at;
                v.tip_pan = at;
                v.tip_pans = range;
            }
            redraw = true;
        }
        // The frame changes all the time: every other present is enough.
        redraw |= vx_ != last_vx_ || vy_ != last_vy_ || (presents_ & 1) == 0;
        last_vx_ = vx_;
        last_vy_ = vy_;
        break;
    case BottomView::kInfo:
    case BottomView::kKeyboard: {
        v.lines = stats_;
        if (kind == BottomView::kInfo) {
            // The newest messages under the statistics, as many as fit
            // above the report button.
            v.report = report_;
            v.profiling = profiling_;
            v.checklist = checklist_;
            v.prof_page = prof_page_;
            v.profile = profile_;
            v.trace_writes = trace_writes_;
            v.options = options_;
            v.port = port_;
            v.gameplay = options_ && gameplay_;
            v.play_page = play_page_;
            v.play = play_;
            v.opt_page = opt_page_;
            v.stereo_mode = stereo_mode_;
            v.stereo_max = stereo_max_;
            v.port_note_bit = port_note_bit_;
            std::memcpy(v.port_note, port_note_, sizeof v.port_note);
            v.play_numbers = play_numbers_;
            const int rows = (kAreaH - kMapBtnH) / 8 - (int)stats_.size();
            const uint32_t n = log_head_ < (uint32_t)kLogLines ? log_head_ : (uint32_t)kLogLines;
            const uint32_t show = rows > 0 ? ((uint32_t)rows < n ? (uint32_t)rows : n) : 0;
            for (uint32_t i = log_head_ - show; i < log_head_; i++)
                v.lines.push_back({log_[i % kLogLines], rgb(200, 200, 200)});
            // New messages: at most four redraws a second.
            if (log_head_ != last_log_head_ && now_ms - log_drawn_ms_ >= 250) {
                redraw = true;
                last_log_head_ = log_head_;
                log_drawn_ms_ = now_ms;
            }
        } else {
            v.osk_title = osk_->title();
            v.osk_keys = osk_->keys();
            redraw |= osk_->dirty();
        }
        break;
    }
    case BottomView::kAim:
        v.aim_faq = aim_faq_;
        v.aim_page = aim_page_;
        v.aim_faq_top = aim_faq_top_;
        redraw |= aim_faq_top_ != last_aim_faq_top_;
        last_aim_faq_top_ = aim_faq_top_;
        break;
    case BottomView::kVideo:
        // Redrawn as the time shown changes: once a second.
        v.video_title = video_title_;
        v.video_s = video_s_;
        v.video_length_s = video_length_s_;
        redraw |= video_s_ != last_video_s_;
        last_video_s_ = video_s_;
        break;
    case BottomView::kNone:
        break;
    }
    last_kind_ = kind;
    last_tab_ = tab;
    last_panel_tab_ = panel_sides_ != 0;
    dirty_ = false;
    return redraw;
}

// ---- drawing ----------------------------------------------------------------------

namespace {

struct Canvas {
    uint16_t *fb;
    const uint8_t *font;
    void px(int x, int y, uint16_t c) const
    {
        if (x >= 0 && x < kW && y >= 0 && y < SecondScreen::kHeight)
            fb[x * 240 + (239 - y)] = c;
    }
    void fill(int x, int y, int w, int h, uint16_t c) const
    {
        const int x0 = clampi(x, 0, kW), x1 = clampi(x + w, 0, kW);
        const int y0 = clampi(y, 0, SecondScreen::kHeight), y1 = clampi(y + h, 0, SecondScreen::kHeight);
        for (int i = x0; i < x1; i++) {
            uint16_t *col = fb + i * 240 + (239 - y0);
            for (int j = y0; j < y1; j++)
                *col-- = c;
        }
    }
    void text(int x, int y, const char *s, uint16_t c) const
    {
        for (; *s; s++, x += 8) {
            const uint8_t *g = font + (uint8_t)*s * 8;
            for (int r = 0; r < 8; r++)
                for (int b = 0; b < 8; b++)
                    if (g[r] & (0x80 >> b))
                        px(x + b, y + r, c);
        }
    }
    void centred(int x, int y, int w, const char *s, uint16_t c) const
    {
        text(x + (w - 8 * (int)std::strlen(s)) / 2, y, s, c);
    }
};

const uint16_t kBg = 0, kBarBg = rgb(40, 36, 30), kBarText = rgb(170, 160, 140), kGold = rgb(199, 179, 119);
const uint16_t kKeyBg = rgb(58, 52, 44), kKeyLit = rgb(199, 179, 119), kHint = rgb(130, 120, 100);

void draw_bar(const Canvas &cv, const BottomView &v)
{
    static const char *const kNames[] = {"MAP", "KEYS", "ZOOM", "INFO", "PANEL"};
    const int n = v.panel_tab ? 5 : 4, w = kW / n;
    cv.fill(0, 0, kW, kBarH, kBarBg);
    for (int i = 0; i < n; i++) {
        const bool on = (int)v.tab == i;
        const int x = i * w;
        if (on)
            cv.fill(x + 1, 1, w - 2, kBarH - 3, kGold);
        const char *name = i == 0 && v.kind == BottomView::kHelp ? "HELP" : kNames[i];
        cv.centred(x, 5, w, name, on ? kBg : kBarText);
        if (i)
            cv.fill(x, 3, 1, kBarH - 7, kHint);
    }
    cv.fill(0, kBarH - 1, kW, 1, kHint);
}

// A button in the strip under the map.
void draw_map_button(const Canvas &cv, int x, int w, const char *label, int y = SecondScreen::kMapBtnY)
{
    const int h = SecondScreen::kMapBtnH;
    cv.fill(x + 1, y + 1, w - 2, h - 2, kBarBg);
    cv.fill(x + 1, y, w - 2, 1, kHint);
    cv.centred(x, y + 4, w, label, kBarText);
}

}  // namespace

void draw_bottom(uint16_t *fb, const BottomView &v, const uint8_t *frame, int fw, int fh, const uint16_t *pal565,
                 const uint8_t *font)
{
    const Canvas cv{fb, font};
    if (v.kind == BottomView::kNone)
        return;
    if (v.kind == BottomView::kKeyboard) {
        cv.fill(0, 0, kW, SecondScreen::kHeight, kBg);
        for (size_t i = 0; i < v.lines.size() && i < 12; i++)
            cv.text(0, (int)i * 8, v.lines[i].text.c_str(), v.lines[i].color);
        const int y0 = SecondScreen::kOskY;
        const uint16_t key = rgb(200, 200, 200), down = rgb(80, 80, 80);
        cv.text(0, y0 + 2, v.osk_title.c_str(), rgb(255, 255, 255));
        for (const Osk::KeyView &k : v.osk_keys) {
            cv.fill(k.x, y0 + k.y, k.w, k.h, k.pressed ? down : key);
            cv.text(k.x + (k.w - 8 * (int)k.label.size()) / 2, y0 + k.y + (k.h - 8) / 2, k.label.c_str(),
                    k.pressed ? rgb(255, 255, 255) : 0);
        }
        return;
    }
    if (v.kind == BottomView::kVideo) {
        // The whole screen: no tabs to tap while the touch screen skips.
        const int h = 112, y = (SecondScreen::kHeight - h) / 2, bx = 40, bw = kW - 2 * bx;
        cv.fill(0, 0, kW, SecondScreen::kHeight, kBg);
        cv.fill(0, y, kW, h, kBarBg);
        cv.fill(0, y, kW, 1, kHint);
        cv.fill(0, y + h - 1, kW, 1, kHint);
        cv.centred(0, y + 14, kW, "CINEMATIC", kHint);
        cv.centred(0, y + 30, kW, v.video_title.c_str(), kGold);
        const uint32_t len = v.video_length_s, at = std::min(v.video_s, len);
        cv.fill(bx, y + 52, bw, 6, kBg);
        if (len)
            cv.fill(bx, y + 52, (int)(bw * at / len), 6, kGold);
        char time[32];
        std::snprintf(time, sizeof time, "%u:%02u / %u:%02u", (unsigned)(at / 60), (unsigned)(at % 60),
                      (unsigned)(len / 60), (unsigned)(len % 60));
        cv.centred(0, y + 66, kW, time, kBarText);
        cv.centred(0, y + 90, kW, "A, B, Start or a tap: skip", kHint);
        return;
    }
    draw_bar(cv, v);
    switch (v.kind) {
    case BottomView::kMap:
        if (v.map.empty()) {
            cv.fill(0, kBarH, kW, kAreaH, kBg);
            cv.centred(0, kBarH + kAreaH / 2 - 4, kW, v.note.c_str(), kBarText);
            draw_map_button(cv, SecondScreen::kHelpBtnX, SecondScreen::kHelpBtnW, "?");
            break;
        }
        for (int x = 0; x < kW; x++) {
            uint16_t *col = fb + x * 240 + (239 - kBarH);
            const uint8_t *src = v.map.data() + x;
            for (int y = 0; y < kAreaH; y++, src += kW)
                *col-- = *src ? pal565[*src] : kBg;
        }
        {
            // The buttons: size and the units' refresh.
            char ms[16];
            if (v.map_ms < 1000)
                std::snprintf(ms, sizeof ms, "mark .%us", (unsigned)(v.map_ms % 100 ? v.map_ms / 10 : v.map_ms / 100));
            else
                std::snprintf(ms, sizeof ms, "mark %us", (unsigned)(v.map_ms / 1000));
            draw_map_button(cv, SecondScreen::kMsBtnX, SecondScreen::kMsBtnW, ms);
            draw_map_button(cv, SecondScreen::kScaleBtnX, SecondScreen::kScaleBtnW, v.map_scale == 1 ? "x1" : "x1/2");
            draw_map_button(cv, SecondScreen::kHelpBtnX, SecondScreen::kHelpBtnW, "?");
        }
        // The places to walk to (issue #208): a row each over the map's left edge; the one the hero
        // is walking to is lit, and a tap on it stops him.
        for (size_t i = 0; i < v.places.size(); i++) {
            const int x = SecondScreen::kPlaceRowX, w = SecondScreen::kPlaceRowW, h = SecondScreen::kPlaceRowH;
            const int y = SecondScreen::kPlaceRowY + (int)i * h;
            const bool on = (int)i == v.place_walking;
            cv.fill(x, y, w, h - 2, on ? kGold : kKeyBg);
            cv.text(x + 4, y + 5, v.places[i].c_str(), on ? kBg : rgb(230, 220, 200));
        }
        if (!v.items.empty()) {
            // The item pickup helper's list (issue #174): a row an item,
            // nearest first, the name in its quality's colour, the
            // distance in steps; the chosen one framed. And "pick nearest".
            const int x = SecondScreen::kItemRowX, w = SecondScreen::kItemRowW, h = SecondScreen::kItemRowH;
            for (size_t i = 0; i < v.items.size(); i++) {
                const BottomView::ItemRow &r = v.items[i];
                const int y = SecondScreen::kItemRowY + (int)i * h;
                const uint16_t ink = r.grey           ? rgb(120, 120, 120)
                                     : r.quality == 4 ? rgb(110, 110, 255)
                                     : r.quality == 5 ? rgb(0, 200, 0)
                                     : r.quality == 6 ? rgb(255, 255, 100)
                                     : r.quality == 7 ? kGold
                                     : r.quality == 8 ? rgb(255, 168, 0)
                                                      : rgb(230, 230, 230);
                cv.fill(x, y, w, h - 1, r.chosen ? kGold : kHint);
                cv.fill(x + 1, y + 1, w - 2, h - 3, kKeyBg);
                cv.fill(x + 3, y + 3, 3, h - 7, ink);
                char steps[8];
                std::snprintf(steps, sizeof steps, "%d", r.steps);
                // 19 characters of the name beside a distance of one digit,
                // 18 of two; a longer name goes on at a space on a second line.
                const size_t fit = (size_t)(w - 20 - 8 * (int)std::strlen(steps)) / 8;
                std::string first = r.name, second;
                if (first.size() > fit) {
                    size_t cut = first.rfind(' ', fit);
                    if (cut == std::string::npos || cut == 0)
                        cut = fit;
                    second = first.substr(first[cut] == ' ' ? cut + 1 : cut, (size_t)(w - 16) / 8);
                    first.resize(cut);
                }
                cv.text(x + 10, y + (second.empty() ? 8 : 3), first.c_str(), ink);
                if (!second.empty())
                    cv.text(x + 10, y + 12, second.c_str(), ink);
                cv.text(x + w - 6 - 8 * (int)std::strlen(steps), y + 8, steps, kHint);
            }
            draw_map_button(cv, SecondScreen::kNearBtnX, SecondScreen::kNearBtnW, "pick nearest");
        }
        break;
    case BottomView::kHelp: {
        cv.fill(0, kBarH, kW, kAreaH, kBg);
        const std::vector<HelpRow> rows = help_rows(pad_effective(v.aim));   // the mapping in force (issue #208)
        for (int i = 0; i < (int)rows.size(); i++) {
            const int y = kBarH + 4 + i * kHelpRowH;
            cv.text(4, y, rows[i].keys.c_str(), kGold);
            cv.text(4 + 12 * 8, y, rows[i].action.c_str(), rgb(230, 220, 200));
        }
        draw_map_button(cv, SecondScreen::kHelpBtnX, SecondScreen::kHelpBtnW, "MAP");
        break;
    }
    case BottomView::kKeys:
        cv.fill(0, kBarH, kW, kAreaH, kBg);
        for (int i = 0; i < SecondScreen::kKeyCount; i++) {
            const int x = (i % kKeyCols) * kKeyW, y = kBarH + 1 + (i / kKeyCols) * kKeyH;
            const bool lit = (v.keys_lit >> i) & 1;
            cv.fill(x + 2, y + 2, kKeyW - 4, kKeyH - 4, lit ? kKeyLit : kKeyBg);
            cv.centred(x, y + 11, kKeyW, kKeys[i].label, lit ? kBg : rgb(230, 220, 200));
            cv.centred(x, y + 25, kKeyW, kKeys[i].hint, lit ? kBg : kHint);
        }
        break;
    case BottomView::kViewport: {
        if (!frame || fw < kW || fh < kAreaH) {
            cv.fill(0, kBarH, kW, kAreaH, kBg);
            break;
        }
        if (v.tip_scale) {
            // An item's description, scaled: each screen pixel from the four of the frame about
            // its place (the letters stay letters at a size that is no whole number of times
            // theirs); off the frame, black.
            auto mix = [](uint32_t a, uint32_t b, uint32_t f) {   // 565, f of 32 parts b
                a = (a | a << 16) & 0x07E0F81F;
                b = (b | b << 16) & 0x07E0F81F;
                const uint32_t m = (a + (((b - a) * f) >> 5)) & 0x07E0F81F;
                return (uint16_t)(m | m >> 16);
            };
            auto at = [&](int x, int y) -> uint32_t {
                return x < 0 || y < 0 || x >= fw || y >= fh ? 0u : pal565[frame[(size_t)y * fw + x]];
            };
            for (int x = 0; x < kW; x++) {
                uint16_t *col = fb + x * 240 + (239 - kBarH);
                const int sx = v.tip_x + x * v.tip_step, x0 = sx >> 8;
                const uint32_t fx = (uint32_t)(sx & 255) >> 3;
                int sy = v.tip_y;
                for (int y = 0; y < kAreaH; y++, sy += v.tip_step) {
                    const int y0 = sy >> 8;
                    const uint32_t fy = (uint32_t)(sy & 255) >> 3;
                    const uint16_t top = mix(at(x0, y0), at(x0 + 1, y0), fx), low = mix(at(x0, y0 + 1), at(x0 + 1, y0 + 1), fx);
                    *col-- = mix(top, low, fy);
                }
            }
            if (v.tip_pans > 0) {
                // Where the view is in the box: a thin bar on the right.
                const int shown = kAreaH * v.tip_step, all = shown + v.tip_pans;
                const int h = (int)((int64_t)kAreaH * shown / all), y = kBarH + (int)((int64_t)kAreaH * v.tip_pan / all);
                cv.fill(kW - 3, kBarH, 3, kAreaH, kBarBg);
                cv.fill(kW - 3, y, 3, h, kGold);
            }
            break;
        }
        const int vx = clampi(v.vx, 0, fw - kW), vy = clampi(v.vy, 0, fh - kAreaH);
        for (int x = 0; x < kW; x++) {
            uint16_t *col = fb + x * 240 + (239 - kBarH);
            const uint8_t *src = frame + (size_t)vy * fw + vx + x;
            for (int y = 0; y < kAreaH; y++, src += fw)
                *col-- = pal565[*src];
        }
        if (v.scroll_h > kAreaH) {
            // Where the view is in the panel: a thin bar on the right.
            const int h = kAreaH * kAreaH / v.scroll_h, y = kBarH + vy * kAreaH / v.scroll_h;
            cv.fill(kW - 3, kBarH, 3, kAreaH, kBarBg);
            cv.fill(kW - 3, y, 3, h, kGold);
        }
        break;
    }
    case BottomView::kAim: {
        cv.fill(0, kBarH, kW, kAreaH, kBg);
        const uint16_t ink = rgb(230, 220, 200);
        if (v.aim_faq) {
            // The FAQ: headings (no small letters) in gold; a thin bar on the
            // right shows where the page is.
            for (int i = 0; i < SecondScreen::kAimFaqRows && v.aim_faq_top + i < kAimFaqLines; i++) {
                const char *line = kAimFaq[v.aim_faq_top + i];
                bool heading = *line != 0;
                for (const char *c = line; *c; c++)
                    heading &= !(*c >= 'a' && *c <= 'z');
                cv.text(4, SecondScreen::kAimFaqY + i * SecondScreen::kAimFaqRowH, line, heading ? kGold : ink);
            }
            if (kAimFaqLines > SecondScreen::kAimFaqRows) {
                const int area = SecondScreen::kMapBtnY - kBarH;
                const int h = area * SecondScreen::kAimFaqRows / kAimFaqLines;
                const int y = kBarH + area * v.aim_faq_top / kAimFaqLines;
                cv.fill(kW - 3, kBarH, 3, area, kBarBg);
                cv.fill(kW - 3, y, 3, h, kGold);
            }
        } else {
            // SETTINGS: a row each, "label   - value +".
            for (int at = 0; at < kAimPageRows; at++) {
                const int row = aim_setting_row_at(v.aim_page, at);
                if (row < 0)
                    continue;
                const int y = SecondScreen::kAimRowY + at * SecondScreen::kAimRowH;
                // The rows that hang on "Pad controls": set in a little, and dim while it is off.
                const bool hangs = aim_setting_needs_pad(row), dim = hangs && !v.aim.pad;
                cv.text(hangs ? 12 : 4, y + 4, aim_setting_label(row), dim ? kHint : row == kAimPadRow ? kGold : ink);
                cv.fill(SecondScreen::kAimMinusX + 2, y + 1, SecondScreen::kAimButtonW - 4,
                        SecondScreen::kAimRowH - 2, kKeyBg);
                cv.centred(SecondScreen::kAimMinusX, y + 4, SecondScreen::kAimButtonW, "-", ink);
                cv.centred(SecondScreen::kAimValueX, y + 4, SecondScreen::kAimPlusX - SecondScreen::kAimValueX,
                           aim_setting_value(v.aim, row).c_str(), dim ? kHint : kGold);
                cv.fill(SecondScreen::kAimPlusX + 2, y + 1, SecondScreen::kAimButtonW - 4,
                        SecondScreen::kAimRowH - 2, kKeyBg);
                cv.centred(SecondScreen::kAimPlusX, y + 4, SecondScreen::kAimButtonW, "+", ink);
            }
        }
        // The pages' buttons: the one shown is lit.
        const int y = SecondScreen::kMapBtnY, w = SecondScreen::kAimBtnW;
        const struct { int x; const char *label; bool on; } pages[] = {
            {SecondScreen::kAimSettingsBtnX, v.aim_faq ? "controls" : v.aim_page == 2 ? "more 3/3" : v.aim_page ? "more 2/3" : "more 1/3", false}, {SecondScreen::kAimFaqBtnX, "FAQ", v.aim_faq},
            {SecondScreen::kAimBackBtnX, "back", false}};
        for (const auto &page : pages) {
            if (page.on) {
                cv.fill(page.x + 1, y + 1, w - 2, SecondScreen::kMapBtnH - 2, kGold);
                cv.centred(page.x, y + 4, w, page.label, kBg);
            } else {
                draw_map_button(cv, page.x, w, page.label);
            }
        }
        break;
    }
    case BottomView::kInfo:
        cv.fill(0, kBarH, kW, kAreaH, kBg);
        if (v.checklist) {
            // The profiler run's options: a box, its name, and under it what
            // it writes and costs; greyed while the run is on.
            cv.text(4, kBarH + 6, v.profiling ? "PROFILER RUN: on, until stopped" : "PROFILER RUN: tap what to measure",
                    kGold);
            for (int i = v.prof_page * SecondScreen::kProfPageRows;
                 i < kProfileOptionCount && i < (v.prof_page + 1) * SecondScreen::kProfPageRows; i++) {
                const ProfileOptionInfo &o = kProfileOptions[i];
                const int y = SecondScreen::kProfRowY + (i % SecondScreen::kProfPageRows) * SecondScreen::kProfRowH + 3;
                const bool ticked = (v.profile & o.bit) != 0;
                const uint16_t ink = v.profiling ? kHint : rgb(230, 220, 200);
                cv.fill(8, y, 14, 14, ink);
                cv.fill(10, y + 2, 10, 10, ticked ? (v.profiling ? kHint : kGold) : kBg);
                cv.text(32, y + 3, o.label, ink);
                cv.text(32, y + 15, o.note, kHint);
            }
            {
                // How the traces are written: no box, a tap steps it on;
                // never greyed, it changes during a run too.
                const TraceWritesInfo &w = trace_writes_info(v.trace_writes);
                const int y = SecondScreen::kProfRowY + SecondScreen::kProfPageRows * SecondScreen::kProfRowH + 3;
                cv.text(32, y + 3, w.label, w.mode == TraceWrites::Buffered ? rgb(230, 220, 200) : kGold);
                cv.text(32, y + 15, w.note, kHint);
            }
        } else if (v.gameplay) {
            // The gameplay options (play_options.h), in OPTIONS' form: all
            // off is the vanilla game.
            cv.text(4, kBarH + 6, "GAMEPLAY: off, the game as it was made", kGold);
            for (int i = v.play_page * SecondScreen::kPlayPageRows;
                 i < SecondScreen::kPlayRowCount && i < (v.play_page + 1) * SecondScreen::kPlayPageRows; i++) {
                const int y = SecondScreen::kOptRowY + (i - v.play_page * SecondScreen::kPlayPageRows) * SecondScreen::kOptRowH + 3;
                if (i >= kPlayOptionCount) {   // a number: its value where a tick's box is
                    const PlayNumberInfo &n = kPlayNumbers[i - kPlayOptionCount];
                    const uint8_t value = v.play_numbers.v[i - kPlayOptionCount];
                    char text[8];
                    std::snprintf(text, sizeof text, "%d", value);
                    // Its row must be on (play_options.h's needs): greyed, and the note says which.
                    const bool idle = n.needs && !(v.play & n.needs);
                    char needs[48];
                    std::snprintf(needs, sizeof needs, "needs: %s", play_label(n.needs));
                    cv.centred(2, y + 3, 28, text, idle ? kHint : value != n.values[0] ? kGold : rgb(230, 220, 200));
                    cv.text(32, y + 3, n.label, idle ? kHint : rgb(230, 220, 200));
                    cv.text(32, y + 15, idle ? needs : n.note, kHint);
                    continue;
                }
                const PlayOptionInfo &o = kPlayOptions[i];
                const bool idle = o.needs && !(v.play & o.needs);
                const uint16_t ink = idle ? kHint : rgb(230, 220, 200);
                char needs[48];
                std::snprintf(needs, sizeof needs, "needs: %s", play_label(o.needs));
                cv.fill(8, y, 14, 14, ink);
                cv.fill(10, y + 2, 10, 10, (v.play & o.bit) ? (idle ? kHint : kGold) : kBg);
                cv.text(32, y + 3, o.label, ink);
                cv.text(32, y + 15, idle ? needs : o.note, kHint);
            }
        } else if (v.options) {
            // The port's options: a box, its name, and under it what it
            // does; never greyed (a profiler run can compare them).
            cv.text(4, kBarH + 6, "OPTIONS: tap one to switch it, at once", kGold);
            for (int row = v.opt_page * SecondScreen::kOptPageRows;
                 row < SecondScreen::kOptRowCount && row < (v.opt_page + 1) * SecondScreen::kOptPageRows; row++) {
                const int at = row - v.opt_page * SecondScreen::kOptPageRows;
                const int y = SecondScreen::kOptRowY + at * SecondScreen::kOptRowH + 3;
                const uint16_t ink = rgb(230, 220, 200);
                const int i = SecondScreen::opt_item(row);
                if (i < 0) {
                    // The 3D experiment's two rows (stereo.h), the top screen's row's own: a line down
                    // from its box and across to each, no box; grey unless that row is at 3D.
                    const int k = -1 - i;
                    const bool on = (v.port & kPortStereo) != 0;
                    const uint16_t line = on ? rgb(120, 170, 230) : kHint;
                    const int from = at == 0 ? y - 3 : k == 0 ? y - 12 : y - 18;
                    cv.fill(14, from, 2, y + 8 - from, line);
                    cv.fill(14, y + 6, 12, 2, line);
                    char label[48];
                    if (k == 0)
                        std::snprintf(label, sizeof label, "3D depth: %d, %s", v.stereo_mode,
                                      kStereoModeNames[v.stereo_mode < kStereoModeCount ? v.stereo_mode : 0]);
                    else
                        std::snprintf(label, sizeof label, "3D at most: %d pixels apart", v.stereo_max);
                    cv.text(32, y + 3, label, on ? ink : kHint);
                    cv.text(32, y + 15,
                            !on ? "needs: the top screen at 3D"
                                : k == 0 ? "tap: next of five (2, 3: cut-outs)" : "tap: 4, 8, 12 (slider at its top)",
                            kHint);
                    continue;
                }
                const PortOptionInfo &o = kPortOptions[i];
                cv.fill(8, y, 14, 14, ink);
                const bool alt = (v.port & o.alt) != 0;   // the row's second state: a box of another colour
                cv.fill(10, y + 2, 10, 10, (v.port & o.bit) ? kGold : alt ? rgb(120, 170, 230) : kBg);
                cv.text(32, y + 3, o.label, ink);
                // (A note of the app's for now: where the bot port listens.)
                const bool said = o.bit == v.port_note_bit && v.port_note[0];
                cv.text(32, y + 15, said ? v.port_note : alt ? o.alt_note : o.note, said ? kGold : kHint);
            }
        } else {
            for (size_t i = 0; i < v.lines.size() && (int)i < (kAreaH - SecondScreen::kMapBtnH) / 8; i++)
                cv.text(0, kBarH + 1 + (int)i * 8, v.lines[i].text.c_str(), v.lines[i].color);
        }
        if (v.checklist || v.options) {
            if (v.options && !v.gameplay) {
                // OPTIONS' four buttons: GAMEPLAY, CONTROLS, its next page, back. All drawn alike: a
                // button lit for "something on its page is on" read as the page being chosen.
                const int w = SecondScreen::kOptBtnW;
                draw_map_button(cv, SecondScreen::kOptBtnX0, w, "gameplay");
                draw_map_button(cv, SecondScreen::kOptBtnX0 + SecondScreen::kOptBtnStep, w, "controls");
                char more[24];
                std::snprintf(more, sizeof more, "more %d/%d", v.opt_page + 1, SecondScreen::kOptPages);   // (78 pixels: nine letters)
                draw_map_button(cv, SecondScreen::kOptBtnX0 + 2 * SecondScreen::kOptBtnStep, w, more);
                draw_map_button(cv, SecondScreen::kOptBtnX0 + 3 * SecondScreen::kOptBtnStep, w, "back");
            } else if (v.checklist) {
                char more[24];
                std::snprintf(more, sizeof more, "more %d/%d", v.prof_page + 1, SecondScreen::kProfPages);
                draw_map_button(cv, SecondScreen::kInfoBtnX1, SecondScreen::kInfoBtnW, more);
                draw_map_button(cv, SecondScreen::kInfoBtnX2, SecondScreen::kInfoBtnW, "back to INFO");
            } else {
                draw_map_button(cv, SecondScreen::kReportBtnX, SecondScreen::kReportBtnW,
                                v.gameplay ? "back to OPTIONS" : "back to INFO");
            }
            if (v.gameplay && SecondScreen::kPlayPages > 1) {
                char more[24];
                std::snprintf(more, sizeof more, "more (%d/%d)", v.play_page + 1, SecondScreen::kPlayPages);
                draw_map_button(cv, SecondScreen::kProfBtnX, SecondScreen::kProfBtnW, more);
            }
            if (v.checklist && v.profiling) {
                const int x = SecondScreen::kInfoBtnX0, w = SecondScreen::kInfoBtnW, y = SecondScreen::kMapBtnY;
                cv.fill(x + 1, y + 1, w - 2, SecondScreen::kMapBtnH - 2, kGold);
                cv.centred(x, y + 4, w, "stop the run", kBg);
            } else if (v.checklist) {
                draw_map_button(cv, SecondScreen::kInfoBtnX0, SecondScreen::kInfoBtnW,
                                v.profile ? "start the run" : "nothing ticked");
            }
        } else {
            // INFO's own page: the profiler run, OPTIONS, the report; a lit
            // button is one that is on.
            const int w = SecondScreen::kInfoBtnW, y = SecondScreen::kMapBtnY;
            auto lit = [&](int x, const char *label) {
                cv.fill(x + 1, y + 1, w - 2, SecondScreen::kMapBtnH - 2, kGold);
                cv.centred(x, y + 4, w, label, kBg);
            };
            if (v.profiling)
                lit(SecondScreen::kInfoBtnX0, "profiling");
            else
                draw_map_button(cv, SecondScreen::kInfoBtnX0, w, "profiler run");
            draw_map_button(cv, SecondScreen::kInfoBtnX1, w, "options");
            if (v.report)
                lit(SecondScreen::kInfoBtnX2, "will report");
            else
                draw_map_button(cv, SecondScreen::kInfoBtnX2, w, "report");
        }
        break;
    default:
        break;
    }
    if (!v.notice.empty() && v.kind != BottomView::kKeyboard && v.kind != BottomView::kVideo) {
        // A notice: a framed box in the middle, over the view.
        const int h = (int)v.notice.size() * 10 + 22, y = kBarH + (kAreaH - h) / 2;
        cv.fill(4, y, kW - 8, h, kGold);
        cv.fill(5, y + 1, kW - 10, h - 2, kBg);
        for (size_t i = 0; i < v.notice.size(); i++)
            cv.text(8, y + 6 + (int)i * 10, v.notice[i].substr(0, 38).c_str(), i == 0 ? kGold : rgb(230, 220, 200));
        cv.centred(0, y + h - 12, kW, "(touch to close)", kHint);
    }
    if (v.choice.size() > 1 && v.kind != BottomView::kKeyboard && v.kind != BottomView::kVideo) {
        // A choice: a framed box, its title, a row to touch for each.
        const int rows = (int)v.choice.size() - 1, y = SecondScreen::choice_y(rows);
        const int h = SecondScreen::kChoiceTop + rows * SecondScreen::kChoiceRowH + 16;
        cv.fill(4, y, kW - 8, h, kGold);
        cv.fill(5, y + 1, kW - 10, h - 2, kBg);
        cv.text(8, y + 6, v.choice[0].substr(0, 38).c_str(), kGold);
        for (int i = 0; i < rows; i++) {
            const int ry = y + SecondScreen::kChoiceTop + i * SecondScreen::kChoiceRowH;
            cv.fill(8, ry, kW - 16, SecondScreen::kChoiceRowH - 2, rgb(52, 44, 36));
            cv.text(12, ry + 6, v.choice[i + 1].substr(0, 36).c_str(), rgb(230, 220, 200));
        }
        cv.centred(0, y + h - 12, kW, "(touch a game; elsewhere: none)", kHint);
    }
}

void draw_suspending(uint16_t *fb, const uint8_t *font)
{
    const Canvas cv{fb, font};
    const int h = 64, y = (SecondScreen::kHeight - h) / 2;
    cv.fill(0, 0, kW, SecondScreen::kHeight, kBg);
    cv.fill(0, y, kW, h, kBarBg);
    cv.fill(0, y, kW, 1, kHint);
    cv.fill(0, y + h - 1, kW, 1, kHint);
    cv.centred(0, y + 18, kW, "Suspending...", kGold);
    cv.centred(0, y + 38, kW, "The HOME menu opens in a few seconds.", kBarText);
}

}  // namespace game
