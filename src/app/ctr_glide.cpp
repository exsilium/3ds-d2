// The game's Glide mode on the PICA200 (issue #120, an experiment; settings.txt's glide=1).
//
// The game's textures are 8-bit with one palette, which the GPU has no format for: each is turned into
// RGBA5551 at its download (the key's colour with no alpha) and kept in VRAM, which nothing else uses.
// A frame's quads are kept as the game makes them, runs of the same texture and state as one draw,
// and drawn at the swap: the GPU works on a frame while the game makes the next one, so a texture the
// game has overwritten is let go only two swaps later, and the vertices alternate between two buffers.
#include "app/ctr_glide.h"

#include <3ds.h>
#include <citro3d.h>

#include <cstdarg>
#include <cstdio>
#include <cstring>
#include <iterator>
#include <map>
#include <vector>

#include "ctr_glide_shbin.h"

namespace ctr_glide {
namespace {

using rt::glide::Blend;
using rt::glide::State;
using rt::glide::Vertex;

constexpr int kQuads = 1024;      // a frame's most (the game's are 250 to 450)

struct Vtx {
    int16_t x, y, u, v;
    uint8_t r, g, b, a;
};

struct Tex {
    C3D_Tex tex;
    uint32_t bytes = 0;
    int gw = 0, gh = 0;   // the game's size of it (half its rows are kept with `half`)
    bool ok = false, bilinear = false;
};

struct Batch {
    Tex *tex;           // null: the constant's colour alone
    Blend blend;
    bool chroma, bilinear;
    uint32_t constant;  // the combiner's: 0xAABBGGRR
    int first, count;   // quads
};

uint64_t now_us() { return svcGetSystemTick() * 1000000ull / SYSCLOCK_ARM11; }

struct Ctr : rt::glide::Backend {
    void (*log)(const char *) = nullptr;
    bool half = true;
    uint32_t dump_every = 0;

    // The top screen's buffer not shown (a frame two swaps old), as it is: 240 columns of 400 RGB565.
    void dump()
    {
        u16 w = 0, h = 0;
        const void *fb = gfxGetFramebuffer(GFX_TOP, GFX_LEFT, &w, &h);
        char name[64];
        std::snprintf(name, sizeof name, "sdmc:/3ds/3ds-d2/logs/glide%05u.raw", (unsigned)swaps);
        if (FILE *f = fb ? std::fopen(name, "wb") : nullptr) {
            std::fwrite(fb, 2, (size_t)w * h, f);
            std::fclose(f);
        }
    }
    bool started = false, failed = false;
    int width = 640, height = 480;
    C3D_RenderTarget *target = nullptr;
    DVLB_s *dvlb = nullptr;
    shaderProgram_s program;
    int u_projection = -1, u_scale = -1;
    Vtx *vbo[2] = {nullptr, nullptr};
    uint16_t *indices = nullptr, *stage = nullptr;
    int cur = 0, quads = 0;
    std::vector<Batch> batches;
    std::map<uint32_t, Tex *> textures;   // by address
    std::vector<Tex *> retired[2];        // overwritten in this frame, and in the one before
    uint32_t pal5551[256] = {};
    uint32_t pal_rgb[256] = {};
    bool cleared = false;
    uint32_t clear_rgb = 0;
    uint32_t last_address = 0;
    Tex *last_tex = nullptr;
    // The 250 frames' sums.
    uint32_t swaps = 0, n_quads = 0, n_batches = 0, n_uploads = 0, n_dropped = 0, n_no_vram = 0;
    uint64_t us_quad = 0, us_upload = 0, us_draw = 0, us_begin = 0, us_end = 0, t_first = 0, upload_bytes = 0;

    void say(const char *fmt, ...) __attribute__((format(printf, 2, 3)))
    {
        char line[400];
        va_list ap;
        va_start(ap, fmt);
        std::vsnprintf(line, sizeof line, fmt, ap);
        va_end(ap);
        if (log)
            log(line);
    }

    bool start()
    {
        if (started || failed)
            return started;
        if (!C3D_Init(C3D_DEFAULT_CMDBUF_SIZE)) {   // half of it a frame: 0x20000 was too little for 230 draws
            failed = true;
            say("glide: citro3d did not start");
            return false;
        }
        target = C3D_RenderTargetCreate(240, 400, GPU_RB_RGBA8, C3D_DEPTHTYPE{-1});
        dvlb = DVLB_ParseFile((u32 *)ctr_glide_shbin, ctr_glide_shbin_size);
        vbo[0] = (Vtx *)linearAlloc(sizeof(Vtx) * 4 * kQuads);
        vbo[1] = (Vtx *)linearAlloc(sizeof(Vtx) * 4 * kQuads);
        indices = (uint16_t *)linearAlloc(sizeof(uint16_t) * 6 * kQuads);
        stage = (uint16_t *)linearAlloc(half ? 128 * 128 * 2 : 256 * 256 * 2);
        if (!target || !dvlb || !vbo[0] || !vbo[1] || !indices || !stage) {
            failed = true;
            say("glide: no memory for the target (%d), the vertices (%d %d %d) or the textures' staging (%d); linear free %u KiB, VRAM %u KiB",
                !!target, !!vbo[0], !!vbo[1], !!indices, !!stage, (unsigned)(linearSpaceFree() >> 10), (unsigned)(vramSpaceFree() >> 10));
            return false;
        }
        for (int q = 0; q < kQuads; q++) {
            const uint16_t at[6] = {0, 1, 2, 0, 2, 3};
            for (int i = 0; i < 6; i++)
                indices[q * 6 + i] = (uint16_t)(q * 4 + at[i]);
        }
        GSPGPU_FlushDataCache(indices, sizeof(uint16_t) * 6 * kQuads);
        C3D_RenderTargetSetOutput(target, GFX_TOP, GFX_LEFT,
                                  GX_TRANSFER_FLIP_VERT(0) | GX_TRANSFER_OUT_TILED(0) | GX_TRANSFER_RAW_COPY(0) |
                                      GX_TRANSFER_IN_FORMAT(GX_TRANSFER_FMT_RGBA8) | GX_TRANSFER_OUT_FORMAT(GX_TRANSFER_FMT_RGB565) |
                                      GX_TRANSFER_SCALING(GX_TRANSFER_SCALE_NO));
        shaderProgramInit(&program);
        shaderProgramSetVsh(&program, &dvlb->DVLE[0]);
        u_projection = shaderInstanceGetUniformLocation(program.vertexShader, "projection");
        u_scale = shaderInstanceGetUniformLocation(program.vertexShader, "scale");
        started = true;
        say("glide: citro3d up; linear free %u KiB, VRAM free %u KiB", (unsigned)(linearSpaceFree() >> 10), (unsigned)(vramSpaceFree() >> 10));
        return true;
    }

    void open(int w, int h) override
    {
        width = w, height = h;
        start();
    }

    void let_go(Tex *t)
    {
        if (t == last_tex)
            last_tex = nullptr, last_address = 0;
        retired[0].push_back(t);
    }

    void texture(uint32_t address, uint32_t bytes, int w, int h, const uint8_t *px) override
    {
        if (!started)
            return;
        const uint64_t t0 = now_us();
        auto it = textures.lower_bound(address);
        if (it != textures.begin()) {
            auto before = std::prev(it);
            if (before->first + before->second->bytes > address)
                it = before;
        }
        while (it != textures.end() && it->first < address + bytes) {
            let_go(it->second);
            it = textures.erase(it);
        }
        Tex *t = new Tex;
        t->bytes = bytes;
        t->gw = w, t->gh = h;
        // Half the columns and half the rows (a texel the mean of four): the top screen is 400 by 240 for
        // the game's 800 by 600, and the game keeps re-making textures with less than 8 MiB of texture
        // memory, which as RGBA5551 is 16 MiB where VRAM has 6.
        const int sx = half && w >= 16 ? 2 : 1, sy = half && h >= 16 ? 2 : 1;
        w /= sx, h /= sy;
        if (w >= 8 && h >= 8 && w <= 256 && h <= 256 && (w & (w - 1)) == 0 && (h & (h - 1)) == 0) {
            t->ok = C3D_TexInitVRAM(&t->tex, (u16)w, (u16)h, GPU_RGBA5551);
            if (!t->ok) {
                n_no_vram++;
                t->ok = C3D_TexInit(&t->tex, (u16)w, (u16)h, GPU_RGBA5551);
            }
        }
        textures[address] = t;
        if (!t->ok) {
            n_dropped++;
            return;
        }
        C3D_TexSetFilter(&t->tex, GPU_NEAREST, GPU_NEAREST);
        C3D_TexSetWrap(&t->tex, GPU_CLAMP_TO_EDGE, GPU_CLAMP_TO_EDGE);
        // The GPU's order: 8 by 8 tiles, a tile's texels along a Z; the tiles row by row.
        static const uint8_t z[8] = {0, 1, 4, 5, 16, 17, 20, 21};
        const bool vram = (uint32_t)t->tex.data >= 0x1F000000u && (uint32_t)t->tex.data < 0x1F600000u;
        uint16_t *out = vram ? stage : (uint16_t *)t->tex.data;
        const int tw = w >> 3;
        for (int y = 0; y < h; y++) {
            const uint8_t *row = px + (size_t)(y * sy) * t->gw;
            const int up = h - 1 - y;   // the GPU's first row is the bottom one
            uint16_t *tiles = out + (size_t)(up >> 3) * tw * 64 + z[up & 7] * 2;
            if (sx == 1 && sy == 1) {
                for (int x = 0; x < w; x++)
                    tiles[(x >> 3) * 64 + z[x & 7]] = (uint16_t)pal5551[row[x]];
                continue;
            }
            // The mean of the texels that are not the key's colour; none, the key's.
            for (int x = 0; x < w; x++) {
                uint32_t r = 0, g = 0, b = 0, n = 0;
                for (int j = 0; j < sy; j++)
                    for (int i = 0; i < sx; i++) {
                        const uint32_t c = pal5551[row[(size_t)j * t->gw + x * sx + i]];
                        if (c & 1)
                            r += c >> 11, g += (c >> 6) & 31, b += (c >> 1) & 31, n++;
                    }
                static const uint8_t mul[5] = {0, 32, 16, 11, 8};   // 32 / n
                const uint32_t m = mul[n];
                tiles[(x >> 3) * 64 + z[x & 7]] =
                    n ? (uint16_t)((((r * m) >> 5) << 11) | (((g * m) >> 5) << 6) | (((b * m) >> 5) << 1) | 1) : 0;
            }
        }
        const uint32_t size = (uint32_t)w * h * 2;
        if (vram) {
            GSPGPU_FlushDataCache(stage, size);
            C3D_SyncTextureCopy((u32 *)stage, 0, (u32 *)t->tex.data, 0, size, 8);
        } else {
            C3D_TexFlush(&t->tex);
        }
        n_uploads++;
        upload_bytes += size;
        us_upload += now_us() - t0;
    }

    void palette(const uint32_t argb[256]) override
    {
        for (int i = 0; i < 256; i++) {
            const uint32_t c = argb[i] & 0xffffff, r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
            pal_rgb[i] = c;
            pal5551[i] = ((r >> 3) << 11) | ((g >> 3) << 6) | ((b >> 3) << 1) | (c != 0);
        }
    }

    void clear(uint32_t rgb) override
    {
        cleared = true;
        clear_rgb = rgb;
        quads = 0;
        batches.clear();
    }

    void fan(const State &st, const Vertex v[4]) override
    {
        if (!started || quads >= kQuads)
            return;
        const uint64_t t0 = now_us();
        Tex *t = nullptr;
        if (st.textured) {
            if (st.texture == last_address && last_tex) {
                t = last_tex;
            } else {
                const auto it = textures.find(st.texture);
                if (it == textures.end() || !it->second->ok)
                    return;
                t = last_tex = it->second;
                last_address = st.texture;
            }
        }
        const uint32_t constant = ((uint32_t)st.alpha << 24) | ((st.constant & 0xff) << 16) | (st.constant & 0xff00) | ((st.constant >> 16) & 0xff);
        Batch *b = batches.empty() ? nullptr : &batches.back();
        if (!b || b->tex != t || b->blend != st.blend || b->chroma != st.chroma || b->bilinear != st.bilinear || b->constant != constant) {
            batches.push_back(Batch{t, st.blend, st.chroma, st.bilinear, constant, quads, 0});
            b = &batches.back();
        }
        b->count++;
        Vtx *o = vbo[cur] + quads * 4;
        const float su = t ? 8192.0f / t->gw : 0, sv = t ? 8192.0f / t->gh : 0;
        for (int i = 0; i < 4; i++) {
            o[i].x = (int16_t)(v[i].x * 8.0f);
            o[i].y = (int16_t)(v[i].y * 8.0f);
            o[i].u = (int16_t)(v[i].s * su);
            o[i].v = (int16_t)(v[i].t * sv);
            o[i].r = (uint8_t)(v[i].argb >> 16);
            o[i].g = (uint8_t)(v[i].argb >> 8);
            o[i].b = (uint8_t)v[i].argb;
            o[i].a = 255;
        }
        quads++;
        us_quad += now_us() - t0;
    }

    void swap() override
    {
        if (!started)
            return;
        const uint64_t t0 = now_us();
        if (!t_first)
            t_first = t0;
        GSPGPU_FlushDataCache(vbo[cur], sizeof(Vtx) * 4 * (quads ? quads : 1));
        C3D_FrameBegin(0);   // waits for the GPU to be done with the last frame (and not for a vertical blank)
        if (dump_every && swaps % dump_every == dump_every - 1)
            dump();
        // The frame before this one is drawn: what it used and the game overwrote since is free.
        for (Tex *t : retired[1]) {
            if (t->ok)
                C3D_TexDelete(&t->tex);
            delete t;
        }
        retired[1].swap(retired[0]);
        retired[0].clear();
        const uint64_t t1 = now_us();
        if (cleared)
            C3D_RenderTargetClear(target, C3D_CLEAR_COLOR, ((clear_rgb & 0xffffff) << 8) | 0xff, 0);
        C3D_FrameDrawOn(target);
        C3D_BindProgram(&program);
        C3D_AttrInfo *attr = C3D_GetAttrInfo();
        AttrInfo_Init(attr);
        AttrInfo_AddLoader(attr, 0, GPU_SHORT, 2);
        AttrInfo_AddLoader(attr, 1, GPU_SHORT, 2);
        AttrInfo_AddLoader(attr, 2, GPU_UNSIGNED_BYTE, 4);
        C3D_BufInfo *buf = C3D_GetBufInfo();
        BufInfo_Init(buf);
        BufInfo_Add(buf, vbo[cur], sizeof(Vtx), 3, 0x210);
        C3D_Mtx m;
        Mtx_OrthoTilt(&m, 0.0f, (float)width, (float)height, 0.0f, 0.0f, 1.0f, true);
        C3D_FVUnifMtx4x4(GPU_VERTEX_SHADER, u_projection, &m);
        C3D_FVUnifSet(GPU_VERTEX_SHADER, u_scale, 1.0f / 8.0f, 1.0f / 8192.0f, 1.0f / 255.0f, 0.0f);
        C3D_DepthTest(false, GPU_ALWAYS, GPU_WRITE_COLOR);
        C3D_CullFace(GPU_CULL_NONE);
        // Only what differs from the draw before is set: the command buffer has room for so much.
        int env_kind = -1, blend = -1, test = -1;
        uint32_t env_colour = 0;
        const Tex *bound = nullptr;
        for (const Batch &b : batches) {
            const int kind = !b.tex ? 0 : b.chroma ? 1 : 2;
            if (kind != env_kind || b.constant != env_colour) {
                C3D_TexEnv *env = C3D_GetTexEnv(0);
                C3D_TexEnvInit(env);
                if (kind == 0) {
                    C3D_TexEnvSrc(env, C3D_Both, GPU_CONSTANT, GPU_CONSTANT, GPU_CONSTANT);
                    C3D_TexEnvFunc(env, C3D_Both, GPU_REPLACE);
                } else {
                    C3D_TexEnvSrc(env, C3D_RGB, GPU_TEXTURE0, GPU_PRIMARY_COLOR, GPU_PRIMARY_COLOR);
                    C3D_TexEnvFunc(env, C3D_RGB, GPU_MODULATE);
                    if (kind == 1) {
                        C3D_TexEnvSrc(env, C3D_Alpha, GPU_TEXTURE0, GPU_CONSTANT, GPU_CONSTANT);
                        C3D_TexEnvFunc(env, C3D_Alpha, GPU_MODULATE);
                    } else {
                        C3D_TexEnvSrc(env, C3D_Alpha, GPU_CONSTANT, GPU_CONSTANT, GPU_CONSTANT);
                        C3D_TexEnvFunc(env, C3D_Alpha, GPU_REPLACE);
                    }
                }
                C3D_TexEnvColor(env, b.constant);
                env_kind = kind, env_colour = b.constant;
            }
            if (b.tex && (b.tex != bound || b.tex->bilinear != b.bilinear)) {
                if (b.tex->bilinear != b.bilinear) {
                    const GPU_TEXTURE_FILTER_PARAM f = b.bilinear ? GPU_LINEAR : GPU_NEAREST;
                    C3D_TexSetFilter(&b.tex->tex, f, f);
                    b.tex->bilinear = b.bilinear;
                }
                C3D_TexBind(0, &b.tex->tex);
                bound = b.tex;
            }
            if (test != (kind == 1)) {
                C3D_AlphaTest(kind == 1, GPU_GREATER, 0);
                test = kind == 1;
            }
            if (blend != (int)b.blend) {
                switch (b.blend) {
                case Blend::Opaque: C3D_AlphaBlend(GPU_BLEND_ADD, GPU_BLEND_ADD, GPU_ONE, GPU_ZERO, GPU_ONE, GPU_ZERO); break;
                case Blend::Alpha:
                    C3D_AlphaBlend(GPU_BLEND_ADD, GPU_BLEND_ADD, GPU_SRC_ALPHA, GPU_ONE_MINUS_SRC_ALPHA, GPU_ONE, GPU_ZERO);
                    break;
                case Blend::Add: C3D_AlphaBlend(GPU_BLEND_ADD, GPU_BLEND_ADD, GPU_ONE, GPU_ONE, GPU_ONE, GPU_ZERO); break;
                case Blend::Multiply: C3D_AlphaBlend(GPU_BLEND_ADD, GPU_BLEND_ADD, GPU_ZERO, GPU_SRC_COLOR, GPU_ONE, GPU_ZERO); break;
                }
                blend = (int)b.blend;
            }
            C3D_DrawElements(GPU_TRIANGLES, b.count * 6, C3D_UNSIGNED_SHORT, indices + b.first * 6);
        }
        const uint64_t t2 = now_us();
        C3D_FrameEnd(0);
        const uint64_t t3 = now_us();
        us_begin += t1 - t0, us_draw += t2 - t1, us_end += t3 - t2;
        n_quads += quads, n_batches += batches.size();
        cur ^= 1;
        quads = 0;
        batches.clear();
        cleared = false;
        if (++swaps % 250 == 0) {
            say("glide: 250 frames in %u ms (%.1f ms a frame); a frame: %.1f quads in %.1f draws, the quads' vertices %.2f ms, waiting for the GPU %.2f ms, the draws %.2f ms, the end %.2f ms; "
                "textures: %u downloads (%u KiB) in %.1f ms, %u held, %u not in VRAM, %u dropped; free: VRAM %u KiB, linear %u KiB",
                (unsigned)((t3 - t_first) / 1000), (t3 - t_first) / 250000.0, n_quads / 250.0, n_batches / 250.0, us_quad / 250000.0,
                us_begin / 250000.0, us_draw / 250000.0, us_end / 250000.0, (unsigned)n_uploads, (unsigned)(upload_bytes >> 10),
                us_upload / 1000.0, (unsigned)textures.size(), (unsigned)n_no_vram, (unsigned)n_dropped, (unsigned)(vramSpaceFree() >> 10),
                (unsigned)(linearSpaceFree() >> 10));
            n_quads = n_batches = n_uploads = n_dropped = n_no_vram = 0;
            us_quad = us_upload = us_draw = us_begin = us_end = upload_bytes = 0;
            t_first = t3;
        }
    }
};

Ctr g_ctr;

}  // namespace

rt::glide::Backend *backend(void (*log)(const char *line), bool half_rows, uint32_t dump_every)
{
    g_ctr.log = log;
    g_ctr.half = half_rows;
    g_ctr.dump_every = dump_every;
    return &g_ctr;
}

}  // namespace ctr_glide
