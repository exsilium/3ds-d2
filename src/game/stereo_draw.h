// The 3D experiment's scaler: the game's frame for an eye each of 400x240
// (the console's top screen in its 3D mode; the lane's pictures of the same).
//
// A row's two pictures are apart by game::stereo_apart. `depth` is how far
// apart the frame's top row is, in 1/256 of a screen pixel. `right` null:
// one picture, for both eyes.
//
// A row's column sums are made as the 800-column scaler makes them (two
// table loads a source pixel), then each eye takes its 400 pixels from them:
// a screen pixel is 8/5 of a 640 wide frame's column or two of an 800 wide
// one's, so a box that wide, placed in fifths or quarters of a column: an
// eighth of a screen pixel either way, which is the step a shift is made in
// (whole pixels would show as creases in the floor). Up to three columns
// under a box, their weights adding to 8. Beyond the frame's edge the sums
// are black. Eight rows at a time, then by columns: the screen's buffer is
// column-major, pixel (x, y) at [x * 240 + 239 - y].
//
// Without tags every pixel of a row moves together, and nothing is
// uncovered. With them (the cut-out modes) a row that has any is made a
// pixel at a time (stereo_row_shifts): each screen pixel takes the shift of
// the nearest thing that lands on it, and a pixel nothing lands on (beside a
// cut-out, where the eye sees past it) repeats the ground at its edge.
//
// Platform-neutral, and all in this header: one caller a program.
#ifndef D2_GAME_STEREO_DRAW_H
#define D2_GAME_STEREO_DRAW_H

#include "game/stereo.h"

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace game {

struct StereoFrame {
    const uint8_t *pixels;   // the top row; 8-bit indices
    int width, height;
    ptrdiff_t stride;
};

// The widest shift a screen pixel may have, in eighths (15 pixels): the most
// depth is 6 pixels an eye, and an uncovered pixel reaches a little further.
inline constexpr int kStereoShiftMost = 120;

// A row's shifts a screen pixel, for one eye (0 the left), from its tags.
// `unit2`: the eighths of a screen pixel a tag is wide (10 for a 640 wide
// frame, 8 for 800). `ground`: the row's own shift. `of_tag`: a tag's.
// out[x]: what to add to 8x for the place the pixel's box begins.
inline void stereo_row_shifts(int16_t *out, const uint8_t *tags, int w2, int unit2, int eye, int ground,
                              const int16_t *of_tag)
{
    // The left eye's picture moves left by a shift, more the further away;
    // the right eye's to the right. Of two things that land on one pixel the
    // nearer must be written last: it is the one further left for the left
    // eye, so the tags go right to left there, and left to right for the
    // right eye. A gap then opens only behind the tag just written (it is
    // the further one), and takes the ground at that tag's edge.
    for (int x = 0; x < 400; x++)
        out[x] = (int16_t)(eye ? -ground : ground);   // past the frame's edge: black, as a row without tags
    // A run of one shift at a time (most of a row is the ground, with a few sprites' runs in it).
    int edge = 0;   // the screen pixels written so far end here (the left eye: begin here)
    for (int k = 0; k < w2;) {
        const int i = eye ? k : w2 - 1 - k;
        const uint8_t t = tags[i];
        const int s = t == kTagGround ? ground : of_tag[t];
        // The run: the tags beside it with its shift, the same tag or not (a wall's tags change every few
        // columns along its foot, and a step of one is a small part of an eighth).
        const auto same = [&](uint8_t u) { return u == t || (u == kTagGround ? ground : of_tag[u]) == s; };
        int n = 1;
        if (eye)
            while (k + n < w2 && same(tags[i + n]))
                n++;
        else
            while (k + n < w2 && same(tags[i - n]))
                n++;
        const int ia = eye ? i : i - n + 1, ib = ia + n;   // the run's tags: [ia, ib)
        const int sg = eye ? -s : s;   // a pixel's box begins at 8x + sg
        // Where the run's columns land: [ia * unit2 - sg, ib * unit2 - sg), and the screen pixels whose
        // middle (8x + 4) is in it: from ceil((t0 - 4) / 8).
        const int t0 = ia * unit2 - sg, t1 = ib * unit2 - sg;
        int x0 = (t0 + 3) >> 3, x1 = (t1 + 3) >> 3;
        x0 = x0 < 0 ? 0 : x0 > 400 ? 400 : x0;
        x1 = x1 < 0 ? 0 : x1 > 400 ? 400 : x1;
        if (k == 0)
            edge = eye ? x0 : x1;
        const int lo = ia * unit2, hi = ib * unit2 - 8;   // the boxes that lie inside the run's columns
        if (eye) {
            for (int x = edge; x < x0; x++) {   // the gap: the box begins at this run's left edge
                const int v = lo - 8 * x;
                out[x] = (int16_t)(v > kStereoShiftMost ? kStereoShiftMost : v < -kStereoShiftMost ? -kStereoShiftMost : v);
            }
        } else {
            for (int x = x1; x < edge; x++) {   // the gap: the box ends at this run's right edge
                const int v = hi - 8 * x;
                out[x] = (int16_t)(v > kStereoShiftMost ? kStereoShiftMost : v < -kStereoShiftMost ? -kStereoShiftMost : v);
            }
        }
        // The run's own pixels. At its ends, where the tag beside it is another's, the box stays inside
        // this run's columns: a box across the edge would carry the neighbour's colour to this one's depth
        // (a ghost of a cut-out's edge on the ground beside it). Only an end's pixel or two can cross.
        for (int x = x0; x < x1; x++)
            out[x] = (int16_t)sg;
        const bool el = ia > 0, er = ib < w2;
        if (el || er) {
            const auto fix = [&](int x) {
                if (x < x0 || x >= x1)
                    return;
                int at = 8 * x + sg;
                if (er && at > hi)
                    at = hi;
                if (el && at < lo)
                    at = lo;
                out[x] = (int16_t)(at - 8 * x);
            };
            fix(x0), fix(x0 + 1), fix(x1 - 2), fix(x1 - 1);
        }
        if (eye) {
            if (x1 > edge)
                edge = x1;
        } else if (x0 < edge) {
            edge = x0;
        }
        k += n;
    }
}

// A tag's colour for the tag view (RGB565, already halved for the mix).
inline uint16_t stereo_tag_colour(uint8_t t)
{
    if (t == kTagGlass)
        return 0x000F;   // blue: on the glass
    // Green at the frame's foot to red at its top: the foot row's depth.
    const int far = 240 - (t > 240 ? 240 : t);   // 0 near .. 239 far
    const int r = far * 15 / 239, g = (239 - far) * 31 / 239;
    return (uint16_t)((r << 11) | (g << 5));
}

// False: a frame of a size this does not draw (the caller draws it flat).
// `pal_wide`: a colour as r << 20 | g << 10 | b, so that sums carry nothing
// from one field into the next. `tags` null or of another size: none.
inline bool stereo_draw(uint16_t *left, uint16_t *right, const StereoFrame &f, const uint32_t *pal_wide, int mode,
                        int depth, const StereoTags *tags)
{
    constexpr int kBand = 8;
    constexpr int kPad = 34;   // columns of black each side: more than the most shift (120 eighths: 30 of 800's)
    static uint32_t sums_all[kPad + 800 + kPad + 4];
    static uint16_t rows[2][kBand][400];
    static int16_t shifts[400];
    static int for_width = 0;
    uint32_t *const sums = sums_all + kPad;
    const int w = f.width;
    const int unit = w == 640 ? 5 : w == 800 ? 4 : 0;   // parts of a column, so that a screen pixel is 8 of them
    if (!unit || f.height < 240)
        return false;
    if (for_width != w) {
        for_width = w;
        std::memset(sums_all, 0, sizeof sums_all);
    }
    struct Weights {
        uint32_t a, b, c;
    } wt[5];
    for (int fr = 0; fr < unit; fr++) {
        const int a = unit - fr, rest = 8 - a, b = rest < unit ? rest : unit;
        wt[fr] = {(uint32_t)a, (uint32_t)b, (uint32_t)(rest - b)};
    }
    const int step_i = 8 / unit, step_f = 8 % unit;
    // The palette with a channel in 6 bits (two rows' sum: 7), for the one-multiply taps below.
    static uint32_t pq[256];
    for (int i = 0; i < 256; i++)
        pq[i] = (pal_wide[i] >> 2) & 0x03F0FC3F;
    const bool five = f.height == 600;   // 2.5 rows a screen row: the menus, and the game at 800x600
    if (tags && (!tags->tags || !tags->rows || tags->w2 * 2 != w || tags->h2 * 2 != f.height))
        tags = nullptr;
    const bool view = mode == kStereoTagView && tags;
    const bool cut = tags && depth > 0 && (mode == kStereoCutouts || mode == kStereoFull);
    // A tag's shift, and a sum of parts as columns and parts (the ARM11 has no divide).
    static int16_t of_tag[256];
    static int8_t div_q[2 * kStereoShiftMost + 16], div_r[2 * kStereoShiftMost + 16];
    static int div_unit = 0;
    if (cut) {
        of_tag[kTagGround] = 0;
        for (int t = 1; t < 256; t++)
            of_tag[t] = t > kTagRowMost
                            ? (int16_t)0
                            : (int16_t)stereo_shift8(stereo_apart(kStereoTilt, depth, stereo_row_of_tag((uint8_t)t, f.height), f.height));
        if (div_unit != unit) {
            div_unit = unit;
            for (int v = -kStereoShiftMost; v < kStereoShiftMost + 16; v++) {
                int q = v / unit, r = v % unit;
                if (r < 0)
                    r += unit, q--;
                div_q[v + kStereoShiftMost] = (int8_t)q;
                div_r[v + kStereoShiftMost] = (int8_t)r;
            }
        }
    }
    for (int y0 = 0; y0 < 240; y0 += kBand) {
        for (int r = 0; r < kBand; r++) {
            const int y = y0 + r;
            int sy;
            if (five) {   // two rows and half of a third, into the form of the two-row sum
                sy = (5 * y) / 2;
                const uint8_t *s0 = f.pixels + (ptrdiff_t)sy * f.stride, *s1 = s0 + f.stride, *s2 = s1 + f.stride;
                // In fifths 2, 2, 1 or 1, 2, 2: each row once, the middle one and the whole outer one
                // again. A channel's sum is up to 5 * 63 in its 10 bits; times 13/32 (2/5, and 1.6%
                // over) it is the two-row sum's 7, red and blue in one word and green in another.
                const uint8_t *sd = (y & 1) ? s2 : s0;
                for (int i = 0; i < w; i++) {
                    const uint32_t t = pq[s0[i]] + pq[s2[i]] + pq[sd[i]] + 2 * pq[s1[i]];
                    const uint32_t rb = (((t & 0x3FF003FF) * 13) >> 5) & 0x07F0007F;
                    const uint32_t g = (((t >> 10) & 0x3FF) * 13) >> 5;
                    sums[i] = rb | (g << 10);
                }
            } else {
                sy = y * f.height / 240;
                const uint8_t *r0 = f.pixels + (ptrdiff_t)sy * f.stride;
                const uint8_t *r1 = sy + 1 < f.height ? r0 + f.stride : r0;
                for (int i = 0; i < w; i++)
                    sums[i] = pq[r0[i]] + pq[r1[i]];   // a channel in 7 bits: r << 20 | g << 10 | b
            }
            const int shift = stereo_shift8(stereo_apart(mode, depth, sy, f.height));
            const uint8_t *trow = tags ? tags->tags + (size_t)(sy / 2) * tags->w2 : nullptr;
            // The HUD's strip is on the glass whatever was drawn under it.
            const bool tagged = trow && tags->rows[sy / 2] && sy < f.height - kStereoHudRows;
            for (int eye = 0; eye < (right ? 2 : 1); eye++) {
                uint16_t *out = rows[eye][r];
                if (cut && tagged) {
                    // A pixel at a time: its own shift, from the nearest thing on it.
                    stereo_row_shifts(shifts, trow, tags->w2, 2 * unit, eye, shift, of_tag);
                    const uint32_t *s = sums;
                    int fr = 0;
                    for (int x = 0; x < 400; x++) {
                        const int v = fr + shifts[x] + kStereoShiftMost;
                        const uint32_t *p = s + div_q[v];
                        const Weights k = wt[div_r[v]];
                        const uint32_t u = p[0] * k.a + p[1] * k.b + p[2] * k.c;
                        out[x] = (uint16_t)(((u >> 14) & 0xF800) | ((u >> 9) & 0x07E0) | ((u >> 5) & 0x001F));
                        s += step_i;
                        fr += step_f;
                        if (fr >= unit)
                            fr -= unit, s++;
                    }
                    continue;
                }
                if (eye && !shift) {
                    std::memcpy(out, rows[0][r], 400 * sizeof(uint16_t));
                    continue;
                }
                // The box of pixel 0 begins `shift` parts right (the left eye) or left of the frame's edge.
                const int pos = (eye ? -shift : shift) + kPad * unit;
                const uint32_t *s = sums + pos / unit - kPad;
                int fr = pos % unit;
                for (int x = 0; x < 400; x++) {
                    const Weights k = wt[fr];
                    // A channel is 7 bits in a field of 10: times the weights' 8, the three stay apart in
                    // one word, and a tap is one multiply.
                    const uint32_t v = s[0] * k.a + s[1] * k.b + s[2] * k.c;
                    out[x] = (uint16_t)(((v >> 14) & 0xF800) | ((v >> 9) & 0x07E0) | ((v >> 5) & 0x001F));
                    s += step_i;
                    fr += step_f;
                    if (fr >= unit)
                        fr -= unit, s++;
                }
                if (view && tagged && !eye) {
                    // The tag view: a tagged pixel half its colour, half the tag's.
                    const int unit2 = 2 * unit;
                    int at = 4, i = 0;   // the pixel's middle, in eighths, and the tag under it
                    for (int x = 0; x < 400; x++, at += 8) {
                        while (at >= (i + 1) * unit2)
                            i++;
                        const uint8_t t = trow[i < tags->w2 ? i : tags->w2 - 1];
                        if (t != kTagGround)
                            out[x] = (uint16_t)(((out[x] >> 1) & 0x7BEF) + stereo_tag_colour(t));
                    }
                }
            }
        }
        for (int eye = 0; eye < (right ? 2 : 1); eye++) {
            uint16_t *col = (eye ? right : left) + (239 - (y0 + kBand - 1));
            for (int x = 0; x < 400; x++, col += 240)
                for (int r = 0; r < kBand; r++)
                    col[kBand - 1 - r] = rows[eye][r][x];
        }
    }
    return true;
}

}  // namespace game

#endif
