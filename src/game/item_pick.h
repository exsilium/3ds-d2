// The item pickup helper (issue #174, gameplay options: play_options.h's
// kPlayItemButtons and kPlayItemList, off unless asked for).
//
// With many items on the ground the cursor lands on a neighbour's label.
// The helper picks by item. Its list is the items on the ground near the
// player, nearest first, each with the name the game gives it
// (0x48c060, the client's builder) and its quality's colour; it is made in
// the server frame's native (gold_pickup.cpp's, five times a second) and
// read by the app.
//
// A pick goes through the game's own search for the unit under the cursor
// (0x467b40, each frame): while one item is armed, the search's filter
// (0x466870, d2_native.cpp's native) answers 0 for every other unit, the
// cursor is put on the item's place on the ground, and a left click follows
// a few frames later. The game then finds that item alone under the cursor,
// shows its label as it does any hovered item's, and on the click walks the
// player there and picks it up. Nothing of the game's is called for the
// pick.
//
// Alt is not down for it. With Alt (show items) held the game takes a click
// on an item's place for one on the ground (seen in the lane: the player
// walks there and the item stays), so while an item is chosen with Y held
// the helper lets Alt go: every label shows while Y alone is held, the
// chosen item's alone once the D-pad has chosen one.
#ifndef D2_GAME_ITEM_PICK_H
#define D2_GAME_ITEM_PICK_H

#include "game/controls.h"
#include "game/d2_state.h"
#include "runtime/cpu.h"

#include <cstdint>
#include <string>
#include <vector>

namespace game {

struct GroundItem {
    uint32_t unit = 0, id = 0;   // the client's unit
    int wx = 0, wy = 0;          // its place, subtiles
    float distance = 0;          // from the player, subtiles, at the scan
    uint8_t quality = 2;         // the game's: 2 normal, 4 magic, 5 set, 6 rare, 7 unique, 8 crafted
    bool grey = false;           // ethereal or socketed, of a plain quality
    bool gold = false;
    std::string name;            // one line, ASCII
};

// The scan: from the server frame's native (gold_pickup.cpp) with its
// game, when the helper is on. Each item is checked with the server (the
// client's lists keep one that was picked up); names are asked of the
// game, a few a scan, and kept.
// game 0: a network game's scan, from the client's own frame (automap.cpp's pass), with no server to
// check with (issue #178).
void item_scan(d2rt::Cpu &c, uint32_t game);
void set_item_scan(bool on);
// The list as last scanned, nearest first (at most kGroundItems).
constexpr int kGroundItems = 8;
std::vector<GroundItem> ground_items();
// The one unit the cursor's search may find, or 0 (d2_native.cpp).
uint32_t item_pick_only();
// The heartbeat's line: picks asked for since the last, how many of the
// items then left the ground, and how many were still there six seconds on.
std::vector<std::string> item_pick_lines();

// The helper's choice and its picks, a step each poll of the pad.
class ItemPicker {
public:
    void set_options(bool buttons, bool list) { buttons_ = buttons, list_ = list; }
    // The game's frame: the helper works at 640x480 alone.
    void set_frame(int width, int height) { frame_w_ = width, frame_h_ = height; }
    bool buttons() const { return buttons_; }
    bool list() const { return list_; }
    // After Controls::update. request: Controls' (Y held: left, right, B).
    void step(Controls &controls, const GameState &state, uint64_t now_ms);
    // The list's rows (the bottom screen), and which is chosen (-1: none).
    std::vector<GroundItem> rows() const { return rows_; }
    int chosen() const { return chosen_; }
    // A tap on a row, the "pick nearest" button, a script's "pickitem <n>".
    void pick_row(int i) { want_row_ = i; }

private:
    bool arm(const GroundItem &g, Controls &controls, uint64_t now_ms, bool click);
    bool place(const GroundItem &g, int &x, int &y) const;
    bool buttons_ = false, list_ = false;
    int frame_w_ = 0, frame_h_ = 0;
    std::vector<GroundItem> rows_;
    int chosen_ = -1;            // while Y is held: the framed item's row
    uint32_t chosen_id_ = 0;
    int want_row_ = -1;
    uint64_t click_at_ms_ = 0, release_at_ms_ = 0, disarm_at_ms_ = 0;
    struct Asked {               // a pick, until its item is gone or given up
        uint32_t id;
        uint64_t at_ms;
        std::string name;
        int clicks = 1;          // the click is made again if the item stays (kAgainMs)
    };
    std::vector<Asked> asked_;
    bool clicking_ = false;
};

}  // namespace game

#endif
