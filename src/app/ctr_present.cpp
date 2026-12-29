// The app's presentation: an rt::Frame to the screens. Moved out of
// src/app/ctr_game.cpp (issue #206): the scalers, the staged frame and its
// copies, the render thread on core 2, the screen's refresh and the frame
// lock, and what present() does that is the shell's. Nothing of the guest is
// included (see ctr_present.h); what the guest's account of a frame needs
// comes in as Hooks, the options as Options, both set by ctr_game.cpp.
#include "app/ctr_present.h"

#include "game/stereo_draw.h"   // game::stereo_draw: the 3D scaler (platform-neutral, all in the header)

#include <3ds.h>

#include <atomic>
#include <cstddef>
#include <cstdio>
#include <cstring>
#include <vector>

namespace present {
namespace {

Options g_options;
Hooks g_hooks;

// The palettes, made from the staged frame's palette at each draw (draw_staged).
uint16_t g_pal565[256];
// The palette with each channel in its own 10-bit field (r << 20 | g << 10 | b),
// so four entries sum in plain adds without carries between channels: the
// 2x2 filter then costs four table loads and three adds per output pixel.
uint32_t g_pal_wide[256];

// The time one frame took to draw (both screens and the swap's wait): the
// INFO tab's, and game.log's "[rt] screen:" line, which says for how many
// frames and whether in wide mode (issue #170: off against on, on a console).
std::atomic<uint32_t> g_draw_log_us{0}, g_draw_log_frames{0}, g_draw_log_wide{0}, g_draw_log_stereo{0};

// The present's own timing: the INFO tab's window, and the hitch counters
// (issue #19), per heartbeat window: the intervals between presents by length,
// and the longest, from the timestamp present_frame takes anyway.
struct Timing {
    uint64_t window_start_ms = 0;   // host clock
    uint32_t frames = 0;            // presents in this window
    uint64_t draw_us = 0;           // time spent drawing them
    uint64_t last_present_us = 0;
    uint64_t worst_gap_us = 0;      // longest time between two presents
    uint32_t total_frames = 0;
} g_timing;
HitchCounts g_hitch;   // the window so far

void note_draw(uint64_t us)
{
    g_timing.draw_us += us;
    g_draw_log_us.fetch_add((uint32_t)us, std::memory_order_relaxed);
    g_draw_log_frames.fetch_add(1, std::memory_order_relaxed);
    if (g_options.stereo.load(std::memory_order_relaxed))
        g_draw_log_stereo.fetch_add(1, std::memory_order_relaxed);
    else if (g_options.wide.load(std::memory_order_relaxed))
        g_draw_log_wide.fetch_add(1, std::memory_order_relaxed);
}

void update_stats()
{
    const uint64_t now = host_us() / 1000;
    if (!g_timing.window_start_ms)
        g_timing.window_start_ms = now;
    const uint64_t span = now - g_timing.window_start_ms;
    if (span < 1000)
        return;
    const float fps = g_timing.frames * 1000.0f / span;
    const float draw = g_timing.frames ? g_timing.draw_us / 1000.0f / g_timing.frames : 0;
    g_hooks.show_stats(fps, draw, g_timing.worst_gap_us / 1000.0f);
    g_timing.window_start_ms = now;
    g_timing.frames = 0;
    g_timing.draw_us = 0;
    g_timing.worst_gap_us = 0;
}

// ---- top screen ----------------------------------------------------------------------

// The framebuffer is column-major (the LCD is mounted rotated): pixel (x, y)
// of the 400x240 top screen is at [x * 240 + (239 - y)].

// The whole frame over the whole screen. Each output pixel averages the 2x2
// block of source pixels at its position, so thin text strokes survive the
// 2.5:1 vertical step. Rows outer: each pass reads two source rows in order.
void draw_stretched(uint16_t *fb, const rt::Frame &f)
{
    static int sx[400];
    static uint32_t sx_width = 0;
    if (sx_width != f.width) {
        sx_width = f.width;
        for (int x = 0; x < 400; x++) {
            sx[x] = x * (int)f.width / 400;
            if (sx[x] + 1 >= (int)f.width)
                sx[x] = (int)f.width - 2;
        }
    }
    for (int y = 0; y < 240; y++) {
        const int sy = y * (int)f.height / 240;
        const uint8_t *r0 = f.pixels + (ptrdiff_t)sy * f.stride;
        const uint8_t *r1 = sy + 1 < (int)f.height ? r0 + f.stride : r0;
        uint16_t *out = fb + (239 - y);
        for (int x = 0; x < 400; x++, out += 240) {
            const int i = sx[x];
            const uint32_t sum = g_pal_wide[r0[i]] + g_pal_wide[r0[i + 1]] + g_pal_wide[r1[i]] + g_pal_wide[r1[i + 1]];
            // sum = 4r << 20 | 4g << 10 | 4b: the top 5/6/5 bits of each average.
            *out = (uint16_t)(((sum >> 14) & 0xF800) | ((sum >> 9) & 0x07E0) | ((sum >> 5) & 0x001F));
        }
    }
}

// The same over the screen's 800 columns (its wide mode, issue #170: pixel
// (x, y) of 800x240 at [x * 240 + (239 - y)], each half as wide as it is
// tall). Down, the two source rows at the pixel's position are averaged, as
// above; a 600-row frame has all of its rows weighed in (above, two rows in
// five are passed over). Across, an 800 wide frame goes column for column; a narrower one
// is blended between its two nearest columns in quarters (640: the 5:4 step
// is s0, (s0 + 3 s1) / 4, (s1 + s2) / 2, (3 s2 + s3) / 4, s3). A row's
// column sums are made once (two table loads a source pixel), then spread.
// Eight rows are made at a time and then written a column at a time: the
// screen's memory is column-major, so a band's eight pixels of a column
// lie together in it, where row by row each pixel is in a cache line of
// its own (192,000 of them a frame).
void draw_stretched_wide(uint16_t *fb, const rt::Frame &f)
{
    constexpr int kBand = 8;   // 240 = 30 bands
    static uint16_t idx[800];
    static uint8_t wgt[800];
    static uint32_t sums[801];
    static uint16_t rows[kBand][800];
    static uint32_t for_width = 0;
    const int w = (int)f.width < 800 ? (int)f.width : 800;
    const bool five = f.height == 600;   // 2.5 rows a screen row: the menus, and the game at 800x600
    if (for_width != f.width) {
        for_width = f.width;
        for (int x = 0; x < 800; x++) {
            // The source position of the pixel's middle, in eighths of a column.
            int pos = ((2 * x + 1) * w * 4) / 800 - 4;
            pos = pos < 0 ? 0 : pos;
            int i = pos / 8, q = ((pos % 8) + 1) / 2;   // quarters, rounded
            if (q == 4)
                i++, q = 0;
            if (i >= w - 1)
                i = w - 1, q = 0;
            idx[x] = (uint16_t)i;
            wgt[x] = (uint8_t)q;
        }
    }
    for (int y0 = 0; y0 < 240; y0 += kBand) {
        for (int r = 0; r < kBand; r++) {
            if (five) {
                // 600 rows: screen row y is source rows [2.5 y, 2.5 y + 2.5), so
                // two whole rows and half of a third, in fifths (2, 2, 1 or 1,
                // 2, 2). A channel's sum is up to 5 * 255: red and blue in one
                // word and green in another, then each times 2/5 into the form
                // of the two-row sum.
                const int y = y0 + r, k = (5 * y) / 2;
                const uint8_t *s0 = f.pixels + (ptrdiff_t)k * f.stride, *s1 = s0 + f.stride, *s2 = s1 + f.stride;
                const uint32_t w0 = (y & 1) ? 1 : 2, w2 = 3 - w0;
                for (int i = 0; i < w; i++) {
                    const uint32_t a = g_pal_wide[s0[i]], b = g_pal_wide[s1[i]], c = g_pal_wide[s2[i]];
                    const uint32_t rb = (a & 0x0FF000FF) * w0 + (b & 0x0FF000FF) * 2 + (c & 0x0FF000FF) * w2;
                    const uint32_t g = ((a >> 10) & 0xFF) * w0 + ((b >> 10) & 0xFF) * 2 + ((c >> 10) & 0xFF) * w2;
                    sums[i] = ((((rb >> 20) * 13108) >> 15) << 20) | (((g * 13108) >> 15) << 10) |
                              (((rb & 0x7FF) * 13108) >> 15);
                }
            } else {
                const int sy = (y0 + r) * (int)f.height / 240;
                const uint8_t *r0 = f.pixels + (ptrdiff_t)sy * f.stride;
                const uint8_t *r1 = sy + 1 < (int)f.height ? r0 + f.stride : r0;
                for (int i = 0; i < w; i++)
                    sums[i] = g_pal_wide[r0[i]] + g_pal_wide[r1[i]];   // 2r << 20 | 2g << 10 | 2b
            }
            sums[w] = sums[w - 1];
            uint16_t *out = rows[r];
            if (w == 800) {
                for (int x = 0; x < 800; x++) {
                    const uint32_t s = sums[x];
                    out[x] = (uint16_t)(((s >> 13) & 0xF800) | ((s >> 8) & 0x07E0) | ((s >> 4) & 0x001F));
                }
                continue;
            }
            for (int x = 0; x < 800; x++) {
                // Red and blue in one word and green in another: times four, a
                // field is 11 bits and would run into its neighbour.
                const uint32_t a = sums[idx[x]], b = sums[idx[x] + 1], q = wgt[x];
                const uint32_t rb = (a & 0x3FF003FF) * (4 - q) + (b & 0x3FF003FF) * q;
                const uint32_t g = (a & 0x000FFC00) * (4 - q) + (b & 0x000FFC00) * q;
                out[x] = (uint16_t)(((rb >> 15) & 0xF800) | ((g >> 10) & 0x07E0) | ((rb >> 6) & 0x001F));
            }
        }
        uint16_t *col = fb + (239 - (y0 + kBand - 1));   // pixel (0, the band's last row): the band's lowest address
        for (int x = 0; x < 800; x++, col += 240)
            for (int r = 0; r < kBand; r++)
                col[kBand - 1 - r] = rows[r][x];
    }
}

// A 400x240 window of the frame at 1:1, centred on the cursor. In wide mode
// (issue #170) each column is written twice: a source pixel as wide as it
// is tall is two of the screen's, so 1:1 has nothing to gain from them.
void draw_window(uint16_t *fb, const rt::Frame &f, int cx, int cy, bool wide)
{
    int left = cx - 200, top = cy - 120;
    left = left < 0 ? 0 : left > (int)f.width - 400 ? (int)f.width - 400 : left;
    top = top < 0 ? 0 : top > (int)f.height - 240 ? (int)f.height - 240 : top;
    for (int x = 0; x < 400; x++) {
        uint16_t *const first = fb + (wide ? 2 * x : x) * 240;
        uint16_t *col = first + 239;
        const uint8_t *src = f.pixels + (ptrdiff_t)top * f.stride + left + x;
        for (int y = 0; y < 240; y++, src += f.stride)
            *col-- = g_pal565[*src];
        if (wide)
            std::memcpy(first + 240, first, 240 * sizeof(uint16_t));
    }
}

// The 3D experiment: the frame for an eye each of 400x240 (game/stereo_draw.h
// has the scaler, so that the lane draws the same pictures). `depth` is how
// far apart the frame's top row is, in 1/256 of a screen pixel. `right`
// null: one picture, for both eyes. `tags`: the frame's depth tags, for the
// cut-out modes (null: none).
void draw_stereo(uint16_t *left, uint16_t *right, const rt::Frame &f, int mode, int depth, const game::StereoTags *tags)
{
    const game::StereoFrame sf{f.pixels, (int)f.width, (int)f.height, (ptrdiff_t)f.stride};
    if (game::stereo_draw(left, right, sf, g_pal_wide, mode, depth, tags))
        return;
    draw_stretched(left, f);   // a frame of another size: as the 400-column mode draws it, flat
    if (right)
        std::memcpy(right, left, 400 * 240 * sizeof(uint16_t));
}

// A cinematic's YUV 4:2:0 frame, scaled to fit the screen with its aspect
// ratio (640x292: 400x182; 640x480: 320x240) on black. Each output pixel
// averages a 2x2 block of luma and takes the chroma under it; BT.601
// limited range through tables. The rows outer, as in draw_stretched.
struct YuvTables {
    int32_t y[256], rv[256], gu[256], gv[256], bu[256];
    uint16_t r[1024], g[1024], b[1024];   // clamped 0..255, then placed in RGB565; index + 512
    YuvTables()
    {
        for (int i = 0; i < 256; i++) {
            y[i] = 298 * (i - 16) + 128;   // 1.164 (Y - 16), with the rounding of the >> 8 below
            rv[i] = 409 * (i - 128);
            gu[i] = -100 * (i - 128);
            gv[i] = -208 * (i - 128);
            bu[i] = 516 * (i - 128);
        }
        for (int i = 0; i < 1024; i++) {
            const int v = i - 512 < 0 ? 0 : i - 512 > 255 ? 255 : i - 512;
            r[i] = (uint16_t)((v >> 3) << 11);
            g[i] = (uint16_t)((v >> 2) << 5);
            b[i] = (uint16_t)(v >> 3);
        }
    }
};

void draw_yuv(uint16_t *fb, const uint8_t *const plane[3], const uint32_t stride[3], uint32_t width, uint32_t height,
              uint32_t display_height, bool wide)
{
    static const YuvTables t;
    static uint16_t sx[800];
    static uint8_t sq[800];
    // The screen's columns: 800 in wide mode (issue #170), each half as wide.
    const int cols = wide ? 800 : 400;
    std::memset(fb, 0, (size_t)cols * 240 * sizeof(uint16_t));
    // Fit width x display_height into the screen's 400x240 (5:3).
    int ow = cols, oh = (int)(display_height * 400 / width);
    if (oh > 240)
        oh = 240, ow = (int)(width * 240 / display_height) * (cols / 400);
    const int x0 = (cols - ow) / 2, y0 = (240 - oh) / 2;
    for (int x = 0; x < ow; x++) {
        if (ow > (int)width) {
            // More columns than the luma has (640 over 800): between its two
            // nearest, in quarters, as draw_stretched_wide does.
            int pos = ((2 * x + 1) * (int)width * 4) / ow - 4;
            pos = pos < 0 ? 0 : pos;
            int i = pos / 8, q = ((pos % 8) + 1) / 2;
            if (q == 4)
                i++, q = 0;
            if (i + 1 >= (int)width)
                i = (int)width - 2, q = 4;
            sx[x] = (uint16_t)i;
            sq[x] = (uint8_t)q;
        } else {
            int i = x * (int)width / ow;   // fewer: the two under the pixel, averaged
            if (i + 1 >= (int)width)
                i = (int)width - 2;
            sx[x] = (uint16_t)i;
            sq[x] = 2;
        }
    }
    for (int y = 0; y < oh; y++) {
        const int sy = y * (int)height / oh;
        const uint8_t *r0 = plane[0] + (size_t)sy * stride[0];
        const uint8_t *r1 = sy + 1 < (int)height ? r0 + stride[0] : r0;
        const uint8_t *u = plane[1] + (size_t)(sy >> 1) * stride[1], *v = plane[2] + (size_t)(sy >> 1) * stride[2];
        uint16_t *out = fb + (size_t)x0 * 240 + (239 - (y0 + y));
        for (int x = 0; x < ow; x++, out += 240) {
            const int i = sx[x], q = sq[x], c = (i + (q > 2)) >> 1;
            const int yy = t.y[((r0[i] + r1[i]) * (4 - q) + (r0[i + 1] + r1[i + 1]) * q + 4) >> 3];
            const int cu = u[c], cv = v[c];
            *out = (uint16_t)(t.r[512 + ((yy + t.rv[cv]) >> 8)] | t.g[512 + ((yy + t.gu[cu] + t.gv[cv]) >> 8)] |
                              t.b[512 + ((yy + t.bu[cu]) >> 8)]);
        }
    }
}

// ---- the render thread -----------------------------------------------------------
//
// Converting and scaling a frame for the top screen costs ~6 ms on the
// console's game core. On a New 3DS it runs on another core instead: present_frame
// copies the frame (indices + palette, ~0.5 MB) and returns, and this thread
// draws it while the game works on its next frame. A frame that arrives while
// the previous one is still being drawn is skipped on screen (never waited for).

struct Staged {
    std::vector<uint8_t> pixels;   // indices, or a cinematic's Y, U, V planes one after the other
    uint32_t width = 0, height = 0;
    uint32_t palette[256];
    bool zoom;
    int cursor_x, cursor_y;
    bool yuv = false;
    uint32_t display_height = 0;
    bool shot = false;   // also save this frame to the Camera album
    game::StereoTags tags;     // the 3D experiment: the frame's depth tags (depth_tags.h), when has_tags
    bool has_tags = false;
};
Staged g_staged;
LightEvent g_render_go;
volatile bool g_render_busy = false, g_render_quit = false;
Thread g_render_thread = nullptr;
int g_render_core = -1;                 // the core drawing frames (-1: the game's thread)
volatile uint32_t g_frames_skipped = 0; // frames not shown: the previous one was still drawing

// The frame's copy on the second core (issue #80): with "draw on core 2",
// present_frame leaves the frame in the game's buffer and the render thread
// copies it first thing. The game draws into the buffer only through its
// renderer, guarded until the copy is done (game::renderer_guard, armed by the
// shell's arm_renderer_guard hook): a call into it waits in copy_wait(). The
// render thread lifts the guard as soon as it has copied. "copycheck=1" in
// settings.txt (Azahar): at the next present, the buffer the copy was made
// from is compared with the copy, and a frame the game changed outside its
// renderer before the copy is logged (the shell's copycheck_changed hook).
std::atomic<int> g_copy_state{0};   // 0 none, 1 asked for, 3 being copied, 2 done
const uint8_t *g_copy_src = nullptr;
int32_t g_copy_stride = 0;
LightEvent g_copy_event;
uint64_t g_copy_wait_us = 0;        // since the frame trace's last frame
uint32_t g_copy_changed = 0;        // copycheck: the mismatches logged
std::atomic<uint32_t> g_copy_bad{0};   // copycheck: copies that differ from the frame at present
std::vector<uint8_t> g_copy_ref;    // copycheck: the frame as present saw it

void copy_frame_now()
{
    Staged &st = g_staged;
    for (uint32_t y = 0; y < st.height; y++)
        std::memcpy(&st.pixels[(size_t)y * st.width], g_copy_src + (ptrdiff_t)y * g_copy_stride, st.width);
}

// Screenshots (L+R+Select): the request rides on the next staged frame, and
// the thread that draws it saves it after drawing, so the picture is the one
// on screen (the shell's save_shot hook: encoding and writing take a moment,
// while the screen holds that frame). The result is shown by the game's
// thread (poll): the console is not thread-safe.
void save_staged_shot()
{
    Staged &st = g_staged;
    if (!st.shot)
        return;
    st.shot = false;
    g_hooks.save_shot(StagedShot{st.pixels.data(), st.width, st.height, st.palette, st.yuv, st.display_height});
}

// ---- the top screen's refresh (port_options.h's kPortScreen50) --------------------
//
// The top LCD refreshes at 59.83 Hz, and a swap shows at the next refresh:
// the game's 25 frames a second each stay on it for two or three refreshes,
// 33 or 50 ms, however evenly they come. At 50 Hz each can stay exactly two.
// The rate is the LCD's pixel clock over its line count (PDC0's VTotal, GSP
// register 0x400424, 0x10400424 physical): 413 (the console's own) gives
// 59.83 Hz, 494 gives 50.04 Hz. Only that register changes, and only from
// 413: anything else read there is left alone. The HOME menu, sleep and the
// game's end get 413 back (apt_hook, main), and a return gets 50 Hz again.
constexpr u32 kPdcTopVTotal = 0x400424;
constexpr u32 kVTotal60 = 413, kVTotal50 = 494;
// The wide mode's own (issue #170), as read on a New 3DS XL (event
// 982c0e69): 827, and 989 for 50 Hz by the same ratio (827 * 494 / 413 =
// 989.2; 989 lines are 19,987 us where 494 of the 400-column mode's are
// 19,991). A value that is none of the four is left alone and logged.
constexpr u32 kVTotalWide60 = 827, kVTotalWide50 = 989;
constexpr uint64_t kRefresh60Us = 16713, kRefresh50Us = 19983;
u32 g_vtotal_read = 0;            // VTotal as last read (0: not yet, ~0: the read failed)
std::atomic<bool> g_screen50{false};   // the screen runs at 50 Hz now
LightLock g_screen_lock;          // the game's thread and APT's

// What the render thread saw of the screen since the last heartbeat: each
// frame's time on it in refreshes (1, 2, 3, 4 or more), the frames it held
// back a refresh (ready too early at 50 Hz), and the refreshes' own length.
struct Glass {
    uint32_t shown[4] = {};
    uint32_t held = 0;
    uint32_t edge = 0, edge_held = 0;   // ready in the last 2 ms before a refresh, and of those held
    uint32_t phase[4] = {};   // swaps by where in a refresh they fell: 0-5, 5-10, 10-15, 15-20 ms (frame_lock)
    uint64_t span_us = 0;    // the frames' times on the screen, added up
    uint32_t refreshes = 0;  // and in refreshes
};
Glass g_glass;
LightLock g_glass_lock;
uint64_t g_last_shown_us = 0;   // the render thread's: the refresh that showed its last frame
bool g_swapped = false, g_swap_held = false, g_swap_edge = false;   // the render thread's: a swap not yet seen on the screen
int g_swap_phase = -1;   // the render thread's: the swap's quarter of a refresh (frame_lock), -1 none
std::atomic<uint32_t> g_stereo_slider{0};   // the render thread's: the 3D slider as last read (smoothed, 0..256)

// The frame lock (issue #86). The game starts a frame when its clock passes
// the next 40 ms; a refresh pair at 50 Hz is 39.97 ms, so the point of a
// refresh where its frames are swapped drifts through the refresh, and a
// frame swapped just before a refresh's end is shown one refresh early or
// late (the 1-and-3 pairs, in bursts every half minute in 3DS-D2-1A). The
// lock keeps the swaps in the middle of a refresh by moving the game's
// clock ahead a little each frame (the shell's advance_guest_clock hook):
// never back, at most 80 us a frame (0.2%). With no push the swaps drift
// later by about 34 us a frame; the most push moves them earlier by about 46.
//
// locktest=1 in settings.txt (Azahar, which keeps 59.83 Hz) measures the
// swaps against a 50 Hz lattice of the host's clock instead of the screen.
int32_t g_lock_err_us = 0;    // the render thread's: where the swaps fall from a refresh's middle, averaged
uint64_t g_lock_last_us = 0;  // the render thread's: the last swap
std::atomic<uint32_t> g_lock_pushes{0};   // frames the clock was moved for

void frame_lock(uint64_t now)
{
    const uint64_t ref = g_options.lock_test ? 0 : g_last_shown_us;
    if (!g_options.lock_test && (!ref || !g_screen50.load(std::memory_order_acquire)))
        return;
    const int32_t phase = (int32_t)((now - ref) % kRefresh50Us);
    g_swap_phase = phase * 4 / (int32_t)kRefresh50Us;
    if (!g_options.lock_on.load(std::memory_order_relaxed) || !g_options.lock_in_game.load(std::memory_order_relaxed))
        return;
    // Late in the refresh (positive) pushes harder. Averaged over about 16
    // frames: one frame's swap moves with what it drew. Only frames 35-45 ms
    // after the last one count: after a late frame the game catches up, and
    // those come at any point of a refresh (Azahar running behind: the lock
    // drifted round the refresh instead of holding). One far off counts as
    // 3 ms off at the most.
    const uint64_t gap = now - g_lock_last_us;
    g_lock_last_us = now;
    if (gap >= 35000 && gap <= 45000) {
        int32_t err = phase - (int32_t)kRefresh50Us / 2;
        err = err < -3000 ? -3000 : err > 3000 ? 3000 : err;
        g_lock_err_us += (err - g_lock_err_us) / 16;
    }
    int32_t push = 40 + g_lock_err_us / 40;
    push = push < 0 ? 0 : push > 80 ? 80 : push;
    if (push) {
        g_hooks.advance_guest_clock((uint32_t)push);
        g_lock_pushes.fetch_add(1, std::memory_order_relaxed);
    }
}

// The top screen, and the bottom one when it was drawn: once double-buffered,
// swapping the bottom without a draw would show the older of its two buffers.
// At 50 Hz, on the render thread, a frame ready less than a refresh after
// the last was shown waits for one more, so that each frame stays two
// refreshes (the game's frames come 35 and 45 ms apart as often as 40: it
// catches up on a late one). The slack is the render thread's wake after
// the refresh, which g_last_shown_us carries: 2 ms of it let a frame ready
// 18-20 ms after the last through, onto the next refresh, so that the last
// stayed one refresh and a 3 came beside it (3DS-D2-19, issue #84).
constexpr uint64_t kHoldSlackUs = 300;
void swap_screens(bool bottom_drawn, bool bottom_double)
{
    g_swap_held = g_swap_edge = false;
    g_swap_phase = -1;
    if (g_render_thread)
        frame_lock(host_us());
    if (g_render_thread && g_screen50.load(std::memory_order_acquire) && g_last_shown_us) {
        const uint64_t e = host_us() - g_last_shown_us;
        g_swap_edge = e + 2000 >= kRefresh50Us && e < kRefresh50Us;
        if (e + kHoldSlackUs < kRefresh50Us) {
            gspWaitForVBlank();
            g_swap_held = true;
        }
    }
    gfxScreenSwapBuffers(GFX_TOP, true);
    if (bottom_drawn || !bottom_double)
        gfxScreenSwapBuffers(GFX_BOTTOM, false);
    g_swapped = g_render_thread != nullptr;
}

// The render thread, its frame handed back (g_render_busy cleared, so
// present_frame never skips a frame for this): it waits for the refresh that shows
// the swap, so that its next frame is drawn in the buffer just taken off the
// screen, and counts how long the frame before stayed on it.
void await_shown()
{
    if (!g_swapped)
        return;
    g_swapped = false;
    const uint64_t refresh = g_screen50.load(std::memory_order_acquire) ? kRefresh50Us : kRefresh60Us;
    const bool held = g_swap_held, edge = g_swap_edge;
    const int phase = g_swap_phase;
    gspWaitForVBlank();
    const uint64_t t = host_us();
    if (g_last_shown_us) {
        const uint64_t span = t - g_last_shown_us;
        const uint32_t n = (uint32_t)((span + refresh / 2) / refresh);
        LightLock_Lock(&g_glass_lock);
        g_glass.shown[n < 1 ? 0 : n > 4 ? 3 : n - 1]++;
        g_glass.held += held;
        g_glass.edge += edge;
        g_glass.edge_held += edge && held;
        if (phase >= 0 && phase < 4)
            g_glass.phase[phase]++;
        if (n >= 1 && n <= 4) {
            g_glass.span_us += span;
            g_glass.refreshes += n;
        }
        LightLock_Unlock(&g_glass_lock);
    }
    g_last_shown_us = t;
}

void draw_staged()
{
    const Staged &st = g_staged;
    // The OPTIONS page's wide row (issue #170): the mode is the next
    // present's, and both of the screen's buffers already hold 800 columns
    // (libctru allocates them for the stereo pair).
    // The 3D experiment: libctru's top screen is 400 columns, 800 or 3D, one
    // of the three (gfxSetWide(false) would end 3D too), so only the setter
    // of the mode wanted is called. In 3D the right eye's 400 columns are the
    // buffer's second half.
    const bool stereo = g_options.stereo.load(std::memory_order_relaxed);
    const bool wide = !stereo && g_options.wide.load(std::memory_order_relaxed);
    if (stereo != gfxIs3D() || wide != gfxIsWide()) {
        if (stereo)
            gfxSet3D(true);
        else
            gfxSetWide(wide);
    }
    uint16_t *top = (uint16_t *)gfxGetFramebuffer(GFX_TOP, GFX_LEFT, nullptr, nullptr);
    uint16_t *right = stereo ? (uint16_t *)gfxGetFramebuffer(GFX_TOP, GFX_RIGHT, nullptr, nullptr) : nullptr;
    if (right == top)
        right = nullptr;
    // What the 3D draws with: the slider (0..256, eased by half a frame: it
    // is a potentiometer), and the depth's share (0..256), which goes to
    // nothing over five frames (200 ms) for a menu, a panel, a cinematic or
    // the 1:1 view, and back, so that the world does not jump.
    static int slider = 0, share = 0;
    int stereo_mode = game::kStereoFlat, depth = 0;
    if (right) {
        const int raw = (int)(osGet3DSliderState() * 256.0f + 0.5f);
        slider += (raw - slider) / 2 + ((raw - slider) % 2);
        g_stereo_slider.store((uint32_t)slider, std::memory_order_relaxed);
        stereo_mode = g_options.stereo_mode.load(std::memory_order_relaxed);
        const bool world = !st.yuv && !st.zoom && g_options.stereo_world.load(std::memory_order_relaxed);
        const int to = world && stereo_mode != game::kStereoFlat ? 256 : 0;
        share += to - share > 52 ? 52 : to - share < -52 ? -52 : to - share;
        depth = g_options.stereo_max.load(std::memory_order_relaxed) * slider * share / 256;   // 1/256 of a pixel
    } else {
        slider = share = 0;
    }
    // One picture for both eyes: drawn for the left, then copied.
    const auto both_eyes = [&] {
        if (right)
            std::memcpy(right, top, 400 * 240 * sizeof(uint16_t));
    };
    // The bottom screen is the shell's (its view's type lives in
    // game/second_screen.h, which reads the guest): drawn through the hook.
    const BottomFrame bf{st.yuv ? nullptr : st.pixels.data(), (int)st.width, (int)st.height, g_pal565};
    BottomDraw bottom;
    if (st.yuv) {
        const uint32_t cw = (st.width + 1) / 2, ch = (st.height + 1) / 2;
        const uint8_t *planes[3] = {st.pixels.data(), st.pixels.data() + (size_t)st.width * st.height,
                                    st.pixels.data() + (size_t)st.width * st.height + (size_t)cw * ch};
        const uint32_t strides[3] = {st.width, cw, cw};
        draw_yuv(top, planes, strides, st.width, st.height, st.display_height, wide);
        both_eyes();
        bottom = g_hooks.draw_bottom_view(bf);
        gfxFlushBuffers();
        swap_screens(bottom.drawn, bottom.double_buffered);
        return;
    }
    for (int i = 0; i < 256; i++) {
        const uint32_t p = st.palette[i], r = (p >> 16) & 0xFF, g = (p >> 8) & 0xFF, b = p & 0xFF;
        g_pal_wide[i] = (r << 20) | (g << 10) | b;
        g_pal565[i] = rgb565(r, g, b);
    }
    rt::Frame f;
    f.pixels = st.pixels.data();
    f.width = st.width;
    f.height = st.height;
    f.stride = (int32_t)st.width;
    f.palette = st.palette;
    if (st.zoom) {
        draw_window(top, f, st.cursor_x, st.cursor_y, wide);
        both_eyes();
    } else if (right) {
        // The flat check draws each eye, to cost what a depth does; with no
        // depth otherwise (the slider down, a menu) one picture is drawn.
        const game::StereoTags *tags = st.has_tags ? &st.tags : nullptr;
        if (stereo_mode == game::kStereoFlat || depth > 0) {
            draw_stereo(top, right, f, stereo_mode, depth, tags);
        } else {
            draw_stereo(top, nullptr, f, stereo_mode, 0, tags);
            both_eyes();
        }
    } else if (wide) {
        draw_stretched_wide(top, f);
    } else {
        draw_stretched(top, f);
    }
    bottom = g_hooks.draw_bottom_view(bf);
    gfxFlushBuffers();
    swap_screens(bottom.drawn, bottom.double_buffered);
}

void render_main(void *)
{
    for (;;) {
        LightEvent_Wait(&g_render_go);
        if (g_render_quit)
            break;
        int asked = 1;
        if (g_copy_state.compare_exchange_strong(asked, 3, std::memory_order_acq_rel)) {
            copy_frame_now();
            g_hooks.lift_renderer_guard();
            if (g_options.copy_check && g_copy_ref.size() == g_staged.pixels.size() &&
                std::memcmp(g_copy_ref.data(), g_staged.pixels.data(), g_copy_ref.size()))
                g_copy_bad.fetch_add(1, std::memory_order_release);
            g_copy_state.store(2, std::memory_order_release);
            LightEvent_Signal(&g_copy_event);
        }
        while (g_copy_state.load(std::memory_order_acquire) == 3)
            svcSleepThread(100000);   // the game's thread copying it (copy_wait): ~1 ms
        const uint64_t t0 = host_us();
        draw_staged();
        note_draw(host_us() - t0);
        save_staged_shot();
        __atomic_store_n(&g_render_busy, false, __ATOMIC_RELEASE);
        await_shown();
    }
}

}  // namespace

uint64_t host_us() { return svcGetSystemTick() / (SYSCLOCK_ARM11 / 1000000); }

// 1: as asked; 0: left as it was (VTotal is none of the values known); -1: GSP refused.
// The register is read each time: GSP writes the mode's own timing again
// when the top screen's mode changes (400 or 800 columns), so what was
// written last is not what is there (3DS-D2-1F's event 142ab11b: 50.01 Hz
// measured, then 59.5 Hz from the switch to 800 columns on, and after the
// switch back). And 413 written into the 800-column mode, for the HOME menu
// or at the end, left the top screen fading to grey.
int screen_hz_set(bool fifty)
{
    LightLock_Lock(&g_screen_lock);
    u32 v = 0;
    g_vtotal_read = R_SUCCEEDED(GSPGPU_ReadHWRegs(kPdcTopVTotal, &v, 4)) ? v : ~0u;
    const u32 own = (v == kVTotal60 || v == kVTotal50)           ? kVTotal60
                    : (v == kVTotalWide60 || v == kVTotalWide50) ? kVTotalWide60
                                                                 : 0;
    int r = 0;
    if (g_vtotal_read != ~0u && own) {
        u32 want = !fifty ? own : own == kVTotal60 ? kVTotal50 : kVTotalWide50;
        r = v == want || R_SUCCEEDED(GSPGPU_WriteHWRegs(kPdcTopVTotal, &want, 4)) ? 1 : -1;
        g_screen50.store(r > 0 ? fifty : v != own, std::memory_order_release);
    } else {
        g_screen50.store(false, std::memory_order_release);   // the mode's own rate, as far as is known
    }
    LightLock_Unlock(&g_screen_lock);
    return r;
}

void copy_wait()
{
    if (g_copy_state.load(std::memory_order_acquire) == 0)
        return;
    if (g_copy_state.load(std::memory_order_acquire) != 2) {
        const uint64_t t0 = host_us();
        // Not begun (the render thread still waiting for the screen's
        // refresh, await_shown): the game's thread copies it itself, ~1 ms,
        // instead of waiting up to a refresh.
        int asked = 1;
        if (g_copy_state.compare_exchange_strong(asked, 3, std::memory_order_acq_rel)) {
            copy_frame_now();
            g_hooks.lift_renderer_guard();
            g_copy_state.store(2, std::memory_order_release);
        }
        while (g_copy_state.load(std::memory_order_acquire) != 2)
            LightEvent_WaitTimeout(&g_copy_event, 1000000);
        g_copy_wait_us += host_us() - t0;
    }
    if (g_options.copy_check) {
        // The render thread's copy against the frame as present saw it.
        const uint32_t bad = g_copy_bad.load(std::memory_order_acquire);
        if (bad != g_copy_changed) {
            g_copy_changed = bad;
            g_hooks.copycheck_changed(bad);
        }
    }
    g_copy_state.store(0, std::memory_order_release);
}

void start_render_thread()
{
    LightEvent_Init(&g_render_go, RESET_ONESHOT);
    LightLock_Init(&g_glass_lock);
    LightLock_Init(&g_screen_lock);
    LightEvent_Init(&g_copy_event, RESET_ONESHOT);
    s32 prio = 0x30;
    svcGetThreadPriority(&prio, CUR_THREAD_HANDLE);
    // Core 2 exists on a New 3DS and is the application's to use; core 1 is
    // the system core, usable after the app gives it a CPU time share.
    for (int core : {2, 1}) {
        if (core == 1 && R_FAILED(APT_SetAppCpuTimeLimit(30)))
            continue;
        g_render_thread = threadCreate(render_main, nullptr, 32 * 1024, prio, core, false);
        if (g_render_thread) {
            g_render_core = core;
            break;
        }
    }
    char line[64];
    std::snprintf(line, sizeof line, "frame drawing: %s",
                  g_render_core >= 0 ? (g_render_core == 2 ? "core 2" : "core 1 (30%)") : "game thread (no second core)");
    g_hooks.show_status(line);
}

void stop_render_thread()
{
    if (!g_render_thread)
        return;
    g_render_quit = true;
    LightEvent_Signal(&g_render_go);
    threadJoin(g_render_thread, U64_MAX);
    threadFree(g_render_thread);
    g_render_thread = nullptr;
}

void present_frame(const rt::Frame &f)
{
    g_hooks.guest_frame(f);   // the guest's account of the frame, before the last frame's copy is waited for
    copy_wait();   // the last frame's copy, should the game not have drawn since
    const uint64_t t0 = host_us();
    if (g_timing.last_present_us) {
        const uint64_t gap = t0 - g_timing.last_present_us;
        if (gap > g_timing.worst_gap_us)
            g_timing.worst_gap_us = gap;
        const uint32_t ms = (uint32_t)(gap / 1000);
        g_hitch.frames[ms <= 50 ? 0 : ms <= 100 ? 1 : ms <= 250 ? 2 : 3]++;
        if (ms > g_hitch.longest_ms)
            g_hitch.longest_ms = ms;
    }
    g_timing.last_present_us = t0;
    g_timing.frames++;
    g_timing.total_frames++;
    PhaseMarks marks;
    g_hooks.before_stage(f, t0, marks);   // the shell's account of the frame, before it is staged
    const uint64_t t_trace = marks.trace_us;
    uint64_t t_copy = t_trace, t_bottom = t_trace;
    if (__atomic_load_n(&g_render_busy, __ATOMIC_ACQUIRE)) {
        g_frames_skipped++;   // the screen is still showing/drawing the last one
        game::StereoTags none;
        g_hooks.take_depth_tags(none, false);
    } else if (f.yuv[0]) {
        Staged &st = g_staged;
        st.has_tags = g_hooks.take_depth_tags(st.tags, false);
        const uint32_t cw = (f.width + 1) / 2, ch = (f.height + 1) / 2;
        st.yuv = true;
        st.width = f.width;
        st.height = f.height;
        st.display_height = f.display_height;
        st.shot = g_hooks.take_shot_request();
        // The bottom screen: the video's panel (issue #59), also over the
        // startup console for the logos before the game's first frame (the
        // shell's stage_bottom hook).
        g_hooks.stage_bottom(f);
        st.pixels.resize((size_t)f.width * f.height + 2 * (size_t)cw * ch);
        uint8_t *o = st.pixels.data();
        for (int p = 0; p < 3; p++) {
            const uint32_t w = p ? cw : f.width, rows = p ? ch : f.height;
            for (uint32_t y = 0; y < rows; y++, o += w)
                std::memcpy(o, f.yuv[p] + (size_t)y * f.yuv_stride[p], w);
        }
        if (g_render_thread) {
            __atomic_store_n(&g_render_busy, true, __ATOMIC_RELEASE);
            LightEvent_Signal(&g_render_go);
        } else {
            draw_staged();
            note_draw(host_us() - t0);
            save_staged_shot();
        }
    } else {
        Staged &st = g_staged;
        st.yuv = false;
        st.width = f.width;
        st.height = f.height;
        st.has_tags = g_hooks.take_depth_tags(st.tags, true);
        st.pixels.resize((size_t)f.width * f.height);
        g_copy_src = f.pixels;
        g_copy_stride = f.stride;
        if (g_options.copy_check) {   // the frame as present sees it, for the render thread's copy to match
            g_copy_ref.resize(st.pixels.size());
            for (uint32_t y = 0; y < f.height; y++)
                std::memcpy(&g_copy_ref[(size_t)y * f.width], f.pixels + (ptrdiff_t)y * f.stride, f.width);
        }
        if (g_render_thread && g_render_core == 2 && g_hooks.arm_renderer_guard())
            g_copy_state.store(1, std::memory_order_release);   // the render thread copies it
        else
            copy_frame_now();
        std::memcpy(st.palette, f.palette, sizeof st.palette);
        t_copy = host_us();
        st.zoom = g_options.zoom;
        st.cursor_x = g_options.cursor_x;
        st.cursor_y = g_options.cursor_y;
        st.shot = g_hooks.take_shot_request();
        g_hooks.stage_bottom(f);
        t_bottom = host_us();
        if (g_render_thread) {
            __atomic_store_n(&g_render_busy, true, __ATOMIC_RELEASE);
            LightEvent_Signal(&g_render_go);
        } else {
            draw_staged();
            note_draw(host_us() - t0);
            save_staged_shot();
        }
    }
    update_stats();
    const uint64_t t_end = host_us();
    g_hooks.after_stage(f, marks.automap_us - t0, t_copy - t_trace, t_bottom > t_copy ? t_bottom - t_copy : 0,
                        t_end - t0 - (t_trace - marks.automap_us));
}

Options &options() { return g_options; }

void set_hooks(const Hooks &hooks) { g_hooks = hooks; }

int render_core() { return g_render_core; }

bool render_thread_running() { return g_render_thread != nullptr; }

bool render_busy() { return __atomic_load_n(&g_render_busy, __ATOMIC_ACQUIRE); }

bool screen50_now() { return g_screen50.load(std::memory_order_acquire); }

uint32_t vtotal_read() { return g_vtotal_read; }

uint32_t frames_skipped() { return g_frames_skipped; }

uint32_t total_frames() { return g_timing.total_frames; }

uint32_t take_copy_wait_us()
{
    const uint32_t us = (uint32_t)g_copy_wait_us;
    g_copy_wait_us = 0;
    return us;
}

HitchCounts take_hitch_counts()
{
    const HitchCounts h = g_hitch;
    g_hitch = HitchCounts{};
    return h;
}

ScreenWindow take_screen_window()
{
    ScreenWindow w;
    LightLock_Lock(&g_glass_lock);
    for (int i = 0; i < 4; i++) {
        w.shown[i] = g_glass.shown[i];
        w.phase[i] = g_glass.phase[i];
    }
    w.held = g_glass.held;
    w.edge = g_glass.edge;
    w.edge_held = g_glass.edge_held;
    w.span_us = g_glass.span_us;
    w.refreshes = g_glass.refreshes;
    g_glass = Glass{};
    LightLock_Unlock(&g_glass_lock);
    w.draw_frames = g_draw_log_frames.exchange(0);
    w.draw_us = g_draw_log_us.exchange(0);
    w.draw_wide = g_draw_log_wide.exchange(0);
    w.draw_stereo = g_draw_log_stereo.exchange(0);
    w.screen50 = g_screen50.load(std::memory_order_acquire);
    w.stereo_mode = g_options.stereo_mode.load(std::memory_order_relaxed);
    w.stereo_max = g_options.stereo_max.load(std::memory_order_relaxed);
    w.stereo_slider = g_stereo_slider.load(std::memory_order_relaxed);
    w.lock_on = g_options.lock_on.load(std::memory_order_relaxed);
    w.lock_test = g_options.lock_test;
    w.lock_pushes = g_lock_pushes.load(std::memory_order_relaxed);
    return w;
}

void reset_present_clock() { g_timing.last_present_us = 0; }

}  // namespace present
