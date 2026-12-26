// The 3D experiment's depth tags (stereo.h, stereo_draw.h): beside the
// game's frame, a picture half its size each way that says what a pixel
// belongs to: the ground (nothing written), something standing on it (the
// row its foot is on), or the glass (the HUD and what is drawn over the
// world).
//
// The frame has no depth, but the calls that build it say what they draw.
// All the game's drawing goes through its renderer's table, [0x7c8cc0]
// (d2_native.cpp's renderer guard waits in the same table). While the tags
// are wanted, each drawing entry holds a native that sets the tag of what
// the call draws, then goes on to the renderer's own function:
//
//   +0x54        around the world's draw (476bc0): the tags cleared at its
//                start; after its end, draws are over the world
//   +0x7c        a floor tile: the ground, nothing written. A roof tile (kind
//                15): a level surface its roof height above the ground, so
//                each of its rows has the depth of the ground row that far
//                below it, and it meets the top of the wall under it
//   +0x80..0x8c, +0x98   a cel at (x, y): in the world its y is the unit's,
//                the object's or the missile's place on the ground, the same
//                for each of a character's layers: the foot row
//   +0x9c, +0xa0 a wall tile at (x, y): its foot runs along an edge of its
//                cell, so each column has the row where the cells it blocks
//                end towards the viewer
//   +0x90, +0xa4 shadows: they lie on the ground, nothing written
//   +0xb8, +0xbc a rectangle: over the world (a label's box), tagged whole
//
// The pixels: a sprite's runs are tagged where every cel's copy is chosen
// (608540, by the table of cel kinds at 6e3688, which holds a native while
// the tags are wanted), whichever of its fourteen copies draws them, whole
// or cut at the view's edge. A wall's and a roof's are tagged from the
// tile's own blocks at the table's entry. What is painted into the floor's
// tiles (Lut Gholein's well, its harbour's walls) is the ground; lines and
// the automap keep the tag of what is under them.
//
// Two tag pictures: the one the game's thread writes, and the one handed to
// the render thread with the last frame it took (depth_tags_take). Game
// thread only, but for the reading of a handed picture.
#ifndef D2_GAME_DEPTH_TAGS_H
#define D2_GAME_DEPTH_TAGS_H

#include "game/stereo.h"

#include <cstdint>
#include <cstring>

namespace game {

// What the 3D mode wants of the tags: 0 none (the table is the renderer's
// own, nothing costs anything), 1 what is drawn over the world on the glass
// (cut-outs), 2 at its own row's depth (full). Takes effect at a present
// (depth_tags_present). Any thread.
void depth_tags_want(int level);
// At each present, on the game's thread, before the renderer guard: places
// or removes the table's natives as wanted. d2_native.cpp.
void depth_tags_present();
// After it, at each present: the frame's tags end here, and the next
// frame's begin. `taken`: the frame goes to the thread that draws it, and
// its tags with it in `out`; the game's thread writes the other picture
// from then on. Not taken (skipped while the last frame is still being
// drawn, with the picture handed on then): nothing is handed on. False: no
// tags (the frame had no world, none are wanted, or not taken).
bool depth_tags_take(StereoTags &out, bool taken);
// A window's count of tagged draws, for the log: world passes, the calls
// that set a tag, and the runs written. Cleared by the read.
void depth_tags_stats(uint32_t &worlds, uint32_t &calls, uint32_t &runs);

// The box of an item's description (and of the other pop-ups the game draws the same way: a
// skill's, a stat's), for the bottom screen to show whole. While wanted, the renderer's rectangle
// entry holds its native by itself (no tags), which keeps the largest such box of a frame.
// tip_rect: the box of the last frame presented, frame pixels; false: none. Game thread.
void tip_rect_want(bool on);
bool tip_rect(int &x0, int &y0, int &x1, int &y1);

namespace depth {

struct State {
    int cur = -1;            // the tag the draw natives write now; -1: none
    uint32_t last = ~0u;     // the last frame row it is written on: below its foot a sprite lies on the ground
    int foot = -1;           // in the world, the foot row of the cel being drawn; -1: no foot (a wall, over the world)
    int rise = 0;            // not 0: a roof, each row's tag that of the ground row `rise` below it
    const uint8_t *cols = nullptr;   // a wall: a tag for each of its columns (of the tags' picture), from col0 on
    int col0 = 0, ncols = 0;
    uint8_t col_tags[84];    // a wall tile's (160 wide)
    uint8_t *tags = nullptr; // the picture being written (w2 x h2), and its rows' flags
    uint8_t *rows = nullptr;
    uint32_t fb = 0, bytes = 0;   // the game's frame buffer (guest address) and its size: w x h
    uint32_t recip = 0;           // 2^32 / w, rounded up: a row from an offset without a divide
    int w = 0, h = 0, w2 = 0, h2 = 0;
    bool world = false;      // inside the world's draw
    bool seen = false;       // this frame had one
    int level = 0;           // 1 or 2 while the natives are in the table
    uint32_t n_worlds = 0, n_calls = 0, n_runs = 0;
};
extern State g;

// A run of `n` pixels the draw native writes at guest address `dst`.
inline void span(uint32_t dst, int32_t n)
{
    const uint32_t off = dst - g.fb;
    if (off >= g.bytes || n <= 0)
        return;
    const uint32_t y = (uint32_t)(((uint64_t)off * g.recip) >> 32);
    if ((y & 1) || y > g.last)
        return;
    const uint32_t x = off - y * (uint32_t)g.w;
    uint32_t end = x + (uint32_t)n - 1;
    if (end >= (uint32_t)g.w)
        end = (uint32_t)g.w - 1;
    const uint32_t a = x >> 1, b = end >> 1;
    uint8_t *p = g.tags + (size_t)(y >> 1) * g.w2 + a;
    if (g.cols) {
        // A wall's foot runs along its cell's edge: each column has its own.
        for (uint32_t i = 0; i <= b - a; i++) {
            const int k = (int)(a + i) - g.col0;
            p[i] = g.cols[k < 0 ? 0 : k >= g.ncols ? g.ncols - 1 : k];
        }
    } else {
        std::memset(p, g.rise ? stereo_tag_of_row((int)y + g.rise, g.h) : g.cur, b - a + 1);
    }
    g.rows[y >> 1] = 1;
    g.n_runs++;
}

// `n` pixels from (x, y) of the frame, which may lie outside it in part.
inline void run(int x, int y, int n)
{
    if (y < 0 || y >= g.h)
        return;
    if (x < 0)
        n += x, x = 0;
    if (x + n > g.w)
        n = g.w - x;
    if (n > 0)
        span(g.fb + (uint32_t)(y * g.w + x), n);
}

// The frame row of guest address `at` (which may be above or below the frame: a sprite cut at its edge).
inline int row_of(uint32_t at)
{
    if (!g.w)
        return 0;
    const int64_t off = (int64_t)(int32_t)(at - g.fb);
    return (int)(off >= 0 ? off / g.w : -((-off + g.w - 1) / g.w));
}

// Whether a sprite `height` rows high whose lowest row is frame row `bottom` (drawn or cut off) stands on
// its foot row (g.foot): one that reaches below it by more than a quarter of its height lies on the
// ground (the river's water is flat objects placed by their middle or top; a corpse), and is not tagged.
inline bool stands(int bottom, int height)
{
    if (g.foot < 0)
        return true;
    const int below = bottom - g.foot, quarter = height / 4;
    return below <= (quarter > 8 ? quarter : 8);
}

// A rectangle [x0, x1) x [y0, y1) of the frame, tagged whole.
void rect(int x0, int y0, int x1, int y1, uint8_t tag);
// The world's draw begins (the frame buffer at guest address `fb`, w x h,
// its rows `pitch` apart) and ends.
void world_begin(uint32_t fb, int w, int h, int pitch);
void world_end();
// The tag for a draw at frame row `y`: in the world the row's, over it the
// glass or (level 2, above the HUD) the ground's. In the world the tag is
// written down to that row and a little past it only (State::last): what a
// sprite draws below its foot lies on the ground (the river's water is
// objects whose place is their top; a corpse's is its middle).
int tag_at(int y);
// The tag of a draw that has no place (a rectangle, text): none in the
// world, over it as tag_at above the HUD.
int tag_over();

}  // namespace depth

}  // namespace game

#endif
