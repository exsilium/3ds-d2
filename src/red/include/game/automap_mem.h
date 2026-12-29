// "game/automap_mem.h" for the red build (issue #206): the game's memory as the port's automap
// reads it (src/game/automap.cpp), over the game compiled from Redivivus' source. The names are
// those of src/game/automap_mem.h, the AOT build's, which this one stands before in the red
// build's include path. A variable's Game.exe address is answered by src/red's table, a pointer
// the game holds is read as it is (src/red/red_rt.cpp); src/red/red_automap.cpp has the rest.
#pragma once
#include <cstdint>

bool red_cpu_read(uint32_t va, void *out, uint32_t n);          // src/red/red_rt.cpp
bool red_cpu_write(uint32_t va, const void *in, uint32_t n);
bool red_cpu_readable(uint32_t va, uint32_t n);

namespace game {

// The capture's three steps (automap.cpp), for the core's own way into the game's UI pass.
bool automap_capture_due();
void automap_capture_begin();
void automap_capture_end();

namespace automap_mem {

extern bool g_capturing;   // the units' pass is the capture's: the player's own mark is left out

inline bool installed() { return true; }
inline bool readable(uint32_t va, uint32_t n) { return red_cpu_readable(va, n); }
inline uint32_t U32(uint32_t va) { uint32_t v = 0; red_cpu_read(va, &v, 4); return v; }
inline int16_t I16(uint32_t va) { int16_t v = 0; red_cpu_read(va, &v, 2); return v; }
inline uint8_t U8(uint32_t va) { uint8_t v = 0; red_cpu_read(va, &v, 1); return v; }
inline void W32(uint32_t va, uint32_t v) { red_cpu_write(va, &v, 4); }
inline const uint8_t *host(uint32_t va) { return (const uint8_t *)(uintptr_t)va; }   // a pointer the game holds, checked readable
inline void set_capturing(bool on) { g_capturing = on; }
// (The source's variable for the game's "is there a map" check has not been found: the layer
// and the cells, which automap.cpp asks for next, say as much.)
inline bool map_available() { return true; }
// Memory for the frame's part copied aside while the units are captured (the program's own).
uint8_t *capture_buffer(uint32_t size);

}   // namespace automap_mem
}   // namespace game
