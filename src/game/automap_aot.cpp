// The AOT build's way into the automap (src/game/automap.cpp, which both of the port's game cores
// share; issue #206): the guest's memory behind "game/automap_mem.h", and the stub and the unit
// filter written into Game.exe by which the game's UI pass comes to the capture. (The red
// build's is src/red/red_automap.cpp.) Moved here from automap.cpp as it was.
#include "game/automap.h"
#include "game/automap_mem.h"
#include "game/native_sites.h"
#include "game/item_pick.h"
#include "plugy/stash.h"

#include "runtime/cpu.h"
#include "runtime/rt_host.h"
#include "runtime/rt_layout.h"

#include "runtime/guest_region.h"

using namespace d2rt;

namespace game {

namespace automap_mem {
uint8_t *g_base = nullptr;
uint32_t g_span = 0;

uint8_t *capture_buffer(uint32_t size)
{
    static uint32_t g_buf = 0, g_buf_size = 0;   // the frame's part copied aside (guest)
    if (g_buf && size <= g_buf_size)
        return g_base + g_buf;
    if (g_buf)
        rt::va_region().free(g_buf);
    g_buf = rt::va_region().alloc(size);
    g_buf_size = g_buf ? size : 0;
    rt::logf("automap: capture buffer %u KiB %s", size >> 10, g_buf ? "allocated" : "refused");
    return g_buf ? g_base + g_buf : nullptr;
}
}   // namespace automap_mem

namespace {
using namespace automap_mem;

constexpr uint32_t kCallSite = 0x00456f93;
// (cmp [0x7a27e8], ebx; je +0f; call 0x45ae90; cmp eax, 3; je +05; call 0x45ad60:
// native_sites_table.h's automap rows have the bytes.)
constexpr uint32_t kAutomapOn = 0x007a27e8;     // ui[0x0A], the map toggle (Tab)
// 0x45a860(eax = unit): one unit's cross and name. Its first instructions
// (push ebp; mov ebp, esp; sub esp, 0x14), moved into the unit filter.
constexpr uint32_t kDrawUnit = 0x0045a860;

// The stub and the unit filter, in the zero slack after .text's last byte
// (0x6cb5a1), in its last mapped page; the flag the filter reads after them.
constexpr uint32_t kStub = 0x006cb5b0;
constexpr uint32_t kFilter = 0x006cb600;


// The UI pass's call goes to a stub of guest code (below) that runs the
// game's functions as ordinary guest code: the map's first draw in a level
// waits for the game's other threads, which a guest_call from native code
// cannot do (it hung the game on the loading screen). The native parts only
// decide, copy and compare.
//
// Returns bit 0: draw the game's own map (Tab); bit 1: capture the units.
uint32_t pass_decide(Cpu &c)
{
    plugy::stash_client_frame(c);   // a network game: PlugY's commands of this console, to the server (issue #178)
    if (rt::net_role()) {           // and the item helper's list, made here: there is no server under this client
        static unsigned pass = 0;
        if (++pass % 5 == 0) {
            const uint32_t r[8] = {c.reg(0), c.reg(1), c.reg(2), c.reg(3), c.reg(4), c.reg(5), c.reg(6), c.reg(7)};
            item_scan(c, 0);
            for (int i = 0; i < 8; i++)
                c.set_reg(i, r[i]);
        }
    }
    const bool top = U32(kAutomapOn) != 0;
    const bool capture = automap_capture_due();
    return (top ? 1u : 0u) | (capture ? 2u : 0u);
}

// After the game's map setup, before its units pass; and after it (automap.cpp's steps).
uint32_t capture_begin_native(Cpu &)
{
    automap_capture_begin();
    return 0;
}
uint32_t capture_end_native(Cpu &)
{
    automap_capture_end();
    return 0;
}

}  // namespace

bool install_automap_capture(Cpu &c)
{
    uint8_t *p = (uint8_t *)c.hostptr(0x00400000, 1);
    if (!p)
        return false;
    g_base = p - 0x00400000;
    g_span = rt::layout().span;
    const uint32_t decide = rt::native_entry("AutomapDecide", 0, pass_decide);
    const uint32_t begin = rt::native_entry("AutomapBegin", 0, capture_begin_native);
    const uint32_t end = rt::native_entry("AutomapEnd", 0, capture_end_native);
    // The stub, the unit filter, 0x45a860's jump to it and the call site:
    // native_sites_table.h's automap rows, which the AOT recompiler reads too
    // (issue #138).
    //
    // The stub:
    // S+0  call decide          eax: bit 0 the game's map, bit 1 the units
    // S+5  test eax, eax; jz S+58
    // S+9  push eax
    // S+10 call 0x45ae90; cmp eax, 3; je S+57
    // S+20 test byte [esp], 2; jz S+46
    // S+26 call 0x457520; call begin; call 0x45ac90; call end
    // S+46 test byte [esp], 1; jz S+57
    // S+52 call 0x45ad60
    // S+57 pop eax
    // S+58 ret
    //
    // The unit filter, in front of 0x45a860: while capturing, the player's
    // own unit is skipped (its cross is drawn by automap_draw).
    // F+0  cmp byte [kCapturing], 0; je F+18
    // F+9  cmp eax, [0x7a6a70]; jne F+18
    // F+17 ret
    // F+18 push ebp; mov ebp, esp; sub esp, 0x14; jmp 0x45a866
    if (!decide || !begin || !end ||
        !apply_sites(c, "automap", {{"AutomapDecide", decide}, {"AutomapBegin", begin}, {"AutomapEnd", end}})) {
        rt::logf("automap: not installed");
        return false;
    }
    rt::logf("automap: UI pass call site at %08x, stub at %08x, unit filter at %08x", kCallSite, kStub, kFilter);
    return true;
}

}  // namespace game
