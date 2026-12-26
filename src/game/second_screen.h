// The bottom screen during play (second_screen.cpp): a row of tabs over a
// 320x222 area that shows one of
//   MAP    the automap (automap.h), centred on the player and following
//          them smoothly; tapping MAP again switches 1:1 <-> half size, as
//          does the size button under the map; the next one sets how often
//          the crosses and names of others are refreshed; the corner one (?)
//          shows HELP instead: the controls, with MAP in the corner to go
//          back (before the game too)
//   KEYS   touch buttons for the game's hotkeys (skills F1-F8, panels, run,
//          weapon swap, show items, chat, close all)
//   ZOOM   the frame at 1:1 around the cursor, readable text; touch points
//          straight at the game
//   INFO   the diagnostics (frame rate, memory) and the runtime's messages;
//          the button under them asks for a report of this session when the
//          game ends (issue #26: nothing is collected or sent meanwhile), and
//          the one beside it opens the profiler run's checklist (profiler.h):
//          what to measure, and a button that starts and stops the run
//   AIM    the auto-target (auto_target.h): two pages picked by the
//          buttons under them, SETTINGS (a row per setting: its value,
//          "-" and "+" to change it at once) and FAQ (how it works, in
//          aim_faq.h; dragged to scroll)
//   PANEL  offered while a panel is open (inventory, stash, shop, character,
//          skills...), and shown by itself when one opens: the panel's half
//          of the frame at 1:1 (D2's panels are 320 pixels wide at 640x480),
//          touched directly. Tapping PANEL again with panels on both sides
//          moves the cursor to the other side.
//          With the cursor on an item, PANEL and ZOOM show its description
//          alone (the game's pop-up box), as wide as the screen, while nothing
//          touches the screen; one too high goes down and up by itself.
// The on-screen keyboard (osk.h) takes the whole screen while it is open.
// While a cinematic plays (issue #59), a panel of its own replaces the tabs:
// the video's title, how far it has played, and how to skip it. The touch
// screen is the touchpad meanwhile, so a tap anywhere skips the video. The
// tab shown before comes back with the game's next frame.
//
// Touch: on the tab bar it picks a tab. In ZOOM and PANEL it points: the
// cursor goes to the touched spot and follows the finger, a short tap is a
// left click there, a long press (half a second, still) a right click;
// dragging near the area's edge scrolls. On KEYS it presses the buttons. On
// AIM it changes the settings or scrolls the FAQ. On MAP and INFO the area
// stays the touchpad it always was (controls.h).
//
// Platform-neutral. The game thread runs update() each poll and stage() at
// each present it will draw; draw_bottom() needs only the staged view and
// frame, so it may run on another thread.
#ifndef D2_GAME_SECOND_SCREEN_H
#define D2_GAME_SECOND_SCREEN_H

#include "game/aim_settings.h"
#include "game/auto_target.h"
#include "game/controls.h"
#include "game/d2_state.h"
#include "game/osk.h"
#include "game/play_options.h"
#include "game/port_options.h"
#include "game/profiler.h"
#include "game/stereo.h"

#include <cstdint>
#include <string>
#include <vector>

namespace game {

enum class BottomTab : uint8_t { Map, Keys, Zoom, Info, Panel };

const char *bottom_tab_name(BottomTab t);              // "map", "keys"... (settings files)
bool bottom_tab_from_name(const char *s, BottomTab &t);

// Everything the bottom screen draws, taken on the game thread.
struct BottomView {
    enum Kind : uint8_t { kNone, kMap, kHelp, kKeys, kViewport, kInfo, kKeyboard, kVideo, kAim };
    struct Line {
        std::string text;
        uint16_t color;   // RGB565
    };
    Kind kind = kNone;
    BottomTab tab = BottomTab::Map;   // the highlighted tab
    bool panel_tab = false;           // PANEL is offered
    // kViewport: the frame from (vx, vy) at 1:1 under the bar; a scroll
    // bar when the frame area it moves over (scroll_h) is taller than it.
    int vx = 0, vy = 0, scroll_h = 0;
    // ...or, tip_scale not 0, an item's description (the game's pop-up box) alone: the frame from
    // (tip_x, tip_y), 1/256 of a pixel, each screen pixel tip_step of them on (scaled to the
    // screen's width); tip_pan and tip_pans, a box taller than the screen: where the view is in it.
    int tip_scale = 0, tip_x = 0, tip_y = 0, tip_step = 256, tip_pan = 0, tip_pans = 0;
    // kMap: 320x222 indices into the frame's palette, 0 = nothing; empty
    // until the first capture.
    // kMap: the item pickup helper's list over the map's right side (issue
    // #174), nearest first; empty: no list.
    struct ItemRow {
        std::string name;
        uint8_t quality = 2;   // the game's: 4 magic, 5 set, 6 rare, 7 unique, 8 crafted
        bool grey = false, chosen = false;
        int steps = 0;         // how far, subtiles
        int row = 0;           // the helper's own row, for a tap (the list may leave some out)
    };
    std::vector<ItemRow> items;
    std::vector<std::string> places;   // kMap: the places to walk to, and the one walked to now
    int place_walking = -1;
    // A notice over the view (SecondScreen::set_notice).
    std::vector<std::string> notice;
    // A choice over the view (SecondScreen::set_choice): its title, then a row each.
    std::vector<std::string> choice;
    std::vector<uint8_t> map;
    int map_scale = 1;
    uint32_t map_ms = 500;            // the units' refresh (the button under the map)
    // kKeys: bit i lit = button i shown pressed (or latched).
    uint32_t keys_lit = 0;
    // kInfo, and the upper part of kKeyboard.
    std::vector<Line> lines;
    bool report = false;              // kInfo: a report is asked for (its button lit)
    bool profiling = false;           // kInfo: a profiler run is on (its button lit)
    bool checklist = false;           // kInfo: the profiler run's checklist instead of the lines
    int prof_page = 0;                // ...and its page shown
    uint32_t profile = 0;             // the checklist's ticks (profiler.h)
    TraceWrites trace_writes = TraceWrites::Buffered;   // the checklist's last row
    bool options = false;             // kInfo: the OPTIONS page instead of the lines (port_options.h)
    uint32_t port = 0;                // its ticks
    bool gameplay = false;            // kInfo: the GAMEPLAY page, reached from OPTIONS (play_options.h)
    uint32_t play = 0;                // its ticks
    PlayNumbers play_numbers;
    int play_page = 0;                // which of its pages (SecondScreen::kPlayPageRows rows each)
    int opt_page = 0;                 // which of OPTIONS' pages (SecondScreen::kOptPageRows rows each)
    int stereo_mode = 0, stereo_max = 8;   // the 3D experiment's two rows, after the options' (stereo.h)
    uint32_t port_note_bit = 0;       // an OPTIONS row whose note is the app's to say for now (the bot port's address) ...
    char port_note[40] = {};          // ... and what it says
    // kAim: the settings shown, and the page: SETTINGS, or FAQ from its
    // line aim_faq_top on.
    AimSettings aim;
    bool aim_faq = false;
    int aim_faq_top = 0;
    int aim_page = 0;                 // which of the settings' pages
    // kKeyboard.
    std::string osk_title;
    std::vector<Osk::KeyView> osk_keys;
    std::string note;   // a line over the area (kMap without a map)
    // kVideo: its title, and where it is (whole seconds).
    std::string video_title;
    uint32_t video_s = 0, video_length_s = 0;
};

// A cinematic's title for the player, from its file name
// ("data\local\video\act02start640x292.bik" -> "Act II"); one not known is
// shown by its file name without the size and extension.
std::string video_title(const std::string &file);

class SecondScreen {
public:
    static constexpr int kWidth = 320, kHeight = 240, kBarH = 18, kAreaH = kHeight - kBarH;
    static constexpr int kOskY = 100;   // the keyboard's area, as the keyboard was always drawn
    static constexpr int kKeyCount = 20;

    // The player's choices (the platform saves them).
    BottomTab tab() const { return tab_; }
    void set_tab(BottomTab t);
    int map_scale() const { return map_scale_; }
    void set_map_scale(int s) { map_scale_ = s == 2 ? 2 : 1; dirty_ = true; }
    // How often the map's units are refreshed while the player moves (ms):
    // one of kMapMs.
    uint32_t map_ms() const { return map_ms_; }
    void set_map_ms(uint32_t ms);
    static constexpr uint32_t kMapMs[] = {250, 500, 1000, 2000, 5000};
    // Whether the MAP tab shows the controls (HELP) instead of the map.
    bool map_help() const { return help_; }
    // The lists over the map (the places to walk to, the items on the ground): shown, or put away
    // so that the map itself is seen (Select + D-pad down; maplists= in settings.txt).
    bool map_lists() const { return map_lists_; }
    void set_map_lists(bool on);
    void set_map_help(bool on);
    // MAP's buttons, in the strip under the map: refresh, size, and in the
    // corner HELP (? / MAP).
    static constexpr int kMapBtnY = kHeight - 16, kMapBtnH = 16;
    static constexpr int kMsBtnX = 136, kMsBtnW = 84, kScaleBtnX = 224, kScaleBtnW = 56;
    static constexpr int kHelpBtnX = 284, kHelpBtnW = 36;
    bool take_settings_changed() { bool r = settings_changed_; settings_changed_ = false; return r; }
    // INFO's button, in the same strip: a report of this session, offered
    // when the game ends. The platform reads it then; until then it is a flag.
    static constexpr int kReportBtnX = 164, kReportBtnW = 156;
    bool report_requested() const { return report_; }
    // And the profiler run's, left of it: the checklist, a row per option
    // (profiler.h), with the run's start/stop button where this one was and
    // a way back where the report's was. The platform starts and stops the
    // run's options at its heartbeat as profiling() says. Ticks are a
    // setting; they do not change while a run is on. Under them, how the
    // traces are written (profiler.h's TraceWrites): a tap steps it on, a
    // run on or not, and the platform applies it at once.
    static constexpr int kProfBtnX = 4, kProfBtnW = 156;
    // Six options a page and under them, on every page, the log writes' row; "more n/N" between
    // the run's button and the way back goes to the next page (issue #208: a seventh option).
    static constexpr int kProfPageRows = 6;
    static constexpr int kProfPages = (kProfileOptionCount + kProfPageRows - 1) / kProfPageRows;
    static constexpr int kProfRows = kProfPageRows + 1;
    // A row: its box and label, the note under it (y+3 to y+23). 26 pixels
    // each, so that seven rows end above the buttons (issue #117).
    static constexpr int kProfRowY = kBarH + 20, kProfRowH = 26;
    static_assert(kProfRowY + kProfRows * kProfRowH <= kMapBtnY,
                  "the checklist's rows run into the buttons under them");
    // INFO's own page has three buttons: the profiler run, the port's
    // OPTIONS (port_options.h: how the engine runs, a box each, applied at
    // once, a run on or not) and the report. On the checklist and the
    // OPTIONS page, the right-hand one goes back to INFO.
    static constexpr int kInfoBtnW = 104, kInfoBtnX0 = 2, kInfoBtnX1 = 108, kInfoBtnX2 = 214;
    // A row: its box and label, the note under it (y+3 to y+23). 26 pixels
    // each, so that seven rows end above the buttons (issue #117).
    static constexpr int kOptRowY = kBarH + 20, kOptRowH = 26;
    // Its rows are shown kOptPageRows at a time (issue #189: an eighth row came). The page has
    // three buttons, where INFO's are: GAMEPLAY, the next of its pages (round to the first), back.
    // Under the top screen's row, the 3D experiment's two (stereo.h): which depth, and the most of
    // it. They are that row's, joined to it by lines and grey unless it is at 3D; a tap then steps
    // each to its next choice, at once.
    static constexpr int kOptPageRows = 7;
    static constexpr int kStereoRows = 2, kOptRowCount = kPortOptionCount + kStereoRows;
    static constexpr int opt_wide_row()
    {
        for (int i = 0; i < kPortOptionCount; i++)
            if (kPortOptions[i].bit == kPortWide)
                return i;
        return kPortOptionCount - 1;
    }
    // A row of the page: an option's index, or -1 and -2 for the 3D rows; and an option's row.
    static constexpr int opt_item(int row)
    {
        const int w = opt_wide_row();
        return row <= w ? row : row <= w + kStereoRows ? w - row : row - kStereoRows;
    }
    static constexpr int opt_row(int option) { return option <= opt_wide_row() ? option : option + kStereoRows; }
    static constexpr int kOptPages = (kOptRowCount + kOptPageRows - 1) / kOptPageRows;
    int stereo_mode() const { return stereo_mode_; }
    void set_stereo_mode(int mode);
    int stereo_max() const { return stereo_max_; }
    void set_stereo_max(int pixels);   // the nearest of kStereoMax
    static_assert(kOptRowY + kOptPageRows * kOptRowH <= kMapBtnY,
                  "the OPTIONS page's rows run into the buttons under them");
    // The GAMEPLAY page (issue #173): OPTIONS' left-hand button opens it,
    // its rows are OPTIONS' in form, and its right-hand button goes back to
    // OPTIONS.
    // Its rows are shown kPlayPageRows at a time (issue #175: PlugY's rows
    // are more than a screen); the left-hand button goes on to the next of
    // its pages, round to the first.
    static constexpr int kPlayPageRows = 7;
    static constexpr int kPlayRowCount = kPlayOptionCount + kPlayNumberCount,
                         kPlayPages = (kPlayRowCount + kPlayPageRows - 1) / kPlayPageRows;
    static_assert(kOptRowY + kPlayPageRows * kOptRowH <= kMapBtnY,
                  "the GAMEPLAY page's rows run into the buttons under them");
    // AIM: its two pages' buttons in the strip at the bottom, and the
    // SETTINGS rows (aim_settings.h's aim_setting_*): the label, then "-",
    // the value and "+" to tap.
    // (CONTROLS is a page of OPTIONS', as GAMEPLAY is, issue #208: its three buttons are where INFO's
    // are, and OPTIONS' own four are kOptBtnW wide from kOptBtnX0: gameplay, controls, more, back.)
    static constexpr int kAimBtnW = 104, kAimSettingsBtnX = 2, kAimFaqBtnX = 108, kAimBackBtnX = 214;
    static constexpr int kOptBtnW = 78, kOptBtnX0 = 2, kOptBtnStep = 80;
    static constexpr int kAimRowY = kBarH + 5, kAimRowH = 16;   // a page's rows (aim_settings.h's kAimPageRows)
    static constexpr int kAimMinusX = 150, kAimValueX = 198, kAimPlusX = 270, kAimButtonW = 48;
    static_assert(kAimRowY + kAimPageRows * kAimRowH <= kMapBtnY, "the AIM settings run into the buttons under them");
    // The FAQ's lines: 10 pixels each, as many as fit above the buttons.
    static constexpr int kAimFaqY = kBarH + 3, kAimFaqRowH = 10;
    static constexpr int kAimFaqRows = (kMapBtnY - kAimFaqY) / kAimFaqRowH;
    // The auto-target's settings, as the platform runs them; a change on
    // the SETTINGS page is taken by take_aim_changed (and counts as a
    // settings change to save).
    void set_aim_settings(const AimSettings &s) { aim_ = s; dirty_ = true; }
    const AimSettings &aim_settings() const { return aim_; }
    bool take_aim_changed() { bool r = aim_changed_; aim_changed_ = false; return r; }
    bool aim_faq() const { return aim_faq_; }
    int aim_faq_top() const { return aim_faq_top_; }
    bool profiling() const { return profiling_; }
    uint32_t profile_choice() const { return profile_; }
    void set_profile_choice(uint32_t bits);
    // A run started or stopped other than by its button (autoplay's
    // "profile"): on only with something ticked.
    void set_profiling(bool on);
    TraceWrites trace_writes() const { return trace_writes_; }
    void set_trace_writes(TraceWrites m);
    uint32_t port_options() const { return port_; }
    void set_port_options(uint32_t bits);
    uint32_t play_options() const { return play_; }
    // And its rows with a number, after the ticks.
    const PlayNumbers &play_numbers() const { return play_numbers_; }
    void set_play_numbers(const PlayNumbers &numbers);
    // The item pickup helper's list (play_options.h's kPlayItemList): the
    // rows to show on MAP, none for no list; a tap on a row, or on "pick
    // nearest" (row 0), once (-1: none).
    void set_item_rows(const std::vector<BottomView::ItemRow> &rows);
    int take_item_tap() { const int r = item_tap_; item_tap_ = -1; return r; }
    // The MAP page's places to walk to (issue #208, journey.h): a row each at the left, what each
    // says, and which one the hero is walking to now (-1: none; a tap on it stops him). The row
    // tapped, once (-1: none).
    void set_place_rows(const std::vector<std::string> &rows, int walking);
    int take_place_tap() { const int r = place_tap_; place_tap_ = -1; return r; }
    static constexpr int kPlaceRows = 4, kPlaceRowX = 2, kPlaceRowW = 126, kPlaceRowY = kBarH + 2, kPlaceRowH = 20;
    static constexpr int kItemRows = 5, kItemRowX = 134, kItemRowW = 184, kItemRowY = kBarH + 2, kItemRowH = 24;
    static constexpr int kNearBtnX = 2, kNearBtnW = 104;
    // A notice over whatever the screen shows (a character PlugY's natives
    // refused to load, src/plugy/stash.h): lines of 38 characters, until
    // the screen is next touched. No lines: none.
    void set_notice(const std::vector<std::string> &lines);
    // A choice over whatever the screen shows (the local wireless games nearby, issue #178): a title
    // and up to kChoiceRows rows of 36 characters. A touch on a row chooses it, one anywhere else
    // gives the choice up; take_choice says which once (the row from 0, -2 given up, -1 nothing yet).
    // No lines: the choice is taken away.
    void set_choice(const std::vector<std::string> &lines);
    int take_choice() { const int r = choice_tap_; choice_tap_ = -1; return r; }
    static constexpr int kChoiceRows = 6, kChoiceRowH = 22, kChoiceTop = 20;
    static int choice_y(int rows) { return kBarH + (kAreaH - (kChoiceTop + rows * kChoiceRowH + 16)) / 2; }
    void set_play_options(uint32_t bits);
    // A row's note said by the app in place of its own (the bot port's row: where it listens). Empty: its own.
    // An OPTIONS row's note said by the app for now (the bot port's address); "" gives the row's own back.
    void set_port_note(uint32_t bit, const char *note);
    // The buttons' shortcuts (Select + D-pad): the next or previous tab
    // along the bar (PANEL too while a panel is open), MAP, and MAP's size
    // (both showing the map, not HELP). Not while the keyboard is open.
    void step_tab(int dir);
    void show_map();
    void switch_map_size();
    // Controls::take_bottom_request's answer, applied.
    void request(Controls::Bottom r);

    // Each poll, before Controls::update, with the touch already given to
    // the keyboard if it is open: takes the touches it acts on out of `pad`
    // (touching cleared) and puts what they do in (pointing, keys).
    void update(Pad &pad, const GameState &gs, int cursor_x, int cursor_y, uint64_t now_ms);
    // The frame size, from each game frame (not cinematics).
    void set_frame(int width, int height);
    // Draw everything again at the next stage (the screen was taken away:
    // HOME menu, sleep).
    void invalidate() { dirty_ = true; }
    // Whether the automap capture is wanted (the map shown in the game world).
    bool wants_automap() const;

    // The keyboard (osk.h), while it is open, replaces everything.
    void set_keyboard(const Osk *osk) { osk_ = osk; }
    // A cinematic's frame (its file name, ms from its start, its length),
    // and its end: the video's panel until then.
    void set_video(const char *file, uint32_t at_ms, uint32_t length_ms);
    void end_video();
    bool video() const { return video_; }
    // INFO: the diagnostics lines (once a second) and the runtime's messages.
    void set_stats(std::vector<BottomView::Line> lines);
    void log(const char *s);

    // For scripted runs (autoplay.h, issue #67). What the screen shows: keyboard, video, map, help,
    // keys, zoom, panel, info, checklist, options, gameplay:<page from 1>.
    std::string state() const;
    // Whether `what` holds: a state's name; choice, notice (one is up); profiling, report (INFO's
    // flags); paneltab (PANEL is offered); typed:<n> (the keyboard has taken n keys since it opened);
    // ticked:<row> (a row named as target() names it has its tick). "!" before it: that it does not.
    bool is(const std::string &what) const;
    // The middle of a named thing on what the screen shows now, to touch; false, and why, when it is
    // not there. From the layout's own constants, so a script holds no pixels:
    //   tab:map|keys|zoom|info|panel
    //   map:refresh|size|help|nearest   item:<n>      (the item list's row, from 1)
    //   help:map
    //   info:profiler|options|report
    //   checklist:<name or n>|writes|run|back         (profiler.h's names)
    //   options:<name or n>|gameplay|back             (port_options.h's)
    //   gameplay:<name or n>|next|back                (play_options.h's; a row on the page shown)
    //   keys:<n>|<label>                              (KEYS' buttons from 1; inventory, skill1, closeall...)
    //   key:<label>                                   (the keyboard's: a, 1, space, ok, shift, close, del)
    //   choice:<n>|none
    bool target(const std::string &name, int &x, int &y, std::string &why) const;

    // At a present that will be drawn: fills `view` and says whether the
    // screen needs drawing (something changed, or the frame did and the view
    // shows it).
    bool stage(BottomView &view, uint64_t now_ms);
    // The description's box this poll (has: one is drawn), and whether it is wanted (a panel open
    // with PANEL or ZOOM shown): the platform asks the game for it only then.
    void set_tip(bool has, int x0, int y0, int x1, int y1, uint64_t now_ms);
    bool wants_tip() const;

private:
    BottomView::Kind shown_kind() const;
    BottomTab shown_tab() const;
    void tab_tapped(int x, Pad &pad);
    void panel_geometry();
    void follow_cursor();
    // An item's description on the frame (the game's pop-up box, depth_tags.h's tip_rect), each
    // poll: PANEL and ZOOM show it whole while nothing touches the screen, scaled to the screen's
    // width, and one taller than the screen goes slowly down and up again by itself.
    struct Tip {
        bool has = false;
        int x0 = 0, y0 = 0, x1 = 0, y1 = 0;
    };
    Tip tip_;
    static constexpr int kTipMargin = 4, kTipPanPxS = 30;   // frame pixels round the box; a second's way down a high one
    static constexpr uint64_t kTipHoldMs = 1500;            // its top and its foot each stay this long
    uint64_t tip_since_ms_ = 0;
    bool tip_focus() const;

    BottomTab tab_ = BottomTab::Map;
    bool help_ = false;
    int map_scale_ = 1;
    uint32_t map_ms_ = 500;
    bool settings_changed_ = false;
    bool report_ = false;
    bool profiling_ = false;
    bool checklist_ = false;
    uint32_t profile_ = 1;            // profiler.h's kProfSprites until settings say otherwise
    TraceWrites trace_writes_ = TraceWrites::Buffered;
    bool options_ = false;            // INFO shows the OPTIONS page
    uint32_t port_ = kPortDefault;    // port_options.h's bits
    int play_page_ = 0;
    int prof_page_ = 0;               // the checklist's page shown
    int opt_page_ = 0;
    int stereo_mode_ = kStereoCutouts, stereo_max_ = 8;
    uint32_t port_note_bit_ = 0;
    char port_note_[40] = {};
    bool gameplay_ = false;           // the OPTIONS page shows its GAMEPLAY page
    bool controls_ = false;           // ... or its CONTROLS page (the auto-target's and the menus' options)
    std::vector<BottomView::ItemRow> item_rows_;
    std::vector<std::string> notice_;
    std::vector<std::string> choice_;
    int choice_tap_ = -1;
    int item_tap_ = -1;
    std::vector<std::string> place_rows_;
    int place_walking_ = -1, place_tap_ = -1;
    bool map_lists_ = true;
    PlayNumbers play_numbers_;
    uint32_t play_ = kPlayDefault;    // play_options.h's bits
    // AIM.
    AimSettings aim_;
    bool aim_changed_ = false;
    bool aim_faq_ = false;            // the FAQ page, not SETTINGS
    int aim_page_ = 0;                // which of the settings' pages (aim_settings.h's kAimPages)
    int aim_faq_top_ = 0;             // the FAQ's first line shown
    int aim_faq_grab_top_ = 0;        // ...when the finger went down
    const Osk *osk_ = nullptr;

    // The cinematic playing.
    bool video_ = false;
    std::string video_file_, video_title_;
    uint32_t video_s_ = 0, video_length_s_ = 0, last_video_s_ = UINT32_MAX;

    // The game.
    GameState gs_;
    int fw_ = 640, fh_ = 480, cx_ = 320, cy_ = 240;
    // Panels: which halves of the frame hold one (bit 0 left, 1 right, 2 centre).
    uint32_t panel_sides_ = 0;
    uint64_t panel_ui_ = 0;           // the UI entries open at the last change
    bool panel_dismissed_ = false;    // another tab chosen while panels are open
    int side_ = 0;                    // the half shown: 0 left, 1 right, 2 centre

    // The viewport (ZOOM and PANEL).
    int vx_ = 0, vy_ = 0, scroll_h_ = 0;

    // Touch.
    enum class Grip : uint8_t { None, Bar, Pad, Key, Point, MapButton, Scroll };
    Grip grip_ = Grip::None;
    int key_ = -1;                    // KEYS: the button held
    static constexpr int kKeyOptions = 99;   // INFO's OPTIONS button: under the OPTIONS rows' 100, over the checklist's
    static constexpr int kKeyProfMore = 96;  // the checklist's middle button: its next page
    static constexpr int kKeyOptMore = 98;   // the OPTIONS page's middle button: its next page
    static_assert(5 + kProfileOptionCount < kKeyProfMore, "a checklist row's key would be an OPTIONS button's");
    // AIM's keys, over every other page's (the item rows' are 300 on): the
    // SETTINGS rows from kKeyAimRows, two a row ("-", then "+"), under them
    // a tap on a row's label or value, and the two pages' buttons.
    static constexpr int kKeyAimNothing = 999, kKeyAimRows = 1000, kKeyAimPage = 900;   // (kKeyAimPage + 2: back to OPTIONS)
    static constexpr int kKeyPlaceRows = 800;    // the MAP page's places, a row each (under AIM's, over the items')
    static constexpr int kKeyOptControls = 97;   // OPTIONS' second button: the CONTROLS page
    int tx0_ = 0, ty0_ = 0, moved_ = 0;
    uint64_t t0_ = 0, moved_at_ = 0;
    bool long_fired_ = false, scrolled_ = false;
    int px_ = 0, py_ = 0;             // the point (game pixels)
    uint64_t left_from_ = 0, left_until_ = 0, right_until_ = 0;
    bool prev_touch_ = false;
    bool alt_latched_ = false;        // KEYS: show items (Alt) latched on

    // INFO.
    std::vector<BottomView::Line> stats_;
    static constexpr int kLogLines = 32;
    char log_[kLogLines][41] = {};
    uint32_t log_head_ = 0;           // lines written
    uint64_t log_drawn_ms_ = 0;

    // What was last staged.
    bool dirty_ = true;
    BottomView::Kind last_kind_ = BottomView::kNone;
    BottomTab last_tab_ = BottomTab::Map;
    bool last_panel_tab_ = false;
    uint32_t last_keys_ = 0, last_log_head_ = 0;
    int last_aim_faq_top_ = -1;
    uint64_t last_map_state_ = 0;
    int last_vx_ = -1, last_vy_ = -1, last_scale_ = 0;
    uint32_t presents_ = 0;
};

// Draws `v` into a 320x240 RGB565 framebuffer in the 3DS's layout (column-
// major: pixel (x, y) at fb[x * 240 + 239 - y]). `frame` (fw x fh indices)
// and `pal565` are the game frame for kViewport and the palette for kMap;
// `font` is 8x8, 1 bpp, bit 7 leftmost (libctru's console font).
void draw_bottom(uint16_t *fb, const BottomView &v, const uint8_t *frame, int fw, int fh, const uint16_t *pal565,
                 const uint8_t *font);

// The panel shown while the HOME menu takes over (issue #27): the whole
// screen, in the same layout, colours and font as draw_bottom. No
// allocation and no file access: drawn while the storage is being closed.
void draw_suspending(uint16_t *fb, const uint8_t *font);

}  // namespace game

#endif
