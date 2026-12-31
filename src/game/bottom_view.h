// The bottom screen's view: everything draw_bottom draws, taken on the game
// thread by SecondScreen::stage (second_screen.h). Split out of
// second_screen.h (proposal 34, issue #206): a platform-neutral header that
// does not read the guest (no game/d2_state.h), so the presentation unit can
// name the view and draw the bottom screen without the guest's headers.
//
// Platform-neutral. draw_bottom() needs only the staged view and frame, so it
// may run on another thread.
#ifndef D2_GAME_BOTTOM_VIEW_H
#define D2_GAME_BOTTOM_VIEW_H

#include "game/aim_settings.h"
#include "game/osk.h"
#include "game/play_options.h"
#include "game/profiler.h"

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
// ("data\\local\\video\\act02start640x292.bik" -> "Act II"); one not known is
// shown by its file name without the size and extension.
std::string video_title(const std::string &file);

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
