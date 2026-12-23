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
//   +0x7c        a floor or roof tile: the ground, nothing written
//   +0x80..0x8c, +0x98   a cel at (x, y): in the world its y is the unit's,
//                the object's or the missile's place on the ground, the same
//                for each of a character's layers: the foot row
//   +0x9c, +0xa0 a wall tile at (x, y): the row of its place
//   +0x90, +0xa4 shadows: they lie on the ground, nothing written
//   +0xb8, +0xbc a rectangle: over the world (a label's box), tagged whole
//
// The pixels are written by the draw natives (the sprite and wall block
// copies), which tag each run they write on every other row. What the game's
// own code draws (a sprite clipped at the view's edge and remapped, lines,
// the automap) keeps the tag of what is under it.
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

namespace depth {

struct State {
    int cur = -1;            // the tag the draw natives write now; -1: none
    uint32_t last = ~0u;     // the last frame row it is written on: below its foot a sprite lies on the ground
    int foot = -1;           // in the world, the foot row of the cel being drawn; -1: no foot (a wall, over the world)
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
    std::memset(g.tags + (size_t)(y >> 1) * g.w2 + a, g.cur, b - a + 1);
    g.rows[y >> 1] = 1;
    g.n_runs++;
}

// Whether a sprite of `rows` rows, its first at guest address `dst` and the
// next `pitch` on, stands on its foot row (g.foot): one that reaches below it
// by more than a quarter of its height lies on the ground (the river's water
// is flat objects placed by their middle or top; a corpse), and is not tagged.
inline bool stands(uint32_t dst, uint32_t rows, uint32_t pitch)
{
    if (g.foot < 0 || !g.w)
        return true;
    const int64_t off = (int64_t)(int32_t)(dst - g.fb);
    const int y0 = (int)(off >= 0 ? off / g.w : -((-off + g.w - 1) / g.w));
    const int bottom = (int32_t)pitch < 0 ? y0 : y0 + (int)rows - 1;
    const int below = bottom - g.foot, quarter = (int)rows / 4;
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
