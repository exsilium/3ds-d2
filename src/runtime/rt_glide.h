// What the game's Glide renderer asks for, as a backend sees it (issue #120). rt_shims_glide.cpp takes
// the 45 calls and hands a backend only what the game uses of them: 8-bit paletted textures at
// addresses of the game's own choosing, one palette, and quads.
//
// Every draw the game makes is a fan of four vertices in window coordinates (origin top left): a
// rectangle for a sprite, a panel or a letter, a diamond for a floor tile (160 by 80, its texture's
// corners a diamond too, so the mapping is affine either way). Its colour is the texture's times the
// vertex's, or one constant; its alpha the constant's; four blends; a colour key; two filters.
#pragma once

#include <cstdint>

namespace rt {
namespace glide {

enum class Blend : uint8_t {
    Opaque,     // (one, zero)
    Alpha,      // (source alpha, one minus source alpha): the constant's alpha
    Add,        // (one, one)
    Multiply,   // (zero, destination colour): the frame darkened by the quad's colour
};

struct State {
    uint32_t texture = 0;        // the address of the texture set (grTexSource)
    Blend blend = Blend::Opaque;
    bool textured = true;        // colour: texture times vertex colour; false: the constant alone
    bool chroma = false;         // texels of the key's colour are not drawn
    bool bilinear = false;
    uint8_t alpha = 255;         // the constant's
    uint32_t constant = 0;       // 0x00RRGGBB
    uint32_t key = 0;            // 0x00RRGGBB
    int clip[4] = {0, 0, 0, 0};  // min x, min y, max x, max y
};

struct Vertex {
    float x, y, s, t;   // s and t in texels of the texture set
    uint32_t argb;
};

struct Backend {
    virtual ~Backend() {}
    virtual void open(int width, int height) = 0;
    // A texture written at `address`, `bytes` long there (what was at those addresses is gone).
    virtual void texture(uint32_t address, uint32_t bytes, int width, int height, const uint8_t *indices) = 0;
    virtual void palette(const uint32_t argb[256]) = 0;
    // The four corners in the fan's order.
    virtual void quad(const State &state, const Vertex v[4]) = 0;
    virtual void clear(uint32_t rgb) = 0;
    virtual void swap() = 0;
};

// The backend the shims draw with (null: they count and draw nothing). Before the game runs.
void set_backend(Backend *backend);

// A backend that draws in software into a frame of 0x00RRGGBB pixels: the lane's reference picture.
struct SoftFrame {
    int width = 0, height = 0;
    const uint32_t *pixels = nullptr;
    uint32_t swaps = 0;
};
Backend *soft_backend();
SoftFrame soft_frame();   // the frame last swapped
// Called at each of the software backend's swaps (the lane saves a picture of some): the game's Glide
// mode presents nothing by the blit the lane's own screenshots hang on.
void set_soft_swap_hook(void (*hook)(const SoftFrame &frame));

}  // namespace glide
}  // namespace rt
