// Issue #206. The D2Uni renderer's draw table belongs to the game.
// Save just the slots we replace, and release them when tagging stops.
#include "Source/D2gfx/D2gfx.public.h"
#include "Source/D2gfx/D2gfx.globals.h"
#include "Source/D2Uni/D2Uni.h"
#include "game/depth_writer.h"
#include "red_core.h"
#include <cstdio>
#include <type_traits>

// uniInternal.h, also passed to RedPresent by sdlCore.cpp.
extern BYTE *gpUniBackBuffer;
extern int gnUniScreenWidth, gnUniScreenHeight, gnUniBackBufferWidth;

namespace {
using namespace game;
using Table = D2RendererFunctionsStrc;
uint8_t *bytes(uint32_t address) { return reinterpret_cast<uint8_t *>(address); }
using Tags = depth::TagWriter<bytes>;
Table original{};
bool installed;
bool portraits, weather;

void world(int)
{
    if (depth::g.world)
        depth::world_end();
    else
        depth::world_begin((uint32_t)gpUniBackBuffer, gnUniScreenWidth, gnUniScreenHeight,
                           gnUniBackBufferWidth);
}

void sprite(void *, int, int y, ...)
{
    auto &g = depth::g;
    g.cur = depth::tag_at(y);
    if (portraits && g.cur >= 0) g.cur = kTagGlass;
    if (weather && g.world) g.cur = -1;
    ++g.n_calls;
}

void ground(...)
{
    depth::g.cur = -1;
    depth::g.rise = 0;
    depth::g.cols = nullptr;
}

void floor_tile(void *tile, void *, int x, int y, int, int, BYTE, int panels, void *)
{
    if (!depth::g.world || !tile || Tags::U32((uint32_t)tile + 0x14) != 15 ||
        !Tags::U32((uint32_t)tile + 0x54)) return;
    if (panels == 1) x -= gnUniBackBufferWidth / 4;
    if (panels == 2) x += gnUniBackBufferWidth / 4;
    const auto runs = depth::g.n_runs;
    Tags::tag_roof((uint32_t)tile, x - 80, y, D2gfx::D2GFX::gaGroundTileRowOffsets,
                   D2gfx::D2GFX::gaGroundTileRowWidths);
    static bool seen;
    if (!seen && depth::g.n_runs != runs) {
        seen = true;
        std::printf("red: depth: first roof at %d,%d, %lu runs\n", x, y, (unsigned long)(depth::g.n_runs - runs));
    }
}

void wall(void *tile, int x, int y, ...)
{
    Tags::wall((uint32_t)tile, x, y);
    ++depth::g.n_calls;
}

void rectangle(int x0, int y0, int x1, int y1, ...)
{
    auto &g = depth::g;
    g.cur = depth::tag_over();
    if (g.cur >= 0) {
        g.cur = portraits ? (int)kTagGlass : depth::tag_at(y1 - 1);
        depth::rect(x0, y0, x1, y1, (uint8_t)g.cur);
    }
}

// Infer the full signature from each slot, including its return type.
// Only the leading arguments describe the geometry.
template<auto slot, auto before, typename R, typename... Args>
void hook(Table &table, bool on, R (*)(Args...))
{
    if (on) {
        original.*slot = table.*slot;
        table.*slot = [](Args... args) -> R {
            before(args...);
            return (original.*slot)(args...);
        };
    } else {
        table.*slot = original.*slot;
    }
}
// D2Uni allocates the subtiles inside the draw. Only walk them once
// the renderer has populated the cache, including on the first frame.
template<auto slot, typename R, typename... Args>
void tile_hook(Table &table, bool on, R (*)(Args...))
{
    if (!on) {
        table.*slot = original.*slot;
        return;
    }
    original.*slot = table.*slot;
    table.*slot = [](Args... args) -> R {
        ground();
        if constexpr (std::is_void_v<R>) {
            (original.*slot)(args...);
            floor_tile(args...);
        } else {
            const R drawn = (original.*slot)(args...);
            if (drawn) wall(args...);
            return drawn;
        }
    };
}
} // namespace

extern "C" void red_depth_pass(int pass, int active)
{
    (pass == 1 ? portraits : weather) = active != 0;
}

extern "C" void red_depth_cel(uint8_t *frame, uint8_t *dst, int x, int left, int right,
                              uint32_t pitch, int skip, int rows)
{
    if (game::depth::g.cur >= 0 && skip >= 0 && rows > 0)
        Tags::cel((uint32_t)frame, (uint32_t)dst, x, left, right, pitch, skip, rows);
}

extern "C" void red_depth_present(int level)
{
    auto &table = UniFunctionTable;
    const bool on = level && RENDERER_CurrentRenderedFunctions == &table;
    game::depth::g.level = on ? level : 0;
    if (installed == on) return;
    installed = on;
#define SLOT(field, action) hook<&Table::field, action>(table, on, table.field)
    SLOT(nfpUpdateScaleFactor, world);
    tile_hook<&Table::nfpDrawGroundTile>(table, on, table.nfpDrawGroundTile);
    SLOT(nfpDrawPerspectiveImage, sprite);
    SLOT(nfpDrawImage, sprite);
    SLOT(nfpDrawShiftedImage, sprite);
    SLOT(nfpDrawVerticalCropImage, sprite);
    SLOT(nfpDrawClippedImage, sprite);
    SLOT(nfpDrawShadow, ground);
    tile_hook<&Table::nfpDrawWallTile>(table, on, table.nfpDrawWallTile);
    tile_hook<&Table::nfpDrawTransWallTile>(table, on, table.nfpDrawTransWallTile);
    SLOT(nfpDrawShadowTile, ground);
    SLOT(nfpDrawSolidRectEx, rectangle);
    SLOT(nfpDrawSolidRectAlpha, rectangle);
#undef SLOT
    std::printf("red: depth slots %s\n", on ? "installed" : "restored");
}
