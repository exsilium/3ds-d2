// The 3D experiment (src/game/stereo.h): its scaler (stereo_draw.h) on made
// frames, and the depth tags' store (depth_tags.h). Run through
// `scripts/docker.sh test stereo`; the pictures it writes (the two eyes of
// a made scene, and its tags) are for looking at.
#include "game/depth_tags.h"
#include "game/stereo_draw.h"
#include "png.h"

#include <algorithm>
#include <cstdio>
#include <vector>

using namespace game;

// d2_native.cpp's, not linked here: the renderer table's natives.
namespace game {
void depth_tags_want(int) {}
void depth_tags_present() {}
}

static int g_fail = 0;

#define CHECK(c)                                                         \
    do {                                                                 \
        if (!(c)) {                                                      \
            std::printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #c);     \
            g_fail++;                                                    \
        }                                                                \
    } while (0)

static uint32_t g_pal[256];

static void save(const char *name, const uint16_t *fb)
{
    std::vector<uint8_t> rgb(400 * 240 * 3);
    for (int y = 0; y < 240; y++)
        for (int x = 0; x < 400; x++) {
            const uint16_t c = fb[x * 240 + 239 - y];
            uint8_t *o = &rgb[(y * 400 + x) * 3];
            o[0] = (uint8_t)((c >> 11) << 3), o[1] = (uint8_t)(((c >> 5) & 63) << 2), o[2] = (uint8_t)((c & 31) << 3);
        }
    png::write_rgb(name, rgb.data(), 400, 240);
}

// A red thing's first and last column on screen row y (-1: none).
static void red_edges(const std::vector<uint16_t> &fb, int y, int &l, int &r)
{
    l = r = -1;
    for (int x = 0; x < 400; x++) {
        const uint16_t v = fb[x * 240 + 239 - y];
        if ((v >> 11) > 20 && ((v >> 5) & 63) < 20) {
            l = l < 0 ? x : l;
            r = x;
        }
    }
}

// Where a row's white line is, in a picture (-1: none).
static int white_at(const std::vector<uint16_t> &fb, int y)
{
    for (int x = 0; x < 400; x++)
        if (fb[x * 240 + 239 - y] == 0xFFFF)
            return x;
    return -1;
}

static void test_rows()
{
    // A white line down the frame's middle: how far apart the eyes see it, by row.
    for (int size = 0; size < 3; size++) {
        const int w = size == 0 ? 640 : 800, h = size == 2 ? 600 : 480;
        std::vector<uint8_t> px((size_t)w * h, 0);
        for (int y = 0; y < h; y++)
            for (int x = w / 2 - 4; x < w / 2 + 4; x++)
                px[(size_t)y * w + x] = 1;
        const StereoFrame f{px.data(), w, h, w};
        std::vector<uint16_t> l(400 * 240, 0xdead), r(400 * 240, 0xdead), one(400 * 240, 0xdead);
        // The flat check: both eyes the picture one eye is given.
        CHECK(stereo_draw(l.data(), r.data(), f, g_pal, kStereoFlat, 12 * 256, nullptr));
        CHECK(stereo_draw(one.data(), nullptr, f, g_pal, kStereoFlat, 0, nullptr));
        CHECK(l == r && l == one);
        CHECK(std::find(l.begin(), l.end(), 0xdead) == l.end());
        for (int most : kStereoMax) {
            for (int mode : {kStereoTilt, kStereoCutouts}) {
                CHECK(stereo_draw(l.data(), r.data(), f, g_pal, mode, most * 256, nullptr));
                const int hud = (h - kStereoHudRows) * 240 / h;
                const int top = white_at(r, 0) - white_at(l, 0), mid = white_at(r, 100) - white_at(l, 100);
                CHECK(top == most);                                       // the frame's top row: the most
                CHECK(white_at(r, hud + 2) == white_at(l, hud + 2));      // the HUD: on the glass
                CHECK(mid > 0 && mid < most);
                CHECK(white_at(l, 0) < white_at(r, 0));                   // behind the glass
            }
        }
    }
    // A frame of another size is not drawn here.
    std::vector<uint8_t> px(320 * 200, 0);
    std::vector<uint16_t> l(400 * 240);
    CHECK(!stereo_draw(l.data(), nullptr, StereoFrame{px.data(), 320, 200, 320}, g_pal, kStereoTilt, 0, nullptr));
}

static void test_cutouts()
{
    for (int size = 0; size < 3; size++) {
        const int w = size == 0 ? 640 : 800, h = size == 2 ? 600 : 480;
        std::vector<uint8_t> px((size_t)w * h), tg((size_t)(w / 2) * (h / 2)), rw(h / 2);
        for (int y = 0; y < h; y++)
            for (int x = 0; x < w; x++)
                px[(size_t)y * w + x] = (uint8_t)(((x / 16) + (y / 16)) & 1 ? 2 : 3);   // a chequered floor
        // A bar standing with its foot at 3/4 of the frame, 40 wide, 200 high; and a thin pole.
        const int foot = 3 * h / 4, bx = w / 2 - 20;
        for (int y = foot - 200; y < foot; y++) {
            for (int x = bx; x < bx + 40; x++)
                px[(size_t)y * w + x] = 4;
            px[(size_t)y * w + w / 4] = 1, px[(size_t)y * w + w / 4 + 1] = 1;
        }
        const StereoFrame f{px.data(), w, h, w};
        StereoTags tags;
        tags.tags = tg.data(), tags.rows = rw.data(), tags.w2 = w / 2, tags.h2 = h / 2;
        std::vector<uint16_t> a(400 * 240, 0xdead), b(400 * 240, 0xdead), c(400 * 240, 0xdead), d(400 * 240, 0xdead);
        const int depth = 12 * 256;
        // Tags that are all the ground's, every row through the pixel path: the tilt's pictures exactly.
        CHECK(stereo_draw(a.data(), b.data(), f, g_pal, kStereoTilt, depth, nullptr));
        std::fill(rw.begin(), rw.end(), 1);
        CHECK(stereo_draw(c.data(), d.data(), f, g_pal, kStereoCutouts, depth, &tags));
        CHECK(a == c && b == d);
        // The bar and the pole tagged with their foot's row.
        const uint8_t t = stereo_tag_of_row(foot, h);
        std::fill(rw.begin(), rw.end(), 0);
        for (int y = foot - 200; y < foot; y += 2) {
            rw[y / 2] = 1;
            for (int x = bx; x < bx + 40; x += 2)
                tg[(size_t)(y / 2) * (w / 2) + x / 2] = t;
            tg[(size_t)(y / 2) * (w / 2) + w / 8] = t;
        }
        CHECK(stereo_draw(c.data(), d.data(), f, g_pal, kStereoCutouts, depth, &tags));
        CHECK(std::find(c.begin(), c.end(), 0xdead) == c.end() && std::find(d.begin(), d.end(), 0xdead) == d.end());
        // Upright: the bar's columns the same near its top and at its foot, in each eye; leaning in the tilt.
        const int ytop = (foot - 190) * 240 / h, ybot = (foot - 6) * 240 / h;
        int l0, r0, l1, r1, l2, r2, l3, r3;
        red_edges(c, ytop, l0, r0), red_edges(c, ybot, l1, r1), red_edges(d, ytop, l2, r2), red_edges(d, ybot, l3, r3);
        CHECK(l0 == l1 && r0 == r1 && l2 == l3 && r2 == r3);
        CHECK(l2 > l0);   // behind the glass
        red_edges(a, ytop, l2, r2), red_edges(a, ybot, l3, r3);
        CHECK(l2 < l3);
        // The pole: one line in each eye, not a second one where the ground beside it went.
        for (const std::vector<uint16_t> *eye : {&c, &d}) {
            int whites = 0;
            for (int x = 0; x < 400; x++) {
                const uint16_t v = (*eye)[x * 240 + 239 - ytop];
                whites += (v >> 11) > 24 && ((v >> 5) & 63) > 50 && (v & 31) > 24;
            }
            CHECK(whites >= 1 && whites <= 2);
        }
        // The same tags in a mode that does not read them: the tilt.
        CHECK(stereo_draw(c.data(), d.data(), f, g_pal, kStereoTilt, depth, &tags));
        CHECK(a == c && b == d);
        if (size == 0) {
            stereo_draw(c.data(), d.data(), f, g_pal, kStereoCutouts, depth, &tags);
            save("cutouts-L.png", c.data()), save("cutouts-R.png", d.data());
            save("tilt-L.png", a.data()), save("tilt-R.png", b.data());
            stereo_draw(c.data(), nullptr, f, g_pal, kStereoTagView, 0, &tags);
            save("tags.png", c.data());
        }
    }
}

static void test_tags()
{
    depth::State &g = depth::g;
    for (int size = 0; size < 2; size++) {
        const int w = size ? 800 : 640, h = size ? 600 : 480;
        const uint32_t fb = 0x02000000;
        for (int level = 1; level <= 2; level++) {
            g.level = level;
            depth::world_begin(fb, w, h, w);
            CHECK(g.world && g.seen);
            CHECK(depth::tag_over() == -1);
            // A pixel's address gives its place: a run of 1 at pixels of the even rows.
            int bad = 0;
            for (int y = 0; y < h; y += 2)
                for (int x = 0; x < w; x += 37) {
                    g.cur = 1 + (x + y) % 200;
                    depth::span(fb + (uint32_t)(y * w + x), 1);
                    bad += g.tags[(y / 2) * g.w2 + x / 2] != g.cur || !g.rows[y / 2];
                }
            CHECK(bad == 0);
            StereoTags t;
            CHECK(depth_tags_take(t, true));
            CHECK(!g.seen && g.cur == -1);
            // Odd rows, and addresses outside the buffer, write nothing.
            depth::world_begin(fb, w, h, w);
            g.cur = 77;
            depth::span(fb + (uint32_t)(3 * w + 10), 20);
            depth::span(fb - 5, 3);
            depth::span(fb + (uint32_t)(w * h), 3);
            int any = 0;
            for (int i = 0; i < g.w2 * g.h2; i++)
                any += g.tags[i] != 0;
            CHECK(any == 0);
            // A run to the row's end, and one past it (kept to the row).
            depth::span(fb + (uint32_t)(4 * w + w - 6), 6);
            CHECK(g.tags[2 * g.w2 + g.w2 - 1] == 77 && g.tags[2 * g.w2 + g.w2 - 3] == 77 && g.tags[2 * g.w2 + g.w2 - 4] == 0);
            depth::span(fb + (uint32_t)(6 * w + w - 2), 40);
            CHECK(g.tags[3 * g.w2 + g.w2 - 1] == 77 && g.tags[4 * g.w2] == 0);
            // A foot row's tag gives the row back, to the tags' step.
            for (int y = 0; y < h; y += 7) {
                const int tag = depth::tag_at(y);
                CHECK(tag >= 1 && tag <= kTagRowMost);
                const int back = stereo_row_of_tag((uint8_t)tag, h);
                CHECK(back <= y && y - back < 3);
            }
            // Over the world: the glass, or (level 2, above the HUD) the ground's.
            depth::world_end();
            CHECK(depth::tag_over() == (level == 1 ? kTagGlass : kTagGround));
            CHECK(depth::tag_at(h - 10) == kTagGlass);
            CHECK(depth::tag_at(100) == (level == 1 ? kTagGlass : kTagGround));
            depth::rect(100, 50, 200, 60, kTagGlass);
            CHECK(g.tags[25 * g.w2 + 50] == kTagGlass && g.tags[29 * g.w2 + 99] == kTagGlass && g.tags[30 * g.w2 + 50] == 0 &&
                  g.tags[25 * g.w2 + 100] == 0 && g.rows[25] && g.rows[29]);
            // A frame not taken hands nothing on, and the same picture is written again.
            const uint8_t *was = g.tags;
            CHECK(!depth_tags_take(t, false));
            depth::world_begin(fb, w, h, w);
            CHECK(g.tags == was && g.tags[25 * g.w2 + 50] == 0);
            StereoTags t2;
            CHECK(depth_tags_take(t2, true) && t2.tags == was && t2.w2 == w / 2 && t2.h2 == h / 2);
            depth::world_begin(fb, w, h, w);
            CHECK(g.tags != was);   // the one handed on is left to its reader
            depth_tags_take(t2, true);
        }
        // A frame the scaler does not draw in 3D, or rows not a width apart: no tags.
        g.level = 1;
        depth::world_begin(fb, 640, 400, 640);
        CHECK(!g.world);
        depth::world_begin(fb, w, h, w + 4);
        CHECK(!g.world);
        g.level = 0;
        depth::world_begin(fb, w, h, w);
        CHECK(!g.world && depth::tag_at(100) == -1);
    }
}

int main()
{
    for (int i = 0; i < 256; i++)
        g_pal[i] = (((uint32_t)(i * 7) & 255) << 20) | (((uint32_t)(i * 13) & 255) << 10) | ((uint32_t)(i * 29) & 255);
    g_pal[0] = 0;
    g_pal[1] = (255u << 20) | (255u << 10) | 255;   // white
    g_pal[2] = (40u << 20) | (90u << 10) | 40;      // the floor's two greens
    g_pal[3] = (60u << 20) | (130u << 10) | 60;
    g_pal[4] = (200u << 20) | (40u << 10) | 40;     // red
    test_rows();
    test_cutouts();
    test_tags();
    std::printf(g_fail ? "stereo: %d checks FAILED\n" : "stereo: all checks passed\n", g_fail);
    return g_fail != 0;
}
