// The app's presentation: an rt::Frame to the screens (src/app/ctr_present.cpp).
//
// Moved out of src/app/ctr_game.cpp (issue #206): everything that takes a
// frame to the screens stands here, on its own, knowing nothing of the guest
// (no d2rt::Cpu, no game/d2_*.h, no plugy; of the runtime only rt_frame.h, for
// its Frame). The shell (ctr_game.cpp) hands in what the guest's account of a
// frame needs and the options the presentation reads, as values (Options) and
// callbacks (Hooks), and reads the presentation's counters for the INFO tab
// and the log.
//
// The top screen shows the frame stretched over the whole screen, filtered
// (draw_stretched), or over the screen's 800 half-width columns (the wide
// mode, draw_stretched_wide), or as a 1:1 400x240 window around the cursor
// (draw_window), or in 3D, an eye each (draw_stereo, game/stereo_draw.h); a
// cinematic arrives as YUV and is drawn the same way (draw_yuv). The frame is
// staged and drawn on the render thread on core 2 while the game works on its
// next frame; with no second core, on the game's thread. The bottom screen is
// the shell's (game/second_screen.h stays with it: that header reads the
// guest); this unit stages and draws it through Hooks.
#ifndef D2_APP_CTR_PRESENT_H
#define D2_APP_CTR_PRESENT_H

#include "runtime/rt_frame.h"  // rt::Frame: the only runtime header this unit knows
#include "game/stereo.h"       // game::StereoTags (platform-neutral)

#include <atomic>
#include <cstdint>
#include <functional>

namespace present {

// The options the presentation reads, written by the shell (ctr_game.cpp) as
// they change. The fields the render thread reads are atomic; the rest are the
// game's thread's own.
struct Options {
    bool zoom = false;               // the top screen's 1:1 window around the cursor (Select)
    int cursor_x = 0, cursor_y = 0;  // the cursor, for the window
    std::atomic<bool> wide{false};         // the 800-column mode asked for (the OPTIONS page, issue #170)
    std::atomic<bool> stereo{false};       // the 3D mode asked for (the wide row's second state)
    std::atomic<int> stereo_mode{game::kStereoCutouts};
    std::atomic<int> stereo_max{8};
    std::atomic<bool> stereo_world{false}; // the frame is the world with no panel over it: depth applies
    std::atomic<bool> lock_on{false};      // the frame lock (issue #86)
    std::atomic<bool> lock_in_game{false}; // the lock only in game: the menus and cinematics keep the host's pace
    bool lock_test = false;          // locktest= in settings.txt: the lock against the host's clock (Azahar)
    bool copy_check = false;         // copycheck= in settings.txt: set before the render thread starts
};

// The timestamps the draw-phases diagnostic reads, filled by before_stage.
struct PhaseMarks {
    uint64_t automap_us = 0;   // after the frame's size and the automap and menus reads
    uint64_t trace_us = 0;     // after the frame trace's sample
};

// The staged frame, for the bottom screen's draw (game::draw_bottom stays with
// the shell: its view's type lives in game/second_screen.h).
struct BottomFrame {
    const uint8_t *pixels;   // the staged frame's indices (null for a cinematic)
    int width, height;
    const uint16_t *pal565;  // the staged palette, RGB565
};

// What the bottom screen's draw did.
struct BottomDraw {
    bool drawn = false;            // the staged view was drawn
    bool double_buffered = false;  // the bottom screen is double-buffered
};

// The staged frame, for the shell's screenshot save (shot::save stays with it).
struct StagedShot {
    const uint8_t *pixels;
    uint32_t width, height;
    const uint32_t *palette;
    bool yuv;
    uint32_t display_height;
};

// The hitch counters' window (issue #19): the intervals between presents by
// length, and the longest.
struct HitchCounts {
    uint32_t frames[4] = {};   // intervals of <=50, <=100, <=250, >250 ms
    uint32_t longest_ms = 0;
};

// The render thread's window since the last take: each frame's time on the
// screen in refreshes, the swaps' phases, the draw log, and the options' state
// as the log lines read them.
struct ScreenWindow {
    uint32_t shown[4] = {};
    uint32_t held = 0;
    uint32_t edge = 0, edge_held = 0;   // ready in the last 2 ms before a refresh, and of those held
    uint32_t phase[4] = {};             // swaps by where in a refresh they fell
    uint64_t span_us = 0;               // the frames' times on the screen, added up
    uint32_t refreshes = 0;             // and in refreshes
    uint32_t draw_frames = 0, draw_us = 0, draw_wide = 0, draw_stereo = 0;
    bool screen50 = false;
    int stereo_mode = 0, stereo_max = 0;
    uint32_t stereo_slider = 0;
    bool lock_on = false, lock_test = false;
    uint32_t lock_pushes = 0;
};

// The shell's own parts of a present, and what the guest's account of the
// frame needs. Set by ctr_game.cpp (set_hooks) before the first frame; called
// on the threads noted at each.
struct Hooks {
    // The guest's account of the frame, at the top of present, before the last
    // frame's copy is waited for (the tiles read ahead, the draw-miss fetch,
    // the bot port's frame). Game thread.
    std::function<void(const rt::Frame &f)> guest_frame;

    // The shell's account of the frame, after the present's own timing and
    // before it is staged: the frame's size given to the controls and the
    // second screen, the automap and menus reads, the option rows (the
    // screen's refresh, GAMEPLAY, wide and 3D, the frame lock, the aot mode,
    // the sound limiter, the native decoder), the floor queue's row, the frame
    // trace's sample, and the depth tags' natives placed or removed.
    // `present_us` is the present's own timestamp (the frame trace's sample
    // reads it); `marks` takes the draw-phases diagnostic's timestamps. Game
    // thread.
    std::function<void(const rt::Frame &f, uint64_t present_us, PhaseMarks &marks)> before_stage;

    // The depth tags of the frame being staged (game::depth_tags_take): into
    // `tags` when the frame is taken by the render thread (`taken`), into a
    // throwaway when it is skipped. False: no tags. Game thread.
    std::function<bool(game::StereoTags &tags, bool taken)> take_depth_tags;

    // The renderer guard (game::renderer_guard), armed with copy_wait for a
    // frame the render thread copies; false: the guard would not arm, so the
    // frame is copied at once. Game thread.
    std::function<bool()> arm_renderer_guard;
    // The guard lifted once the copy is done (game::renderer_unguard). Either
    // thread.
    std::function<void()> lift_renderer_guard;

    // copycheck: the render thread's copy differs from the frame at present.
    // Game thread.
    std::function<void(uint32_t bad)> copycheck_changed;

    // The bottom screen's view for the frame being staged (the second
    // screen's stage, a cinematic's panel, the keyboard's dirty clear). Game
    // thread.
    std::function<void(const rt::Frame &f)> stage_bottom;
    // The staged view drawn into the bottom screen. Render thread, or the
    // game's with no render thread.
    std::function<BottomDraw(const BottomFrame &frame)> draw_bottom_view;

    // The screenshot request, taken at staging (L+R+Select, a script's): the
    // request and its result stay with the shell. Game thread.
    std::function<bool()> take_shot_request;
    // The staged frame saved as a screenshot, after it is drawn. Render
    // thread, or the game's with no render thread.
    std::function<void(const StagedShot &shot)> save_shot;

    // The INFO tab's stats, once a second. Game thread.
    std::function<void(float fps, float draw_ms, float worst_ms)> show_stats;

    // After the frame is staged or skipped: the draw-phases diagnostic, with
    // the present's phases in us (the automap and menus reads; the copy; the
    // bottom screen's staging; the rest). Game thread.
    std::function<void(const rt::Frame &f, uint64_t automap_us, uint64_t copy_us, uint64_t bottom_us,
                       uint64_t rest_us)>
        after_stage;

    // The game's clock moved ahead (rt::advance_guest_clock), by the frame
    // lock. Render thread.
    std::function<void(uint32_t us)> advance_guest_clock;

    // A line for the screen and the log (status). Any thread.
    std::function<void(const char *line)> show_status;
};

// The options, written by the shell as they change.
Options &options();
// The shell's parts of a present. Once, before the first frame.
void set_hooks(const Hooks &hooks);

// The runtime's present callback: a frame to the screens.
void present_frame(const rt::Frame &f);

// The render thread on core 2 (core 1 at a 30% share, failing that the game's
// thread draws).
void start_render_thread();
void stop_render_thread();
int render_core();    // the core drawing frames (-1: the game's thread)
bool render_thread_running();   // the render thread exists (the startup console's bottom-screen present)
bool render_busy();

// The host's clock, us.
uint64_t host_us();
// A colour in RGB565.
inline uint16_t rgb565(uint32_t r, uint32_t g, uint32_t b) { return (uint16_t)(((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3)); }

// The top screen's refresh (the 50 Hz option): 1 as asked, 0 left as it was
// (VTotal none of the values known), -1 GSP refused.
int screen_hz_set(bool fifty);
bool screen50_now();      // the screen runs at 50 Hz now
uint32_t vtotal_read();   // VTotal as last read (0: not yet, ~0: the read failed)

// The copy wait, for the renderer guard the shell arms with it.
void copy_wait();

// The presentation's counters, for the shell's diagnostics (the INFO tab,
// game.log's heartbeat lines, the frame trace). The take* ones exchange the
// counter, as the heartbeat does.
uint32_t frames_skipped();
uint32_t total_frames();
uint32_t take_copy_wait_us();
HitchCounts take_hitch_counts();
ScreenWindow take_screen_window();
void reset_present_clock();   // a HOME round trip: the time away is not a frame

}  // namespace present

#endif
