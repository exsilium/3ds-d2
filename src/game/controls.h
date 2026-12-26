// 3ds-d2's control scheme for Diablo II: turns the 3DS's buttons, circle pad,
// C-stick and touch screen into the mouse and keyboard input the game
// expects (through rt::input_*). Platform-neutral: the 3DS app fills a Pad
// from HID each poll; the Linux lane can replay scripted pads.
//
// Default mapping (docs/controls.md):
//   Circle pad   in the game world: walk (the cursor orbits the character and
//                the left button is held; the point keeps off units, so a
//                walk never talks, opens, picks up or attacks; let go, the
//                hero stops where he is); in menus and open panels: move the
//                cursor; with a panel open on one side only, held out
//                (panel_walk_ms) it walks on the free half;
//                a flick moves it one cell or option (menu_nav.h):
//                in the game with a panel open, and on the screens out of
//                the game (their buttons, fields, heroes...). In the game
//                menu (Escape) a tilt up or down is the arrow key and the
//                cursor follows the game's lit row; left or right changes a
//                choice or slider
//   C-stick      move the cursor (New 3DS)
//   Touch        a touchpad: drag moves the cursor, a short tap is a left click
//                at the cursor
//   A / B        left / right mouse button (held); B with a panel open in
//                the game (menu navigation on): Escape, the panel's back or
//                close; in a game menu's submenu, its "Previous" (one back).
//                In the game world, with
//                the auto-target on (auto_target.h): the cursor first goes
//                onto the enemy, NPC or corpse the circle pad points at, and
//                the button goes down once the game shows it under the cursor;
//                on the control panel (skills, belt, globes): a plain click
//   X            inventory (I)        Y   show items (Alt, held); with the
//                inventory open, sells (a shop open) or drops the item under
//                the cursor (issue #99)
//   L            stand still (Shift, held)
//   R            layer: R+A character (C), R+B skill tree (T), R+X automap (Tab),
//                R+Y quests (Q), R+D-pad skill hotkeys F1-F4, R+Start Enter,
//                R+Select on-screen keyboard (opens by itself on a text field)
//   L+R+Select   screenshot into the Camera album
//   D-pad        belt potions 1-4
//   ZL           weapon swap (W)                            (New 3DS)
//   ZR           layer: ZR+A/B/Y/X skill hotkeys F1-F4 (New 3DS); ZR+D-pad
//                held, with the auto-target: pick up items (Up valuables,
//                Right gold, Down everything)
//   Start        Escape (game menu)
//   Select       top screen: whole frame <-> 1:1 zoom around the cursor
#ifndef D2_GAME_CONTROLS_H
#define D2_GAME_CONTROLS_H

#include "game/controls_trace.h"
#include "game/auto_target.h"
#include "game/menu_nav.h"

#include <cstdint>
#include <functional>

namespace game {

enum Button : uint32_t {
    kA = 1u << 0, kB = 1u << 1, kX = 1u << 2, kY = 1u << 3,
    kL = 1u << 4, kR = 1u << 5, kZL = 1u << 6, kZR = 1u << 7,
    kStart = 1u << 8, kSelect = 1u << 9,
    kUp = 1u << 10, kDown = 1u << 11, kLeft = 1u << 12, kRight = 1u << 13,
};

struct Pad {
    uint32_t held = 0;          // Button bits
    int circle_x = 0, circle_y = 0;   // -156..156, y up (libctru's circle pad range)
    int cstick_x = 0, cstick_y = 0;   // -156..156, y up
    bool touching = false;
    int touch_x = 0, touch_y = 0;     // touch-screen pixels (320x240)
    // A scripted tap (autoplay "tap"): the touchpad's, whatever the bottom
    // screen shows.
    bool touchpad = false;
    // From the bottom screen (second_screen.h), which takes the touches it
    // acts on out of `touching`: a spot the cursor goes to, in game pixels,
    // with the mouse buttons held there; and keys its buttons hold down.
    bool pointing = false;
    int point_x = 0, point_y = 0;
    bool point_left = false, point_right = false;
    uint8_t keys[4] = {};             // virtual keys, 0 = none
    // A script's tap (autoplay.h): A clicks where the script put the
    // cursor; the auto-target leaves it alone.
    bool aim_off = false;
};

// While the on-screen keyboard is open (osk.h), the pad the game gets: the
// sticks and every button the keyboard doesn't use (it has B backspace, Y
// shift, Start Enter, Select close), so the cursor, a flick's step and A
// still work; no touch (the touch screen is the keyboard's).
inline Pad keyboard_pass_through(const Pad &pad)
{
    Pad out;
    out.held = pad.held & ~(kB | kY | kStart | kSelect);
    out.circle_x = pad.circle_x;
    out.circle_y = pad.circle_y;
    out.cstick_x = pad.cstick_x;
    out.cstick_y = pad.cstick_y;
    return out;
}

// The panels open (GameState::ui): -1 on the left half only, 1 on the
// right half only, 0 on both or any other kind (controls.cpp).
int one_side_panel(uint64_t ui);

class Controls {
public:
    // Game frame size (cursor bounds, walk radius scale).
    void set_frame(int width, int height);
    // One poll. now_ms: the guest clock (tap timing).
    void update(const Pad &pad, uint64_t now_ms);
    // A message pump starts (issue #118: the app replays the pad's readings
    // between two pumps). A mouse button that went down during this pump's
    // updates and comes up in the same pump stays down until the next one:
    // the game reads down and up in one pump as no click. Never called (the
    // Linux lane): buttons follow the pad, as before.
    void begin_pump()
    {
        pump_++;
        pumps_ = true;
    }

    // What the game is showing (from game::GameState): the circle pad walks
    // only in the game world with no panel open. ui: GameState::ui (the
    // panels open); holding: an item is on the cursor (d2_units.h).
    void set_context(bool in_game, bool panel_open, uint64_t ui = 0, bool holding = false);
    // The auto-target on plain A and B (auto_target.h): its settings, and
    // where it reads the game (d2_units.h's game_aim_world). No world (the
    // default, and the pad test): A and B click where the cursor is.
    void set_auto_target(const AimSettings &settings, AimWorld *world);
    const AutoTarget &auto_target() const { return aim_; }
    // Menu navigation (menu_nav.h): with a panel open in the game, a flick
    // of the circle pad moves the cursor a cell, and B is Escape. Its flicks
    // are the auto-target's (aim_flick_ms, aim_flick_light). No world (the
    // default, and the pad test): neither.
    void set_menu_nav(MenuWorld *world) { menu_world_ = world; }
    // The game's own walk (d2_walk.h), for AimSettings::walk_native: asked to go towards a place of
    // the frame, running or not; false when it cannot be asked. None set: the pad walks by clicks.
    using WalkTo = std::function<bool(int x, int y, bool run)>;
    void set_walk_to(WalkTo f) { walk_to_ = std::move(f); }
    const WalkTo &walk_to() const { return walk_to_; }
    // A store's tabs and the stash's pages stepped by ZL and ZR (with the menus' navigation on,
    // issue #208): the platform steps what is open, dir -1 the one before and 1 the next; false
    // when nothing open has tabs or pages.
    using PanelStep = std::function<bool(int dir)>;
    void set_panel_step(PanelStep f) { panel_step_ = std::move(f); }
    // The auto-target's "pick up all of a kind" on ZR + D-pad (up the valuables, right gold, down
    // everything). The app and the lane have it off for now (issue #208): an item is chosen and
    // then picked, by Y's helper or by ZR's with skills on the buttons.
    void set_loot_commands(bool on) { loot_commands_ = on; }
    int frame_width() const { return w_; }
    int frame_height() const { return h_; }
    // Puts the cursor at x,y (scripted tests; a touchpad has no absolute position).
    void warp_cursor(int x, int y);
    // The left button down from the next poll, as a tap's is (the item
    // pickup helper's click, item_pick.h).
    void click_now(uint64_t now_ms);
    // The item pickup helper's buttons (issue #174), when set: in the game
    // world with Y (show items) held, D-pad left and right and B are its
    // requests, not belt potions 4 and 2 and the right skill.
    void set_item_buttons(bool on) { item_buttons_ = on; }
    bool item_alt_held() const { return item_alt_; }
    // While the helper has an item chosen or a click under way, Alt is let
    // go though Y is held (item_pick.h says why).
    void set_item_alt_hidden(bool hidden) { item_alt_hidden_ = hidden; }
    enum class ItemRequest : uint8_t { kNone, kPrev, kNext, kPick };
    ItemRequest take_item_request() { ItemRequest r = item_request_; item_request_ = ItemRequest::kNone; return r; }
    int cursor_x() const { return cx_; }
    int cursor_y() const { return cy_; }
    // One-shot requests for the platform layer, cleared when read.
    bool take_zoom_toggle() { bool r = zoom_toggle_; zoom_toggle_ = false; return r; }
    bool take_keyboard_request() { bool r = keyboard_; keyboard_ = false; return r; }
    bool take_screenshot_request() { bool r = screenshot_; screenshot_ = false; return r; }
    // Select + D-pad, for the bottom screen: next or previous tab, MAP, or
    // the map's size. kNone when there is none.
    enum class Bottom : uint8_t { kNone, kNextTab, kPrevTab, kMap, kMapSize };
    Bottom take_bottom_request() { Bottom r = bottom_; bottom_ = Bottom::kNone; return r; }

private:
    void move_cursor(int x, int y);
    void key(uint8_t vk, bool down);
    void stick_cursor(int sx, int sy, float speed_800, float &acc_x, float &acc_y);
    void item_move_start(bool sell, uint64_t now_ms);
    bool item_move_step(uint64_t now_ms);   // the left button for this poll

    int w_ = 800, h_ = 600;
    int cx_ = 400, cy_ = 300;     // cursor, game pixels
    uint32_t prev_ = 0;           // buttons held at the previous poll
    // Walking with the circle pad.
    int hero_screen_x(const AimView *v) const;   // where the game draws the hero across
    void walk(float vx, float vy, float m, bool aiming, uint64_t now_ms);
    bool walk_blocked(int x, int y) const;   // a unit a click there would act on
    void walk_read_units(int hero_x, int hero_y);
    struct KeepOut {
        NavRect box;
        // A warp whose box the hero stands in (he arrived by it): only the
        // points nearer its spot than he is are kept off, so he can walk away.
        bool warp_round_hero = false;
        int spot_x = 0, spot_y = 0;
    };
    int walk_hero_x_ = 0, walk_hero_y_ = 0;   // the hero's feet when the units were read
    bool walk_on_warp_ = false;               // ...inside a warp's box: no stop click there
    std::vector<KeepOut> walk_units_;   // where units take clicks, this frame
    uint32_t walk_units_pump_ = 0;
    bool walk_units_read_ = false;
    NavRect walk_hover_box_;      // a spot the game showed a unit at, kept off until walk_hover_until_ms_
    uint64_t walk_hover_until_ms_ = 0;
    int walk_x_min_ = 0, walk_x_max_ = 1 << 20;   // a panel's half: the walk's points stay off it
    bool panel_hold_ = false;     // a panel on one side: the stick out since panel_hold_ms_
    uint64_t panel_hold_ms_ = 0;
    bool panel_walking_ = false;  // ...held long enough (panel_walk_ms): walking
    int walk_stop_ = 0;           // let go: 1 the cursor just ahead of the hero, 2 a click there, until walk_stop_ms_
    float walk_nx_ = 0, walk_ny_ = 1;   // the walk's last direction (y up)
    uint64_t walk_stop_ms_ = 0;
    uint32_t walk_stop_pump_ = 0;
    uint32_t walk_dodges_ = 0, walk_hover_releases_ = 0, walk_blocked_polls_ = 0;
    bool walking_ = false;
    bool walk_press_pending_ = false;   // cursor moved first; press on the next poll
    bool walk_left_ = false;      // walking holds the left button (A and taps are other sources)
    bool select_used_ = false;    // Select was used with R or the D-pad: no zoom toggle on release
    uint8_t start_vk_ = 0;
    uint8_t bound_[16] = {};      // the key each binding pressed (chosen by the R or ZR layer at press time)
    // Touch.
    bool touch_prev_ = false;
    uint64_t touch_start_ms_ = 0;
    int touch_x0_ = 0, touch_y0_ = 0, touch_moved_ = 0, touch_lx_ = 0, touch_ly_ = 0;
    float touch_acc_x_ = 0, touch_acc_y_ = 0;
    uint64_t tap_hold_until_ms_ = 0;
    // The mouse buttons as last sent, and the pump each went down in (begin_pump).
    uint32_t pump_ = 0, down_pump_[2] = {};
    bool pumps_ = false, button_on_[2] = {};
    void button(bool right, bool want);
    float cstick_acc_x_ = 0, cstick_acc_y_ = 0, circle_acc_x_ = 0, circle_acc_y_ = 0;
    bool in_game_ = false, panel_open_ = false, holding_ = false;
    uint64_t ui_ = 0;
    // Y with the inventory open (issue #99): the item under the cursor
    // picked up, put on the shop's panel (sell) or the ground (drop), the
    // cursor back. A step a poll at most, kItemStepMs apart: the game sees
    // each move and each button state for a frame.
    int item_step_ = 0;           // 0: none
    bool item_sell_ = false;
    int item_x_ = 0, item_y_ = 0;  // where the cursor was
    uint64_t item_at_ms_ = 0;     // the next step's time
    bool item_left_ = false;      // the left button as the last step left it
    bool zoom_toggle_ = false, keyboard_ = false, screenshot_ = false;
    Bottom bottom_ = Bottom::kNone;
    bool item_buttons_ = false, item_alt_ = false, item_alt_hidden_ = false;
    // Skills on the buttons (issue #208, AimSettings::skill_buttons): the button that chose the
    // skill last and is held for it (0: none), from when it is the right button (the game takes
    // the skill's key first), and the keys tapped that are still to be let go.
    uint32_t skill_button_ = 0, skill_owned_ = 0;
    uint64_t skill_from_ms_ = 0;
    bool skill_right_ = false;        // ...and the right button is down for it at this poll
    struct TapKey { uint8_t vk = 0; uint64_t up_ms = 0; } tap_keys_[4];
    void tap_key(uint8_t vk, uint64_t now_ms);
    void tap_keys_step(uint64_t now_ms);
    uint64_t zl_down_ms_ = 0;         // ZL as the second set: a short press with no skill is the weapon swap
    bool zl_used_ = false;
    bool run_key_ = false;            // the Run key is held for a full push of the pad (run_tilt)
    // A tap is a click too (issue #208): the auto-target presses the mouse's button only once the
    // game shows its target under the cursor, some frames after A or B went down, and a tap is over
    // by then. So each stays held for the auto-target until its click has been down a moment, or
    // the wait is given up. [0] A, [1] B (and a skill's button).
    struct Tap {
        bool real_was = false;
        bool tapped = false;          // let go before its click
        uint64_t until_ms = 0;        // held for the auto-target until then, though let go (0: not)
        uint64_t clicked_ms = 0;      // when its click went down (0: not yet)
    } tap_[2];
    uint64_t skill_until_ms_ = 0;     // a skill's button tapped: its click stays down until then
    WalkTo walk_to_;                  // the game's own walk, where the platform has one
    PanelStep panel_step_;            // a store's tabs, the stash's pages
    bool loot_commands_ = true;       // ZR + D-pad asks the auto-target to pick up all of a kind
    bool zr_alone_ = false;           // ZR held with a store or the stash open, and no other button with it yet
    bool walk_asked_ = false;         // ...is walking the hero now (asked again at walk_ask_ms_)
    uint64_t walk_ask_ms_ = 0;
    float walk_tilt_ = 0;             // the pad's push at this poll, 0 to 1
    // What A will take, shown before the press (AimSettings::preview): asked again at kPreviewMs,
    // and whether the cursor is where the last answer put it.
    uint64_t preview_next_ms_ = 0;
    bool previewing_ = false;
    // ...and the unit it rests on, kept and followed every poll: another takes its place only when
    // it is gone or far out of A's cone, or after a rival has been clearly nearer for a while.
    uint32_t preview_type_ = 0, preview_id_ = 0;
    AimKind preview_kind_ = AimKind::kNone;
    int preview_dx_ = 0, preview_dy_ = 0;   // the cursor from its feet
    int preview_x_ = 0, preview_y_ = 0;     // ...and where that put it this poll
    bool preview_moving_ = false;           // it rests on a unit while the hero walks (the pad out)
    uint32_t rival_type_ = 0, rival_id_ = 0;
    uint64_t rival_since_ms_ = 0;
    void preview_step(const AimPoll &poll, uint64_t now_ms);
    // The game's own walk moves no cursor: it is put ahead of the hero the way the pad points (where
    // A's cone looks), so that it is not left behind him. Set by walk(), used once in update().
    bool lead_ = false;
    int lead_x_ = 0, lead_y_ = 0;
    uint32_t previews_ = 0;
    ItemRequest item_request_ = ItemRequest::kNone;
    // The auto-target.
    AutoTarget aim_;
    AimWorld *aim_world_ = nullptr;
    float walk_dir_x_ = 0, walk_dir_y_ = 1;   // the last walking direction on the screen (y down)
    bool aiming_ = false;         // the auto-target had the cursor at the last poll
    bool aim_on_interface_ = false;   // A or B went down on the control panel: a plain click
    int aim_saved_x_ = 0, aim_saved_y_ = 0;   // where the cursor was before; it goes back there
    uint32_t aim_pump_seen_ = 0;
    uint32_t loot_button_ = 0;    // ZR + this D-pad button: a loot command held (0: none)
    bool loot_pressed_ = false;   // ...pressed this poll
    uint64_t aim_stats_ms_ = 0;
    uint32_t aim_stats_presses_ = 0;
    // Menu navigation.
    void menu_flick(const Pad &pad);
    void menu_step(NavDirection dir, const char *how);
    void game_menu_flick(const Pad &pad);
    void game_menu_step(NavDirection dir);
    bool dpad_menu() const;
    int dpad_step_ = -1;   // a D-pad press stepping a menu this poll (a NavDirection), -1: none
    uint32_t dpad_again_ = 0;        // ...the button of it, while it is held: the step again (menu_repeat_ms)
    uint64_t dpad_again_ms_ = 0;
    void scroll_button_check(uint32_t held);   // the cursor off a scroll button that no longer scrolls
    void game_menu_click(int row, uint64_t now_ms);
    bool game_menu_buttons(uint64_t now_ms);   // the left button for a row clicked for B
    GameMenu game_menu_;
    bool game_menu_on_ = false;   // the game menu's rows read this poll
    bool game_menu_armed_ = true; // the stick was centred since its last step
    uint8_t menu_key_ = 0;        // an arrow key down for the game menu
    uint64_t menu_key_up_ms_ = 0;
    bool menu_snap_ = false;      // the cursor goes onto the lit row once the game moved it
    int menu_snap_from_ = -1;
    uint64_t menu_snap_until_ms_ = 0;
    int menu_click_ = 0;          // B in a submenu: 1 the cursor on "Previous", 2 its button down
    uint64_t menu_click_ms_ = 0;
    uint32_t menu_click_pump_ = 0;
    MenuWorld *menu_world_ = nullptr;
    MenuNav menu_nav_;
    AimFlicks menu_flicks_;
    std::vector<NavWindow> menu_windows_;
    NavScroll menu_scroll_;       // the screen's scroll column at the last flick (D2Win's character screen)
    int flick_from_x_ = 0, flick_from_y_ = 0;   // the cursor when the stick last left the centre
    bool menu_was_open_ = false;
    bool flick_held_ = false;     // a flick moved the cursor a cell; the stick isn't back in the centre yet
    uint64_t flick_repeat_ms_ = 0;   // ...and held out still: the step is made again then (menu_repeat_ms)
    uint64_t menu_now_ms_ = 0;
    // The gold dialog (menu_nav.h's GoldDialog): the D-pad types its amount.
    void gold_step(uint32_t held, bool layer, uint64_t now_ms);
    void gold_type(int amount);
    GoldDialog gold_;
    bool gold_on_ = false;        // open, read this poll
    GoldRepeat gold_repeat_;
    int gold_typed_ = -1;         // the amount last typed in this dialog (-1: none yet)
    int gold_typed_over_ = -1;    // what the field showed when it was typed
    uint8_t keys_[256] = {};      // which virtual keys this layer holds down
    uint8_t pad_keys_[4] = {};    // Pad::keys at the previous poll
};

}  // namespace game

#endif
