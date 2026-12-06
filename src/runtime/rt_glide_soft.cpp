// The Glide backend in software (rt_glide.h, issue #120): the lane's reference picture of what the
// game draws in its Glide mode, to compare a GPU backend's with. Plain and slow: a loop a pixel.
#include "runtime/rt_glide.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <map>
#include <vector>

namespace rt {
namespace glide {
namespace {

struct Texture {
    uint32_t bytes = 0;
    int width = 0, height = 0;
    std::vector<uint8_t> indices;
};

struct Soft : Backend {
    int w = 0, h = 0;
    std::vector<uint32_t> back, front;
    std::map<uint32_t, Texture> textures;   // by address
    uint32_t pal[256] = {};
    uint32_t swaps = 0, not_rect = 0, no_texture = 0, quads = 0;

    void open(int width, int height) override
    {
        w = width, h = height;
        back.assign((size_t)w * h, 0);
        front = back;
    }
    void texture(uint32_t address, uint32_t bytes, int width, int height, const uint8_t *indices) override
    {
        // What the new one lies over is gone: the game's cache gives the same addresses to other textures.
        for (auto it = textures.begin(); it != textures.end();)
            it = it->first < address + bytes && address < it->first + it->second.bytes ? textures.erase(it) : std::next(it);
        Texture &t = textures[address];
        t.bytes = bytes;
        t.width = width, t.height = height;
        t.indices.assign(indices, indices + (size_t)width * height);
    }
    void palette(const uint32_t argb[256]) override { std::memcpy(pal, argb, sizeof pal); }
    void clear(uint32_t rgb) override { std::fill(back.begin(), back.end(), rgb & 0xffffff); }
    void (*hook)(const SoftFrame &) = nullptr;
    void swap() override
    {
        front = back;
        swaps++;
        if (swaps % 250 == 0) {
            std::fprintf(stderr, "[rt] glide soft: %u quads in 250 frames, %u of them not rectangles (the floor's diamonds), %u with no texture at their address; %u textures held\n",
                         (unsigned)quads, (unsigned)not_rect, (unsigned)no_texture, (unsigned)textures.size());
            quads = not_rect = no_texture = 0;
        }
        if (hook) {
            SoftFrame f;
            f.width = w, f.height = h, f.pixels = front.data(), f.swaps = swaps;
            hook(f);
        }
    }

    // The fan's two triangles, each pixel's centre tested against the three edges (a pixel on an edge
    // the two share is the first's), s, t and the colour by its barycentric weights.
    void quad(const State &st, const Vertex v[4]) override
    {
        quads++;
        const Texture *tex = nullptr;
        if (st.textured) {
            const auto it = textures.find(st.texture);
            if (it == textures.end()) {
                no_texture++;
                return;
            }
            tex = &it->second;
        }
        bool rect = true;
        for (int i = 0; i < 4; i++)
            rect = rect && (v[i].x == v[(i + 1) & 3].x || v[i].y == v[(i + 1) & 3].y);
        not_rect += !rect;
        const int tri[2][3] = {{0, 1, 2}, {0, 2, 3}};
        for (int k = 0; k < 2; k++) {
            const Vertex &a = v[tri[k][0]], &b = v[tri[k][1]], &c = v[tri[k][2]];
            const float area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
            if (area == 0)
                continue;
            const int px0 = std::max((int)std::floor(std::min({a.x, b.x, c.x})), std::max(st.clip[0], 0)),
                      px1 = std::min((int)std::ceil(std::max({a.x, b.x, c.x})), std::min(st.clip[2], w)),
                      py0 = std::max((int)std::floor(std::min({a.y, b.y, c.y})), std::max(st.clip[1], 0)),
                      py1 = std::min((int)std::ceil(std::max({a.y, b.y, c.y})), std::min(st.clip[3], h));
            for (int y = py0; y < py1; y++)
                for (int x = px0; x < px1; x++) {
                    const float fx = x + 0.5f, fy = y + 0.5f;
                    float w0 = ((b.x - fx) * (c.y - fy) - (b.y - fy) * (c.x - fx)) / area,
                          w1 = ((c.x - fx) * (a.y - fy) - (c.y - fy) * (a.x - fx)) / area, w2 = 1.0f - w0 - w1;
                    if (w0 < 0 || w1 < 0 || w2 < 0)
                        continue;
                    // The edge the two triangles share (a to c): the first has it, the second not.
                    if (k == 1 && w2 == 0)
                        continue;
                    uint32_t rgb = st.constant;
                    if (tex) {
                        const float s = a.s * w0 + b.s * w1 + c.s * w2, t = a.t * w0 + b.t * w1 + c.t * w2;
                        const int tx = std::min(std::max((int)std::floor(s), 0), tex->width - 1),
                                  ty = std::min(std::max((int)std::floor(t), 0), tex->height - 1);
                        const uint32_t texel = pal[tex->indices[(size_t)ty * tex->width + tx]] & 0xffffff;
                        if (st.chroma && texel == st.key)
                            continue;
                        uint32_t out = 0;
                        for (int shift = 0; shift < 24; shift += 8) {
                            const float lit = ((a.argb >> shift) & 255) * w0 + ((b.argb >> shift) & 255) * w1 + ((c.argb >> shift) & 255) * w2;
                            out |= (uint32_t)(((texel >> shift) & 255) * lit / 255.0f + 0.5f) << shift;
                        }
                        rgb = out;
                    }
                    uint32_t &dst = back[(size_t)y * w + x];
                    uint32_t out = 0;
                    switch (st.blend) {
                    case Blend::Opaque: out = rgb; break;
                    case Blend::Alpha:
                        for (int shift = 0; shift < 24; shift += 8)
                            out |= ((((rgb >> shift) & 255) * st.alpha + ((dst >> shift) & 255) * (255 - st.alpha) + 127) / 255) << shift;
                        break;
                    case Blend::Add:
                        for (int shift = 0; shift < 24; shift += 8)
                            out |= std::min<uint32_t>(((rgb >> shift) & 255) + ((dst >> shift) & 255), 255) << shift;
                        break;
                    case Blend::Multiply:
                        for (int shift = 0; shift < 24; shift += 8)
                            out |= ((((rgb >> shift) & 255) * ((dst >> shift) & 255) + 127) / 255) << shift;
                        break;
                    }
                    dst = out;
                }
        }
    }
};

Soft g_soft;

}  // namespace

Backend *soft_backend() { return &g_soft; }
void set_soft_swap_hook(void (*hook)(const SoftFrame &)) { g_soft.hook = hook; }
SoftFrame soft_frame()
{
    SoftFrame f;
    f.width = g_soft.w, f.height = g_soft.h;
    f.pixels = g_soft.front.empty() ? nullptr : g_soft.front.data();
    f.swaps = g_soft.swaps;
    return f;
}

}  // namespace glide
}  // namespace rt
