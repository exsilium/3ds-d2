// Pixel walks shared by the two renderer adapters. H maps a 32-bit draw
// address to its bytes. Addresses passed to span stay in the draw space.
#pragma once
#include "game/depth_tags.h"

namespace game { namespace depth {
template<uint8_t *(*H)(uint32_t)>
struct TagWriter {
    static uint32_t U32(uint32_t va) { uint32_t v; std::memcpy(&v, H(va), 4); return v; }
    static int32_t I32(uint32_t va) { return (int32_t)U32(va); }
    static int32_t imax(int32_t a, int32_t b) { return a > b ? a : b; }
    static int32_t imin(int32_t a, int32_t b) { return a < b ? a : b; }

    // ---- the 3D experiment's depth tags (depth_tags.h) -----------------------------------
    //
    // While a tag is set (depth::g.cur, by the renderer table's natives below),
    // each draw native that writes a sprite's or a wall's pixels walks its
    // stream once more for the runs it writes, and tags them. The walks follow
    // the natives' own loops; they read the stream and the arguments, and write
    // only the tags.

    // The DC6 copies (dc6_copy, dc6_blend, dc6_remapped): every literal.
    static void tag_dc6(const uint8_t *src, uint32_t dst, uint32_t rows, uint32_t pitch)
    {
        uint32_t next = dst + pitch;
        for (;;) {
            const uint8_t b = *src++;
            if (b == 0x80) {
                if (--rows == 0)
                    return;
                dst = next;
                next += pitch;
            } else if (b & 0x80) {
                dst += b & 0x7f;
            } else {
                depth::span(dst, b);
                src += b;
                dst += b;
            }
        }
    }

    // The clipped ones (dc6_copy_clipped, dc6_blend_clipped): a literal's [l, r).
    static void tag_dc6_clipped(const uint8_t *src, uint32_t dst, uint32_t rows, uint32_t pitch, int32_t x0, int32_t cl, int32_t cr)
    {
        uint32_t next = dst + pitch;
        int32_t x = x0;
        for (;;) {
            const uint8_t b = *src++;
            if (b == 0x80) {
                if (--rows == 0)
                    return;
                dst = next;
                next += pitch;
                x = x0;
            } else if (b & 0x80) {
                dst += b & 0x7f;
                x += b & 0x7f;
            } else {
                const int32_t l = imax(0, cl - x), r = imin(cr - x, (int32_t)b);
                if (r > l)
                    depth::span(dst + (uint32_t)l, r - l);
                src += b;
                dst += b;
                x += b;
            }
        }
    }

    // A wall or roof block's rows of (skip, run) pairs, (0, 0) ending a row, as rle_flat_clipped_draw and
    // wall_block_copy read them: the runs inside the clip, each at most `most` long.
    static void tag_rle_clipped(int32_t x0, int32_t y, const uint8_t *src, uint32_t dst, int32_t rows, int32_t pitch, int32_t clip_l,
                         int32_t clip_r, int32_t clip_t, int32_t clip_b, int32_t most)
    {
        uint32_t rowp = dst, d = dst;
        if (rows <= 0)
            return;
        int32_t i = 0;
        do {
            const uint8_t skip = src[0], run = src[1];
            src += 2;
            if (skip == 0 && run == 0) {
                i++;
                y++;
                rowp += (uint32_t)pitch;
                d = rowp;
                continue;
            }
            if (y >= clip_b)
                return;
            d += skip;
            if (y >= clip_t) {
                const int32_t x = x0 + (int32_t)(d - rowp);
                const int32_t l = imax(0, clip_l - x);
                const int32_t r = imin(imax(0, clip_r - x), (int32_t)run);
                if (r - l >= 1 && r - l <= most)
                    depth::span(d + (uint32_t)l, r - l);
            }
            d += run;
            src += run;
        } while (i < rows);
    }

    // A wall tile's place: x its cell's left corner, y its lowest (the cell is a diamond 160 wide and 80 high
    // above y). The tile's record: +4 a roof's height, +0x14 its kind, +0x28 its 25 sub-cells' flags (1 stops
    // walking, 4 stops sight), five rows of five: the entry r * 5 + c is the sub-cell c along the cell's
    // lower right edge and 4 - r along its lower left (a left wall, kind 1, fills c = 0; a right wall, kind 2,
    // r = 4), a diamond 32 wide and 16 high whose middle is at (x + 80 + (c - (4 - r)) * 16,
    // y - 80 + (c + (4 - r) + 1) * 8).
    //
    // A wall's foot is where the sub-cells it fills end towards the viewer: for each column, the lowest row
    // of any of them there (along a wall one sub-cell thick that is a straight line, its near edge). Columns
    // with none take the nearest one's. A tile that fills none: the middle of its cell, an estimate.
    static constexpr int32_t kWallFoot = -40;

    static void wall_columns(uint32_t tile, int32_t x, int32_t y)
    {
        depth::State &g = depth::g;
        constexpr int kCols = 80;   // of the tags' picture: 160 pixels
        int16_t foot[kCols];
        for (int i = 0; i < kCols; i++)
            foot[i] = INT16_MIN;
        const uint8_t *f = H(tile + 0x28);
        bool any = false;
        for (int r = 0; r < 5; r++)
            for (int cc = 0; cc < 5; cc++) {
                if (!f[r * 5 + cc])
                    continue;
                any = true;
                const int a = cc, b = 4 - r;
                const int mx = 80 + (a - b) * 16, my = -80 + (a + b + 1) * 8;   // from (x, y)
                for (int px = mx - 16; px < mx + 16; px += 2) {
                    const int d = px + 1 - mx, low = my + 8 - (d < 0 ? -d : d) / 2;
                    if (px >= 0 && px < 160 && low > foot[px >> 1])
                        foot[px >> 1] = (int16_t)low;
                }
            }
        if (!any) {
            for (int i = 0; i < kCols; i++)
                foot[i] = kWallFoot;
        } else {
            int first = 0;
            while (foot[first] == INT16_MIN)
                first++;
            for (int i = 0; i < first; i++)
                foot[i] = foot[first];
            for (int i = first + 1; i < kCols; i++)
                if (foot[i] == INT16_MIN)
                    foot[i] = foot[i - 1];
        }
        for (int i = 0; i < kCols; i++)
            g.col_tags[i] = stereo_tag_of_row(y + foot[i], g.h);
        g.cols = g.col_tags;
        g.col0 = x >= 0 ? x >> 1 : -((1 - x) >> 1);
        g.ncols = kCols;
    }

    // A roof tile's pixels (the 0x7c entry: ecx the tile, [4] x + 80, [8] y; its blocks as floor_tile_blocks
    // draws them), each row tagged as the ground row its roof height below.
    template<class Row>
    static void tag_roof(uint32_t tile, int32_t x, int32_t y, const Row *g_xoff, const Row *g_width)
    {
        depth::State &g = depth::g;
        uint16_t rise;
        std::memcpy(&rise, H(tile + 4), 2);
        if (!rise || rise > 400)
            return;
        g.cols = nullptr;
        g.rise = rise;
        g.cur = kTagGround;
        g.last = ~0u;
        g.foot = -1;
        const int32_t count = I32(tile + 0x50);
        for (int32_t i = 0; i < count && i < 64; i++) {
            const uint32_t e = U32(tile + 0x54) + 20 * (uint32_t)i;
            int16_t ex, ey;
            std::memcpy(&ex, H(e), 2);
            std::memcpy(&ey, H(e + 2), 2);
            const uint8_t flags = *H(e + 8);
            if (!(flags & 1))
                continue;
            const int32_t sx = x + ex, sy = y + ey;
            if (sx <= -32 || sx >= g.w || sy <= -32 || sy >= g.h)
                continue;
            if (flags & 4) {
                tag_rle_clipped(sx, sy, H(U32(e + 0x10)), g.fb + (uint32_t)(sy * g.w + sx), 15, g.w, 0, g.w, 0, g.h, 32);
            } else {
                for (int r = 0; r < 15; r++)
                    depth::run(sx + g_xoff[r], sy + r, g_width[r]);
            }
        }
        g.rise = 0;
        g.cur = -1;
    }

    // A wall tile's pixels, tagged by its columns (wall_columns): its blocks, each 32 rows of runs at its place
    // in the tile. From the tile and not from the copies that draw it: a wall lit unevenly (by a torch, at
    // night) is drawn by the game's own shaded copies, which no native sees.
    static void tag_wall(uint32_t tile, int32_t x, int32_t y)
    {
        depth::State &g = depth::g;
        const int32_t count = I32(tile + 0x50);
        for (int32_t i = 0; i < count && i < 256; i++) {
            const uint32_t e = U32(tile + 0x54) + 20 * (uint32_t)i;
            int16_t ex, ey;
            std::memcpy(&ex, H(e), 2);
            std::memcpy(&ey, H(e + 2), 2);
            if (!(*H(e + 8) & 1) || !U32(e + 0x10))
                continue;
            const int32_t sx = x + ex, sy = y + ey;
            if (sx <= -32 || sx >= g.w || sy <= -32 || sy >= g.h)
                continue;
            tag_rle_clipped(sx, sy, H(U32(e + 0x10)), g.fb + (uint32_t)(sy * g.w + sx), 32, g.w, 0, g.w, 0, g.h, 255);
        }
    }

    static void wall(uint32_t tile, int32_t x, int32_t y)
    {
        State &g = depth::g;
        g.cur = g.world && tile ? depth::tag_at(y + kWallFoot) : -1;
        g.foot = -1;
        g.last = ~0u;   // its tile goes down to the cell's corner
        if (g.cur >= 0) {
            wall_columns(tile, x, y);
            tag_wall(tile, x, y);
            g.cur = -1;   // done here: the copies that draw it tag nothing
            g.cols = nullptr;
        }
    }

    static void cel(uint32_t frame, uint32_t dst, int32_t x, int32_t cl, int32_t cr, uint32_t stride, uint32_t skip, uint32_t rows)
    {
        State &g = depth::g;
        const uint32_t width = U32(frame + 4), height = U32(frame + 8);
        if (g.cur >= 0 && rows && skip + rows <= height && stride >= width) {
            const bool down = (*H(frame) & 1) != 0;
            const uint32_t pitch = down ? stride : 0u - stride;
            // The frame's lowest row on the screen, drawn or not: the rows are passed over at the start, which
            // is the foot of a frame stored upwards.
            const int first = depth::row_of(dst);
            const int bottom = down ? first + (int)(height - skip) - 1 : first + (int)skip;
            if (depth::stands(bottom, (int)height)) {
                const uint8_t *src = H(frame + 0x20);
                for (uint32_t left = skip; left;) {   // 606d10: past `skip` rows
                    const uint8_t b = *src++;
                    if (b == 0x80)
                        left--;
                    else if (!(b & 0x80))
                        src += b;
                }
                if ((!cl && !cr) || (x >= cl && x + (int32_t)width < cr))
                    tag_dc6(src, dst, rows, pitch);
                else
                    tag_dc6_clipped(src, dst, rows, pitch, x, cl, cr);
            }
        }
    }
};
} }  // namespace game::depth
