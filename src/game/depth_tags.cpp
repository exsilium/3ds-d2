// The 3D experiment's depth tags: the two pictures and what a draw's tag is
// (depth_tags.h). The renderer table's natives are d2_native.cpp's.
#include "game/depth_tags.h"

#include <atomic>

namespace game {

namespace depth {
State g;
}

namespace {

// The largest frame: 800x600, a tag for 2x2 pixels.
constexpr int kMaxW2 = 400, kMaxH2 = 300;
struct Picture {
    uint8_t tags[kMaxW2 * kMaxH2];
    uint8_t rows[kMaxH2];
};
Picture *g_pic[2] = {nullptr, nullptr};
constexpr uint32_t kFootPast = 6;   // rows below its foot row a standing sprite still is itself (feet, a base)
int g_writing = 0;   // g_pic's index the game's thread writes

}  // namespace

namespace depth {

void world_begin(uint32_t fb, int w, int h, int pitch)
{
    g.world = false;
    g.cur = -1;
    g.rise = 0;
    g.cols = nullptr;
    if (!g.level)
        return;
    // The sizes the scaler draws in 3D; rows a width apart (a tag's place is found from a pixel's address).
    if (!fb || pitch != w || !((w == 640 && h == 480) || (w == 800 && h == 600)))
        return;
    if (!g_pic[0]) {
        g_pic[0] = new Picture;
        g_pic[1] = new Picture;
    }
    Picture *p = g_pic[g_writing];
    g.tags = p->tags;
    g.rows = p->rows;
    g.fb = fb;
    g.w = w;
    g.h = h;
    g.w2 = w / 2;
    g.h2 = h / 2;
    g.bytes = (uint32_t)(w * h);
    g.recip = (uint32_t)(0x100000000ull / (uint32_t)w) + 1;
    std::memset(g.tags, kTagGround, (size_t)g.w2 * g.h2);
    std::memset(g.rows, 0, (size_t)g.h2);
    g.world = true;
    g.seen = true;
    g.n_worlds++;
}

void world_end()
{
    g.world = false;
    g.cur = g.seen ? tag_over() : -1;
}

int tag_at(int y)
{
    g.rise = 0;
    g.cols = nullptr;
    if (!g.seen)
        return -1;
    g.last = ~0u;
    g.foot = -1;
    if (g.world) {
        g.foot = y;
        g.last = y < 0 ? 0u : (uint32_t)y + kFootPast;
        return stereo_tag_of_row(y, g.h);
    }
    // Over the world. The HUD's strip, and what stands on it (the orbs: a cel's y is its foot), on the glass.
    if (g.level < 2 || y >= g.h - kStereoHudRows)
        return kTagGlass;
    return kTagGround;   // level 2: with the ground behind it, as the tilt has it
}

int tag_over()
{
    g.rise = 0;
    g.cols = nullptr;
    g.last = ~0u;
    g.foot = -1;
    if (!g.seen || g.world)
        return -1;
    return g.level < 2 ? kTagGlass : kTagGround;
}

void rect(int x0, int y0, int x1, int y1, uint8_t tag)
{
    if (!g.seen)
        return;
    x0 = x0 < 0 ? 0 : x0;
    y0 = y0 < 0 ? 0 : y0;
    x1 = x1 > g.w ? g.w : x1;
    y1 = y1 > g.h ? g.h : y1;
    if (x0 >= x1 || y0 >= y1)
        return;
    const int a = x0 >> 1, b = (x1 - 1) >> 1;
    for (int y2 = y0 >> 1; y2 <= (y1 - 1) >> 1; y2++) {
        std::memset(g.tags + (size_t)y2 * g.w2 + a, tag, (size_t)(b - a + 1));
        if (tag != kTagGround)
            g.rows[y2] = 1;
    }
}

}  // namespace depth

bool depth_tags_take(StereoTags &out, bool taken)
{
    depth::State &g = depth::g;
    const bool seen = taken && g.seen && g.level && g_pic[0];
    // The next frame begins with nothing: a menu's draws tag nothing, and a world's draw clears.
    g.seen = false;
    g.world = false;
    g.cur = -1;
    if (!seen)
        return false;
    out.tags = g_pic[g_writing]->tags;
    out.rows = g_pic[g_writing]->rows;
    out.w2 = g.w2;
    out.h2 = g.h2;
    g_writing ^= 1;
    return true;
}

void depth_tags_stats(uint32_t &worlds, uint32_t &calls, uint32_t &runs)
{
    depth::State &g = depth::g;
    worlds = g.n_worlds;
    calls = g.n_calls;
    runs = g.n_runs;
    g.n_worlds = g.n_calls = g.n_runs = 0;
}

}  // namespace game
