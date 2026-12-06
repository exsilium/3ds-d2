// glide3x.dll, counted (issue #120, an experiment: can the PICA200 draw the game?).
//
// Game.exe 1.14d carries its Glide renderer and loads glide3x.dll at run time when it is started with
// -3dfx: 45 calls by name. This is that DLL as shims that draw nothing and count everything, so the
// game can be run in its Glide mode and two things read off:
//
//   - what the game's own code costs a frame in that mode, beside its software mode (the lane's block
//     counter, docs/natives.md "Measuring");
//   - what a Glide backend would be given a frame: triangles, texture downloads and their bytes,
//     palette downloads, changes of texture and of blend state. Every 250 buffer swaps, a line:
//       glide: 250 frames: <n> triangles a frame in <n> draws ...
//
// Off unless rt::glide_enable (the lane's D2_GLIDE=1): without it LoadLibrary("glide3x.dll") fails as
// before and the game has no Glide mode.
#include "runtime/rt_glide.h"
#include "runtime/rt_host.h"

#include "runtime/bridge.h"
#include "runtime/cpu.h"
#include "runtime/guest_scratch.h"

#include <cstdio>
#include <cstring>
#include <functional>
#include <map>
#include <set>
#include <string>
#include <vector>

using namespace d2rt;

namespace rt {
namespace {

bool g_glide_on = false;
// What the game has set, for the backend (rt::glide::set_backend); null, the calls are counted alone.
glide::Backend *g_backend = nullptr;
glide::State g_state;
uint32_t g_color_format = 0;        // grSstWinOpen's: 0 ARGB, 1 ABGR, 2 RGBA, 3 BGRA, for the constant and the key
uint32_t g_blend_src = 4, g_blend_dst = 0;
std::map<uint32_t, uint32_t> g_tex_scale;   // by address: the longer side, s and t being 0..256 over it
// A colour as the game gives it, to 0x00RRGGBB and its alpha.
uint32_t rgb_of(uint32_t v, uint8_t *alpha = nullptr)
{
    uint32_t a, r, g, b;
    switch (g_color_format) {
    default: a = v >> 24, r = v >> 16 & 255, g = v >> 8 & 255, b = v & 255; break;
    case 1: a = v >> 24, b = v >> 16 & 255, g = v >> 8 & 255, r = v & 255; break;
    case 2: r = v >> 24, g = v >> 16 & 255, b = v >> 8 & 255, a = v & 255; break;
    case 3: b = v >> 24, g = v >> 16 & 255, r = v >> 8 & 255, a = v & 255; break;
    }
    if (alpha)
        *alpha = (uint8_t)a;
    return r << 16 | g << 8 | b;
}

// Glide 3's names for what the game asks of grGet and grGetString.
enum : uint32_t {
    GR_BITS_DEPTH = 0x01, GR_BITS_RGBA = 0x02, GR_FIFO_FULLNESS = 0x03, GR_FOG_TABLE_ENTRIES = 0x04, GR_GAMMA_TABLE_ENTRIES = 0x05,
    GR_GLIDE_STATE_SIZE = 0x06, GR_GLIDE_VERTEXLAYOUT_SIZE = 0x07, GR_IS_BUSY = 0x08, GR_LFB_PIXEL_PIPE = 0x09,
    GR_MAX_TEXTURE_SIZE = 0x0a, GR_MAX_TEXTURE_ASPECT_RATIO = 0x0b, GR_MEMORY_FB = 0x0c, GR_MEMORY_TMU = 0x0d, GR_MEMORY_UMA = 0x0e,
    GR_NUM_BOARDS = 0x0f, GR_NON_POWER_OF_TWO_TEXTURES = 0x10, GR_NUM_FB = 0x11, GR_NUM_SWAP_HISTORY_BUFFER = 0x12, GR_NUM_TMU = 0x13,
    GR_PENDING_BUFFERSWAPS = 0x14, GR_REVISION_FB = 0x15, GR_REVISION_TMU = 0x16, GR_STATS_LINES = 0x17,
    GR_TEXTURE_ALIGN = 0x24, GR_VIDEO_POSITION = 0x25, GR_VIEWPORT = 0x26, GR_WDEPTH_MIN_MAX = 0x27, GR_ZDEPTH_MIN_MAX = 0x28,
    GR_EXTENSION = 0xa0, GR_HARDWARE = 0xa1, GR_RENDERER = 0xa2, GR_VENDOR = 0xa3, GR_VERSION = 0xa4,
};
uint32_t kTmuBytes = 16u << 20;   // (rt::glide_set_memory) what a card's texture memory is said to be: the game's texture cache lives in it

std::set<uint64_t> g_seen;                  // every download's texels, hashed
uint32_t g_again = 0;                      // this window's downloads of texels seen before
std::map<uint32_t, uint32_t> g_window_sizes;   // this window's downloads by size

struct Count {
    uint32_t frames = 0, draws = 0, triangles = 0, lines = 0, points = 0;
    uint32_t tex_downloads = 0, tex_bytes = 0, tables = 0, tex_sources = 0, same_source = 0;
    uint32_t blend = 0, alpha_combine = 0, color_combine = 0, tex_combine = 0, constant = 0, clip = 0, chroma = 0, filter = 0;
    uint32_t lfb_locks = 0, clears = 0;
    std::map<uint32_t, uint32_t> tex_formats, tex_sizes;   // by format; by (large LOD << 8 | aspect)
} g_n;
uint32_t g_source = ~0u, g_width = 640, g_height = 480, g_lfb = 0;
std::map<uint32_t, uint32_t> g_asked;   // grGet names the shim has no answer for, said once
// Every distinct setting the game makes of each state call, with how often: what a backend has to know.
std::map<std::string, uint32_t> g_states;
void state(Cpu &c, const char *name, uint32_t argc)
{
    char key[160];
    int at = std::snprintf(key, sizeof key, "%s(", name);
    for (uint32_t i = 0; i < argc && at < (int)sizeof key - 12; i++)
        at += std::snprintf(key + at, sizeof key - at, i ? ",%x" : "%x", (unsigned)c.arg(i));
    std::snprintf(key + at, sizeof key - at, ")");
    g_states[key]++;
}
uint32_t g_draw_samples = 0;
struct Layout {
    int xy = -1, z = -1, w = -1, q = -1, a = -1, rgb = -1, pargb = -1, st0 = -1, q0 = -1;
} g_layout;
float rdf(Cpu &c, uint32_t va)
{
    const uint32_t u = c.read_u32(va);
    float f;
    std::memcpy(&f, &u, 4);
    return f;
}
// The first vertices of a few draws in play, as the game's layout has them: positions, colours, s and t.
void sample(Cpu &c, uint32_t mode, uint32_t count, const std::function<uint32_t(uint32_t)> &vertex)
{
    if (g_n.frames < 200 || g_draw_samples >= 24 || g_layout.xy < 0)
        return;
    g_draw_samples++;
    std::string line;
    char item[96];
    for (uint32_t i = 0; i < count && i < 4; i++) {
        const uint32_t v = vertex(i);
        std::snprintf(item, sizeof item, " (%.1f,%.1f", rdf(c, v + g_layout.xy), rdf(c, v + g_layout.xy + 4));
        line += item;
        if (g_layout.pargb >= 0) {
            std::snprintf(item, sizeof item, " argb %08x", (unsigned)c.read_u32(v + g_layout.pargb));
            line += item;
        }
        if (g_layout.st0 >= 0) {
            std::snprintf(item, sizeof item, " st %.1f,%.1f", rdf(c, v + g_layout.st0), rdf(c, v + g_layout.st0 + 4));
            line += item;
        }
        if (g_layout.q >= 0) {
            std::snprintf(item, sizeof item, " q %.3f", rdf(c, v + g_layout.q));
            line += item;
        }
        line += ")";
    }
    logf("glide: draw mode %u, %u vertices:%s", (unsigned)mode, (unsigned)count, line.c_str());
}
void states_line()
{
    for (const auto &k : g_states)
        logf("glide: state %s x%u", k.first.c_str(), (unsigned)k.second);
    logf("glide: vertex layout: xy %d z %d w %d q %d a %d rgb %d pargb %d st0 %d q0 %d", g_layout.xy, g_layout.z, g_layout.w,
         g_layout.q, g_layout.a, g_layout.rgb, g_layout.pargb, g_layout.st0, g_layout.q0);
}

// GrTexInfo {smallLodLog2, largeLodLog2, aspectRatioLog2, format, data}: the bytes of its largest level
// (the game downloads no mip maps: grTexMipMapMode is told so). A LOD is log2 of the longer side; the
// aspect's sign says which side is the longer.
uint32_t tex_bytes(Cpu &c, uint32_t info, uint32_t *w_out = nullptr, uint32_t *h_out = nullptr)
{
    const int32_t large = (int32_t)c.read_u32(info + 4), aspect = (int32_t)c.read_u32(info + 8);
    const uint32_t format = c.read_u32(info + 12);
    const uint32_t side = 1u << (large & 15), other = side >> ((aspect < 0 ? -aspect : aspect) & 7);
    const uint32_t w = aspect >= 0 ? side : other, h = aspect >= 0 ? other : side;
    if (w_out)
        *w_out = w;
    if (h_out)
        *h_out = h;
    const bool wide = format >= 0x8 && format != 0x0d;   // 16-bit formats from GR_TEXFMT_ARGB_8332 up
    return w * h * (wide ? 2 : 1);
}

void line()
{
    const Count &n = g_n;
    const uint32_t f = n.frames ? n.frames : 1;
    std::string formats, sizes;
    char item[40];
    for (const auto &k : n.tex_formats) {
        std::snprintf(item, sizeof item, " %x:%u", (unsigned)k.first, (unsigned)k.second);
        formats += item;
    }
    for (const auto &k : n.tex_sizes) {
        std::snprintf(item, sizeof item, " %ux%u:%u", (unsigned)(k.first >> 16), (unsigned)(k.first & 0xffff), (unsigned)k.second);
        sizes += item;
    }
    logf("glide: %u frames: %.1f triangles a frame in %.1f draws (%.1f lines, %.1f points); textures: %.2f downloads a frame, "
         "%.1f KiB a frame, %.2f palettes a frame, %.1f changes of texture (%.1f asked again for the one set); state: blend %.1f, "
         "alpha %.1f, colour %.1f, tex %.1f, constant %.1f, clip %.1f, chroma %.1f; lfb locks %u, clears %.1f",
         (unsigned)n.frames, (double)n.triangles / f, (double)n.draws / f, (double)n.lines / f, (double)n.points / f,
         (double)n.tex_downloads / f, (double)n.tex_bytes / 1024 / f, (double)n.tables / f, (double)n.tex_sources / f,
         (double)n.same_source / f, (double)n.blend / f, (double)n.alpha_combine / f, (double)n.color_combine / f,
         (double)n.tex_combine / f, (double)n.constant / f, (double)n.clip / f, (double)n.chroma / f, (unsigned)n.lfb_locks,
         (double)n.clears / f);
    if (n.tex_downloads)
        logf("glide: downloads by format:%s; by size:%s; %u of them texels downloaded before", formats.c_str(), sizes.c_str(),
             (unsigned)g_again);
    g_again = 0;
    g_window_sizes.clear();
    static uint32_t lines = 0;
    if (++lines == 8 || lines == 11)   // once in the menus' wake and once in play
        states_line();
    const uint32_t frames = g_n.frames;
    g_n = Count();
    g_n.frames = 0;
    (void)frames;
}

uint32_t gr_get(Cpu &c)
{
    const uint32_t name = c.arg(0), length = c.arg(1), out = c.arg(2);
    uint32_t v[4] = {0, 0, 0, 0}, n = 4;
    switch (name) {
    case GR_BITS_DEPTH: v[0] = 16; break;
    case GR_BITS_RGBA: v[0] = 5, v[1] = 6, v[2] = 5, v[3] = 0, n = 16; break;
    case GR_FIFO_FULLNESS: v[0] = 0; break;
    case GR_FOG_TABLE_ENTRIES: v[0] = 64; break;
    case GR_GAMMA_TABLE_ENTRIES: v[0] = 256; break;
    case GR_GLIDE_STATE_SIZE: v[0] = 0x400; break;
    case GR_GLIDE_VERTEXLAYOUT_SIZE: v[0] = 0x100; break;
    case GR_IS_BUSY: v[0] = 0; break;
    case GR_LFB_PIXEL_PIPE: v[0] = 0; break;
    case GR_MAX_TEXTURE_SIZE: v[0] = 256; break;
    case GR_MAX_TEXTURE_ASPECT_RATIO: v[0] = 3; break;
    case GR_MEMORY_FB: v[0] = 4u << 20; break;
    case GR_MEMORY_TMU: v[0] = kTmuBytes; break;
    case GR_MEMORY_UMA: v[0] = 0; break;
    case 0x2a: v[0] = 8; break;   // GR_BITS_GAMMA
    case GR_NUM_BOARDS: v[0] = 1; break;
    case GR_NON_POWER_OF_TWO_TEXTURES: v[0] = 0; break;
    case GR_NUM_FB: v[0] = 1; break;
    case GR_NUM_SWAP_HISTORY_BUFFER: v[0] = 0; break;
    case GR_NUM_TMU: v[0] = 1; break;
    case GR_PENDING_BUFFERSWAPS: v[0] = 0; break;
    case GR_REVISION_FB: v[0] = 2; break;
    case GR_REVISION_TMU: v[0] = 1; break;
    case GR_TEXTURE_ALIGN: v[0] = 8; break;
    case GR_VIEWPORT: v[0] = 0, v[1] = 0, v[2] = g_width, v[3] = g_height, n = 16; break;
    case GR_WDEPTH_MIN_MAX: v[0] = 0, v[1] = 0xffff, n = 8; break;
    case GR_ZDEPTH_MIN_MAX: v[0] = 0xffff, v[1] = 0, n = 8; break;
    default:
        if (g_asked[name]++ == 0)
            logf("glide: grGet %x (%u bytes) has no answer here: 0", (unsigned)name, (unsigned)length);
        break;
    }
    if (n > length)
        n = length & ~3u;
    for (uint32_t i = 0; i < n; i += 4)
        c.write_u32(out + i, v[i / 4]);
    return n;
}

uint32_t gr_get_string(Cpu &c)
{
    static std::map<uint32_t, uint32_t> at;
    const uint32_t name = c.arg(0);
    const char *s = name == GR_EXTENSION ? " " : name == GR_HARDWARE ? "Voodoo2" : name == GR_RENDERER ? "Glide" :
                    name == GR_VENDOR ? "3Dfx Interactive" : name == GR_VERSION ? "3.0" : "";
    if (!at.count(name))
        at[name] = wx86_scratch_put_cstr(c, s);
    return at[name];
}

// grSstWinOpen(hwnd, resolution, refresh, colour format, origin, colour buffers, aux buffers): a context.
// The resolution is Glide's number for it: 7 is 640x480, 8 is 800x600.
uint32_t win_open(Cpu &c)
{
    const uint32_t res = c.arg(1);
    g_width = res == 8 ? 800 : 640;
    g_height = res == 8 ? 600 : 480;
    g_color_format = c.arg(3);
    g_state = glide::State();
    g_state.clip[2] = (int)g_width, g_state.clip[3] = (int)g_height;
    if (g_backend)
        g_backend->open((int)g_width, (int)g_height);
    logf("glide: grSstWinOpen: resolution %u (%ux%u), refresh %u, colour format %u, origin %u, %u colour and %u aux buffers",
         (unsigned)res, (unsigned)g_width, (unsigned)g_height, (unsigned)c.arg(2), (unsigned)c.arg(3), (unsigned)c.arg(4),
         (unsigned)c.arg(5), (unsigned)c.arg(6));
    return 1;
}

// grLfbLock(type, buffer, write mode, origin, pixel pipeline, info): a frame buffer of our own for the
// game to write or read (its screenshots; a cinematic's frames), 16 bits a pixel.
uint32_t lfb_lock(Cpu &c)
{
    const uint32_t info = c.arg(5);
    g_n.lfb_locks++;
    if (!g_lfb)
        g_lfb = va_alloc(1024 * 600 * 2, 0x91de);
    if (!g_lfb || !info)
        return 0;
    c.write_u32(info + 4, g_lfb);       // lfbPtr
    c.write_u32(info + 8, 1024 * 2);    // strideInBytes
    c.write_u32(info + 12, c.arg(2));   // writeMode
    c.write_u32(info + 16, c.arg(3));   // origin
    return 1;
}

// A fan of four to the backend: the vertices as the game's layout has them (x, y, a packed colour,
// s and t over 0..256 of the texture's longer side).
void to_backend(Cpu &c, uint32_t mode, uint32_t count, const std::function<uint32_t(uint32_t)> &vertex)
{
    if (!g_backend || mode != 5 || count != 4 || g_layout.xy < 0)
        return;
    const auto sc = g_tex_scale.find(g_state.texture);
    const float scale = sc == g_tex_scale.end() ? 1.0f : (float)sc->second / 256.0f;
    glide::Vertex v[4];
    for (uint32_t i = 0; i < 4; i++) {
        const uint32_t at = vertex(i);
        v[i].x = rdf(c, at + g_layout.xy);
        v[i].y = rdf(c, at + g_layout.xy + 4);
        v[i].argb = g_layout.pargb >= 0 ? c.read_u32(at + g_layout.pargb) : 0xffffffffu;
        v[i].s = g_layout.st0 >= 0 ? rdf(c, at + g_layout.st0) * scale : 0;
        v[i].t = g_layout.st0 >= 0 ? rdf(c, at + g_layout.st0 + 4) * scale : 0;
    }
    g_backend->fan(g_state, v);
}

uint32_t draw_array(uint32_t mode, uint32_t count)
{
    g_n.draws++;
    switch (mode) {
    case 0: g_n.points += count; break;                          // GR_POINTS
    case 1: g_n.lines += count > 1 ? count - 1 : 0; break;       // GR_LINE_STRIP
    case 2: g_n.lines += count / 2; break;                       // GR_LINES
    case 3: g_n.triangles += count > 2 ? count - 2 : 0; break;   // GR_POLYGON
    case 4: case 5: case 7: case 8: g_n.triangles += count > 2 ? count - 2 : 0; break;   // strips and fans
    case 6: g_n.triangles += count / 3; break;                   // GR_TRIANGLES
    default: break;
    }
    return 0;
}

}  // namespace

namespace glide {
void set_backend(Backend *backend) { g_backend = backend; }
}  // namespace glide

void glide_enable(bool on) { g_glide_on = on; }
void glide_set_memory(uint32_t bytes) { kTmuBytes = bytes; }
bool glide_enabled() { return g_glide_on; }

void install_glide(Bridge &br)
{
    struct Fn {
        const char *name;
        uint32_t argc;
        std::function<uint32_t(Cpu &)> fn;
    };
    auto nothing = [](Cpu &) { return 0u; };
    auto one = [](Cpu &) { return 1u; };
    const Fn fns[] = {
        {"_grGlideInit@0", 0, nothing},
        {"_grGlideShutdown@0", 0, nothing},
        {"_grSstSelect@4", 1, nothing},
        {"_grSstWinOpen@28", 7, win_open},
        {"_grSstWinClose@4", 1, one},
        {"_grGet@12", 3, gr_get},
        {"_grGetString@4", 1, gr_get_string},
        {"_grGetProcAddress@4", 1, nothing},
        {"_grEnable@4", 1, [](Cpu &c) { state(c, "grEnable", 1); return 0u; }},
        {"_grDisable@4", 1, [](Cpu &c) { state(c, "grDisable", 1); return 0u; }},
        {"_grFinish@0", 0, nothing},
        {"_grCoordinateSpace@4", 1, [](Cpu &c) { state(c, "grCoordinateSpace", 1); return 0u; }},
        {"_grVertexLayout@12", 3, [](Cpu &c) {
             state(c, "grVertexLayout", 3);
             const int at = c.arg(2) ? (int)c.arg(1) : -1;   // (param, offset, mode: 1 enables)
             switch (c.arg(0)) {
             case 0x01: g_layout.xy = at; break;
             case 0x02: g_layout.z = at; break;
             case 0x03: g_layout.w = at; break;
             case 0x04: g_layout.q = at; break;
             case 0x10: g_layout.a = at; break;
             case 0x20: g_layout.rgb = at; break;
             case 0x30: g_layout.pargb = at; break;
             case 0x40: g_layout.st0 = at; break;
             case 0x50: g_layout.q0 = at; break;
             default: break;
             }
             return 0u;
         }},
        {"_grColorMask@8", 2, [](Cpu &c) { state(c, "grColorMask", 2); return 0u; }},
        {"_grDepthMask@4", 1, [](Cpu &c) { state(c, "grDepthMask", 1); return 0u; }},
        {"_grDepthBufferMode@4", 1, [](Cpu &c) { state(c, "grDepthBufferMode", 1); return 0u; }},
        {"_grDepthBufferFunction@4", 1, [](Cpu &c) { state(c, "grDepthBufferFunction", 1); return 0u; }},
        {"_grDitherMode@4", 1, [](Cpu &c) { state(c, "grDitherMode", 1); return 0u; }},
        {"_grLoadGammaTable@16", 4, nothing},
        {"_guGammaCorrectionRGB@12", 3, nothing},
        {"_grBufferClear@12", 3, [](Cpu &c) {
             g_n.clears++;
             if (g_backend)
                 g_backend->clear(rgb_of(c.arg(0)));
             return 0u;
         }},
        {"_grBufferSwap@4", 1, [](Cpu &) {
             if (g_backend)
                 g_backend->swap();
             if (++g_n.frames >= 250)
                 line();
             return 0u;
         }},
        {"_grClipWindow@16", 4, [](Cpu &c) {
             g_n.clip++;
             for (int i = 0; i < 4; i++)
                 g_state.clip[i] = (int)c.arg(i);
             return 0u;
         }},
        {"_grChromakeyMode@4", 1, [](Cpu &c) {
             state(c, "grChromakeyMode", 1);
             g_n.chroma++;
             g_state.chroma = c.arg(0) != 0;
             return 0u;
         }},
        {"_grChromakeyValue@4", 1, [](Cpu &c) {
             if (g_states.size() < 400)
                 state(c, "grChromakeyValue", 1);
             g_n.chroma++;
             g_state.key = rgb_of(c.arg(0));
             return 0u;
         }},
        {"_grConstantColorValue@4", 1, [](Cpu &c) {
             if (g_states.size() < 400)
                 state(c, "grConstantColorValue", 1);
             g_n.constant++;
             g_state.constant = rgb_of(c.arg(0), &g_state.alpha);
             return 0u;
         }},
        {"_grAlphaBlendFunction@16", 4, [](Cpu &c) {
             state(c, "grAlphaBlendFunction", 4);
             g_n.blend++;
             const uint32_t src = c.arg(0), dst = c.arg(1);   // 0 zero, 1 source alpha, 2 colour, 4 one, 5 one minus source alpha
             g_state.blend = src == 1 && dst == 5 ? glide::Blend::Alpha : src == 4 && dst == 4 ? glide::Blend::Add :
                             src == 0 && dst == 2 ? glide::Blend::Multiply : glide::Blend::Opaque;
             return 0u;
         }},
        {"_grAlphaCombine@20", 5, [](Cpu &c) { state(c, "grAlphaCombine", 5); g_n.alpha_combine++; (void)c; return 0u; }},
        {"_grColorCombine@20", 5, [](Cpu &c) {
             state(c, "grColorCombine", 5);
             g_n.color_combine++;
             g_state.textured = c.arg(0) == 3;   // 3: the texture scaled by the vertex's colour; 1: the constant
             return 0u;
         }},
        {"_grTexCombine@28", 7, [](Cpu &c) { state(c, "grTexCombine", 7); g_n.tex_combine++; (void)c; return 0u; }},
        {"_grTexFilterMode@12", 3, [](Cpu &c) {
             state(c, "grTexFilterMode", 3);
             g_n.filter++;
             g_state.bilinear = c.arg(2) != 0;
             return 0u;
         }},
        {"_grTexMipMapMode@12", 3, [](Cpu &c) { state(c, "grTexMipMapMode", 3); return 0u; }},
        {"_grTexMinAddress@4", 1, nothing},
        {"_grTexMaxAddress@4", 1, [](Cpu &) { return kTmuBytes - 8; }},
        {"_grTexTextureMemRequired@8", 2, [](Cpu &c) { return (tex_bytes(c, c.arg(1)) + 7) & ~7u; }},
        {"_grTexDownloadMipMap@16", 4, [](Cpu &c) {
             uint32_t w = 0, h = 0;
             const uint32_t bytes = tex_bytes(c, c.arg(3), &w, &h);
             g_n.tex_downloads++;
             g_n.tex_bytes += bytes;
             g_n.tex_formats[c.read_u32(c.arg(3) + 12)]++;
             g_n.tex_sizes[w << 16 | h]++;
             g_tex_scale[c.arg(1)] = w > h ? w : h;
             if (g_backend && c.read_u32(c.arg(3) + 12) == 5) {   // 8-bit paletted, the game's only format
                 std::vector<uint8_t> indices(bytes);
                 c.read(c.read_u32(c.arg(3) + 16), indices.data(), bytes);
                 // The same texels as an earlier download's (the game made the texture again)?
                 uint64_t hash = 1469598103934665603ull ^ (w << 16 | h);
                 for (uint8_t b : indices)
                     hash = (hash ^ b) * 1099511628211ull;
                 if (!g_seen.insert(hash).second)
                     g_again++;
                 g_window_sizes[w << 16 | h]++;
                 g_backend->texture(c.arg(1), (bytes + 7) & ~7u, (int)w, (int)h, indices.data());
             }
             if (c.arg(1) == g_source)
                 g_source = ~0u;   // the texture set was written over: the next grTexSource is a change
             return 0u;
         }},
        {"_grTexDownloadTable@8", 2, [](Cpu &c) {
             state(c, "grTexDownloadTable type", 1);
             g_n.tables++;
             if (g_backend && c.arg(0) == 2) {   // GR_TEXTABLE_PALETTE: 256 of 0x00RRGGBB
                 uint32_t pal[256];
                 c.read(c.arg(1), pal, sizeof pal);
                 g_backend->palette(pal);
             }
             return 0u;
         }},
        {"_grTexSource@16", 4, [](Cpu &c) {
             if (c.arg(1) == g_source)
                 g_n.same_source++;
             else
                 g_n.tex_sources++;
             g_source = c.arg(1);
             g_state.texture = c.arg(1);
             return 0u;
         }},
        {"_grDrawPoint@4", 1, [](Cpu &) { g_n.draws++, g_n.points++; return 0u; }},
        {"_grDrawLine@8", 2, [](Cpu &) { g_n.draws++, g_n.lines++; return 0u; }},
        {"_grDrawTriangle@12", 3, [](Cpu &c) {
             sample(c, 99, 3, [&](uint32_t i) { return c.arg(i); });
             g_states["grDrawTriangle"]++;
             g_n.draws++, g_n.triangles++;
             return 0u;
         }},
        {"_grDrawVertexArray@12", 3, [](Cpu &c) {
             const uint32_t list = c.arg(2);
             sample(c, c.arg(0), c.arg(1), [&](uint32_t i) { return c.read_u32(list + 4 * i); });
             to_backend(c, c.arg(0), c.arg(1), [&](uint32_t i) { return c.read_u32(list + 4 * i); });
             g_states["grDrawVertexArray mode " + std::to_string(c.arg(0)) + " count " + std::to_string(c.arg(1))]++;
             return draw_array(c.arg(0), c.arg(1));
         }},
        {"_grDrawVertexArrayContiguous@16", 4, [](Cpu &c) {
             const uint32_t base = c.arg(2), stride = c.arg(3);
             sample(c, c.arg(0), c.arg(1), [&](uint32_t i) { return base + stride * i; });
             to_backend(c, c.arg(0), c.arg(1), [&](uint32_t i) { return base + stride * i; });
             g_states["grDrawVertexArrayContiguous mode " + std::to_string(c.arg(0)) + " count " + std::to_string(c.arg(1)) + " stride " +
                      std::to_string(stride)]++;
             return draw_array(c.arg(0), c.arg(1));
         }},
        {"_grLfbLock@24", 6, lfb_lock},
        {"_grLfbUnlock@8", 2, one},
    };
    for (const Fn &f : fns) {
        Shim s;
        s.argc = f.argc;
        s.stdcall_cleanup = true;
        s.tag = std::string("glide3x.dll!") + f.name;
        s.fn = f.fn;
        br.register_shim("glide3x.dll", f.name, s);
    }
}

}  // namespace rt
