// The game's memory as the automap reads it (src/game/automap.cpp), for the AOT build: the
// guest's arena, a guest address being an offset into it. The red build has a header of this
// name of its own (src/red/include/game/automap_mem.h), which its build finds first: the same
// names over the game compiled from source. src/game/automap_aot.cpp has what is declared here.
#pragma once
#include <cstdint>
#include <cstring>

namespace game {

// The capture's three steps (automap.cpp), for the core's own way into the game's UI pass.
bool automap_capture_due();
void automap_capture_begin();
void automap_capture_end();

namespace automap_mem {

extern uint8_t *g_base;   // host = guest + base (WinVita's single arena); null until installed
extern uint32_t g_span;   // guest addresses below this are readable

constexpr uint32_t kMapAvailable = 0x007a0634;  // 0: no map (the game's own check)
// The flag the unit filter reads, in the zero slack after .text's last byte with the stub and
// the filter (automap_aot.cpp).
constexpr uint32_t kCapturing = 0x006cb640;

inline bool installed() { return g_base != nullptr; }
inline bool readable(uint32_t va, uint32_t n) { return va >= 0x10000 && (uint64_t)va + n <= g_span; }
inline uint32_t U32(uint32_t va) { uint32_t v; std::memcpy(&v, g_base + va, 4); return v; }
inline int16_t I16(uint32_t va) { int16_t v; std::memcpy(&v, g_base + va, 2); return v; }
inline uint8_t U8(uint32_t va) { return g_base[va]; }
inline void W32(uint32_t va, uint32_t v) { std::memcpy(g_base + va, &v, 4); }
inline const uint8_t *host(uint32_t va) { return g_base + va; }   // a run of the game's bytes, checked readable
inline void set_capturing(bool on) { g_base[kCapturing] = on ? 1 : 0; }
inline bool map_available() { return U32(kMapAvailable) != 0; }
// Memory for the frame's part copied aside while the units are captured, at least `size` bytes
// (null: refused). The guest's own, here.
uint8_t *capture_buffer(uint32_t size);

}   // namespace automap_mem
}   // namespace game
