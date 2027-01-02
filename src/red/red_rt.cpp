#include "red/red_bot.h"
// The red build's side of what the port's controls, bottom screen and game readers ask of the
// runtime (issue #206; docs/red-parity.md, rows B1, C1 to C7). In the AOT build those units
// (src/game/controls.cpp, osk.cpp, menu_nav.cpp, second_screen.cpp, auto_target.cpp,
// autoplay.cpp, d2_state.cpp, d2_units.cpp, d2_menus.cpp, d2_walk.cpp, item_pick.cpp) reach the
// game through thirteen functions of src/runtime and src/game; here the same thirteen are
// answered by the game compiled from source, so the units are compiled into the red build as
// they are.
//
//   rt::input_*    the port's input into the game's message queue (ctr-compat/red_input.cpp)
//   rt::guest_read the game's memory. The port reads the game's variables at their addresses
//                  in Game.exe 1.14d and follows the pointers it finds. In the red build a
//                  pointer the game holds is a pointer of this program and is read as it is;
//                  a variable's Game.exe address is looked up in a table that says where the
//                  source's own variable of that name is (red_globals: below), and what is
//                  not in the table is not readable, which the readers take as "not in a game".
//   rt::guest_call a game function called by its Game.exe address: by a table too.
//   the rest       time, the log, and what the red build has not yet (the automap's tab, the
//                  port's cinematics player).
#include "runtime/rt_host.h"
#include "runtime/cpu.h"

#include <3ds.h>

#include <cstdarg>
#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <unistd.h>
#include <cstring>
#include <dirent.h>
#include <string>
#include <strings.h>

#include "app/ctr_bottom.h"
#include "game/controls_trace.h"
#include "red/red_globals.h"
#include "red/red_shell.h"
#include "red_core.h"

extern "C" bool RedGoldParts(uint32_t *parts, uint32_t *field, uint32_t *ok, uint32_t *cancel);

namespace d2rt { namespace audio { rt::VideoAudio *video_sink(); } }

namespace rt {

void input_mouse_move(int x, int y) { red_input_mouse_move(x, y); }
void input_button(bool right, bool down)
{
    // Controls reports both buttons every pump. Post only transitions, as rt_shims_user32
    // does: a held click picks up an item once, and a second release on the stat pages'
    // Previous would hit the close button of the sheet the first release just restored.
    static bool held[2] = {};
    if (held[right] == down) return;
    held[right] = down;
    red_input_button(right, down);
}
void input_key(uint8_t vk, bool down) { red_input_key(vk, down); }
void input_char(uint32_t ch) { red_input_char(ch); }

uint64_t now_us();
uint64_t now_us() { return svcGetSystemTick() * 1000000ull / SYSCLOCK_ARM11; }
uint64_t now_ms() { return (now_us() - game::bot::paused_us()) / 1000; }

void logf(const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    std::vprintf(fmt, ap);   // the port's one log (compat.c opens it as stdout)
    va_end(ap);
    std::putchar('\n');
}

// What the port's units read of the run's options (the cinematics player: where its frames and
// its sound go). The AOT build's app fills a RunOptions for its runtime; here it is this one.
const RunOptions &options()
{
    static RunOptions o;
    static bool made;
    if (!made) {
        made = true;
        o.present = [](const Frame &f) { red::present(f); };
        o.video_audio = d2rt::audio::video_sink();   // src/app/ctr_video_audio.cpp
        o.video_event = bottom::video_event;         // src/app/ctr_bottom.cpp
    }
    return o;
}

bool exit_requested() { return red_quit_pending() != 0; }

// The run's counters the INFO tab shows (files, bytes): none are kept by this core yet.
Stats &stats()
{
    static Stats s;
    return s;
}
uint64_t last_prof_report_us() { return 0; }

// The game asked to end (the session, when HOME's "close" or the power button says so): its
// window's close, which its own loop acts on.
void request_exit(uint32_t) { red_request_quit(); }

// The game's files around a trip to the HOME menu. The AOT build closes its own there and opens
// them again; this core's are the game's own layer's, which keeps them open: nothing is done,
// and the card is not to be taken out while the game is suspended.
void suspend_files() {}
void resume_files() {}

bool take_input_message(InputMessage &m) { return red_take_input_message(&m.message, &m.wparam, &m.lparam) != 0; }

// A file of the game's, by the name the game has for it ("d2video.mpq", "data\\local\\video\\..."),
// as a path on the card: in the game's folder, whatever the case of its letters there.
// (Video and archive lookups are logged: docs/red-parity.md row D9 — which path a
// cinematic's file took, loose or from an archive by the port's own MPQ reader.)
bool host_path(const std::string &guest, bool write, std::string &host)
{
    // Fog returns a Windows path rooted at the card. Only accept files directly
    // under the configured save directory, and the port's own loose pictures.
    std::string path = guest;
    for (char &ch : path) if (ch == '\\') ch = '/';
    if (path.compare(0, 3, "C:/") == 0) path.erase(0, 2);
    const char *save = std::getenv("D2_SAVE_DIR");
    if (save && *save) {
        const std::string base = std::string(save) + "/";
        if (path.compare(0, base.size(), base) == 0 && path.find('/', base.size()) == std::string::npos) {
            host = path;
            return true;
        }
        // PlugY's own folder beside the saves (extras.cpp's panel_file, mod_file_native and
        // plugy_picture, and patches/0008's mod-file hook). The mod-file check lowercases the
        // name, so match each component without case, as the game-folder walk below does; a
        // component not on the card yet takes the name as given when writing. What is not found
        // here falls through, as before.
        std::string lower = path;
        for (char &ch : lower) ch = (char)tolower((unsigned char)ch);
        if (lower == "plugy.tmp" || lower.compare(0, 6, "plugy/") == 0) {
            std::string dir = base;
            size_t at = 0;
            bool ok = true;
            while (at < path.size()) {
                size_t end = path.find('/', at);
                if (end == std::string::npos) end = path.size();
                const std::string part = path.substr(at, end - at);
                at = end + 1;
                if (part.empty()) continue;
                DIR *d = opendir(dir.c_str());
                if (!d) { ok = false; break; }
                std::string found;
                while (struct dirent *e = readdir(d))
                    if (strcasecmp(e->d_name, part.c_str()) == 0) { found = e->d_name; break; }
                closedir(d);
                if (found.empty()) {
                    if (!write) { ok = false; break; }
                    found = part;
                }
                dir += "/" + found;
            }
            if (ok) {
                host = dir;
                return write || access(host.c_str(), F_OK) == 0;
            }
        }
    }
    if (write) return false;
    const bool trace = guest.size() > 4 && (strcasecmp(guest.c_str() + guest.size() - 4, ".mpq") == 0 ||
                                             guest.find("video") != std::string::npos ||
                                             guest.find("Video") != std::string::npos);
    std::string dir = "/3ds/3ds-d2/game";
    size_t at = 0;
    while (at < guest.size()) {
        size_t end = guest.find_first_of("\\/", at);
        if (end == std::string::npos) end = guest.size();
        const std::string part = guest.substr(at, end - at);
        at = end + 1;
        if (part.empty()) continue;
        DIR *d = opendir(dir.c_str());
        if (!d) { if (trace) logf("red: host_path %s: no %s", guest.c_str(), dir.c_str()); return false; }
        std::string found;
        while (struct dirent *e = readdir(d))
            if (strcasecmp(e->d_name, part.c_str()) == 0) { found = e->d_name; break; }
        closedir(d);
        if (found.empty()) { if (trace) logf("red: host_path %s: no %s in %s", guest.c_str(), part.c_str(), dir.c_str()); return false; }
        dir += "/" + found;
    }
    host = dir;
    if (trace) logf("red: host_path %s -> %s", guest.c_str(), host.c_str());
    return true;
}

// Whether [va, va + n) is memory of this program that may be read: the program itself, its
// heap (the game's arena is in it), its stacks. (A wild pointer in the game's data is then a
// refused read, as it is for the AOT build's readers, and not a fault.)
bool readable_for_red(uint32_t va, uint32_t n);
bool readable_for_red(uint32_t va, uint32_t n)
{
    if (!n || va + n < va) return false;
    MemInfo m;
    PageInfo p;
    uint32_t at = va & ~0xFFFu;
    while (at < va + n) {
        if (R_FAILED(svcQueryMemory(&m, &p, at)) || m.state == MEMSTATE_FREE || !(m.perm & MEMPERM_READ)) return false;
        const uint32_t next = m.base_addr + m.size;
        if (next <= at) return false;
        at = next;
    }
    return true;
}

// How many of the n bytes at va are mapped and readable, counted from va and stopping at the
// first byte that is not: the rest of the mapping va starts in, and any readable mapping that
// follows it without a gap, up to n. Zero when va itself is not in mapped readable memory.
static uint32_t readable_prefix(uint32_t va, uint32_t n)
{
    if (!n || va + n < va) return 0;
    MemInfo m;
    PageInfo p;
    uint32_t at = va & ~0xFFFu;
    const uint32_t stop = va + n;
    uint32_t got = 0;
    while (at < stop) {
        if (R_FAILED(svcQueryMemory(&m, &p, at)) || m.state == MEMSTATE_FREE || !(m.perm & MEMPERM_READ)) break;
        const uint32_t next = m.base_addr + m.size;
        if (next <= at) break;
        const uint32_t lo = at < va ? va : at;
        const uint32_t hi = next < stop ? next : stop;
        if (hi > lo) got += hi - lo;
        at = next;
    }
    return got;
}

bool guest_read(uint32_t va, void *out, uint32_t n)
{
    // Keep the snapshot on the heap, outside the reserved Game.exe address
    // range. The menu reader follows the pointers until its next parts read.
    if (va == 0x007A27A0 && n == 20) {
        struct Dialog { uint32_t parts[5], field[21], ok[14], cancel[14]; };
        static Dialog *dialog = new Dialog{};
        if (!RedGoldParts(dialog->parts, dialog->field, dialog->ok, dialog->cancel)) return false;
        std::memcpy(out, dialog->parts, sizeof dialog->parts);
        return true;
    }
    // d2_menus accepts image addresses only. Keep the two Escape blocks
    // disjoint from both the mapped globals and each other across links.
    constexpr uint32_t head = 0x00fe0000, rows = 0x00ff0000, stride = 0x550;
    constexpr uint32_t headPtr = 0x007bc93c, rowsPtr = 0x007bc940;
    if (va >= head && va < 0x01000000) {
        uint32_t header = 0, table = 0;
        for (size_t i = 0; i < red::globals_count; ++i) {
            const auto &g = red::globals[i];
            if (!g.at) continue;
            if (g.exe == headPtr) std::memcpy(&header, (const void *)g.at, 4);
            if (g.exe == rowsPtr) std::memcpy(&table, (const void *)g.at, 4);
        }
        // Both point into static menu records. Like the mapped globals
        // themselves they are in the linked image, not the game heap.
        if (!header || !table) return false;
        uint32_t count;
        std::memcpy(&count, (const void *)header, 4);
        if (!count || count > 16) return false;
        if (game::controls_trace() && va == head) {
            static uint32_t last;
            if (header != last) {
                last = header;
                logf("menu: Escape header %08lx, rows %08lx, count %lu",
                     (unsigned long)header, (unsigned long)table, (unsigned long)count);
            }
        }
        const bool row = va >= rows;
        const uint32_t offset = va - (row ? rows : head);
        const uint32_t size = row ? count * stride : 8;
        const uint32_t base = row ? table : header;
        if (offset >= size || n > size - offset || base + offset < base) return false;
        std::memcpy(out, (const void *)(base + offset), n);
        return true;
    }
    // A variable of the game's, by its address in Game.exe.
    for (size_t i = 0; i < red::globals_count; i++) {
        const red::Global &g = red::globals[i];
        if (va >= g.exe && va - g.exe < g.size) {
            const uint32_t off = va - g.exe;
            if (off + n > g.size || !g.at) return false;
            if (n == 4 && (va == headPtr || va == rowsPtr)) {
                uint32_t ptr;
                std::memcpy(&ptr, (const void *)g.at, 4);
                if (ptr) ptr = va == headPtr ? head : rows;
                std::memcpy(out, &ptr, 4);
                return true;
            }
            const uint32_t there = off < g.have ? (g.have - off < n ? g.have - off : n) : 0;
            std::memcpy(out, (const uint8_t *)g.at + off, there);
            std::memset((uint8_t *)out + there, 0, n - there);
            return true;
        }
    }
    // Readable memory is read as this program's own, whatever the address: the binary's
    // sections are linked into the Game.exe image range (0x400000 to 0x8a0000), so a string
    // literal the source passes to SFileOpenFileEx is a pointer into .rodata there. What is
    // not readable and in that range is a Game.exe address the table has not named: a variable
    // the red build has not named yet, not read as this program's memory at the same number,
    // which holds something else.
    // A read that starts in mapped readable memory but runs past the end of the mapping is
    // answered with the bytes that are there and zeroes for the rest, and succeeds (task 78):
    // what a read of a C string needs — a string near a segment's end is shorter than the read
    // that takes it — and it cannot hide a real fault, since the start must be valid. A read
    // that starts in memory that is not there is refused as before, and logged as before.
    // Writes are not changed.
    const uint32_t there = readable_prefix(va, n);
    if (there) {
        std::memcpy(out, (const void *)(uintptr_t)va, there);
        std::memset((uint8_t *)out + there, 0, n - there);
        return true;
    }
    if (va >= red::kExeImageBegin && va < red::kExeImageEnd) {
        static uint32_t said[16];
        static unsigned nsaid;
        bool seen = false;
        for (unsigned i = 0; i < nsaid; i++) seen = seen || said[i] == va;
        if (!seen && nsaid < 16) { said[nsaid++] = va; logf("red: a read of Game.exe's %08lx (%lu bytes): not named in the red build yet", (unsigned long)va, (unsigned long)n); }
        return false;
    }
    return false;
}

bool native_can_wait() { return true; }

uint32_t guest_call(d2rt::Cpu &c, uint32_t va, std::initializer_list<uint32_t> args)
{
    for (size_t i = 0; i < red::calls_count; i++)
        if (red::calls[i].exe == va) return red::calls[i].call(c.reg(d2rt::R_ECX), c.reg(d2rt::R_EDX), args.begin(), (uint32_t)args.size());
    uint32_t result;
    if (red::stash_call(c, va, args.begin(), result)) return result;
    logf("red: a call of Game.exe's %08lx: not named in the red build yet", (unsigned long)va);
    return 0;
}

}   // namespace rt

namespace rt { bool readable_for_red(uint32_t va, uint32_t n); }
// The stand-in CPU's memory (src/red/include/runtime/cpu.h).
bool red_cpu_read(uint32_t va, void *out, uint32_t n)
{
    if (rt::guest_read(va, out, n)) return true;
    std::memset(out, 0, n);
    return false;
}
// Whether a read there would be answered (the port's automap asks before it follows a pointer).
bool red_cpu_readable(uint32_t va, uint32_t n)
{
    for (size_t i = 0; i < red::globals_count; i++) {
        const red::Global &g = red::globals[i];
        if (va >= g.exe && va - g.exe < g.size) return va - g.exe + n <= g.size && g.at;
    }
    return !(va >= red::kExeImageBegin && va < red::kExeImageEnd) && rt::readable_for_red(va, n);
}
bool red_cpu_write(uint32_t va, const void *in, uint32_t n)
{
    for (size_t i = 0; i < red::globals_count; i++) {
        const red::Global &g = red::globals[i];
        if (va >= g.exe && va - g.exe < g.size) {
            if (va - g.exe + n > g.have || !g.at) return false;
            std::memcpy((uint8_t *)g.at + (va - g.exe), in, n);
            return true;
        }
    }
    if ((va >= red::kExeImageBegin && va < red::kExeImageEnd) || !rt::readable_for_red(va, n)) return false;
    std::memcpy((void *)(uintptr_t)va, in, n);
    return true;
}

// ---- the read that runs past a mapping's end, made on purpose (task 78, issue #206) ----
// Behind a file on the card, /3ds/3ds-d2/red/readpast.txt (ctr-run.sh writes it when
// RED_READPAST=1, as RED_FAULT writes fault.txt): once the log is open (called from
// red_start_say in compat.c), read 63 bytes from the last byte of a mapped region whose next
// page is not mapped, and say what came back; and read from the gap after, which is refused as
// it has always been. Nothing of the game is touched: the bytes written here to make the case
// recognizable are put back before the game starts.
extern "C" void red_readpast_start()
{
    FILE *f = std::fopen("/3ds/3ds-d2/red/readpast.txt", "r");
    if (!f) return;
    std::fclose(f);

    // guest_read answers some ranges specially; a test address must not be in one.
    auto collides = [](uint32_t a) {
        if ((a >= 0x00fe0000u && a < 0x01000000u) || a == 0x007A27A0u) return true;
        for (size_t i = 0; i < red::globals_count; i++) {
            const red::Global &g = red::globals[i];
            if (a >= g.exe && a - g.exe < g.size) return true;
        }
        return false;
    };
    // A mapped, readable region that ends at a gap: walk the regions from this function's own
    // page up and take the first whose last bytes are clear of the above and whose region is
    // not the stack this runs on. A writable region is wanted first, so the bytes read back
    // can be ones written here and known.
    MemInfo m;
    PageInfo p;
    volatile int here = 0;
    const uint32_t sp = (uint32_t)(uintptr_t)&here;
    uint32_t base = 0, end = 0;
    bool writable = false;
    for (int pass = 0; pass < 2 && !end; pass++) {
        uint32_t at = (uint32_t)(uintptr_t)&red_readpast_start & ~0xFFFu;
        for (unsigned hop = 0; hop < 512 && at < 0x40000000u && !end; hop++) {
            if (R_FAILED(svcQueryMemory(&m, &p, at))) break;
            const uint32_t next = m.base_addr + m.size;
            if (next <= at) break;
            if (m.state != MEMSTATE_FREE && (m.perm & MEMPERM_READ) && (pass == 1 || (m.perm & MEMPERM_WRITE))) {
                MemInfo after;
                PageInfo pa;
                const bool gap = R_FAILED(svcQueryMemory(&after, &pa, next)) || after.state == MEMSTATE_FREE;
                if (gap && !collides(next - 1) && !collides(next - 8) && !(sp >= m.base_addr && sp < next)) {
                    base = m.base_addr;
                    end = next;
                    writable = (m.perm & MEMPERM_WRITE) != 0;
                }
            }
            at = next;
        }
    }
    if (!end) {
        rt::logf("red: readpast: no mapped region ending at a gap found; the case was not made");
        return;
    }
    rt::logf("red: readpast: the region %08lx-%08lx ends at a gap (%s); the case: 63 bytes read from its last byte %08lx",
             (unsigned long)base, (unsigned long)end, writable ? "writable" : "read-only", (unsigned long)(end - 1));
    uint8_t buf[63];
    unsigned nonzero;
    if (writable) {
        // The last byte written to be known, and put back at once.
        const uint8_t was = *(volatile uint8_t *)(uintptr_t)(end - 1);
        *(volatile uint8_t *)(uintptr_t)(end - 1) = 0xA5;
        std::memset(buf, 0, sizeof buf);
        const bool ok1 = red_cpu_read(end - 1, buf, sizeof buf);
        *(volatile uint8_t *)(uintptr_t)(end - 1) = was;
        nonzero = 0;
        for (size_t i = 0; i < sizeof buf; i++) nonzero += buf[i] != 0;
        rt::logf("red: readpast: 63 bytes from the last byte: %s; %02x %02x %02x %02x %02x %02x %02x %02x, %u non-zero of 63",
                 ok1 ? "answered" : "REFUSED", buf[0], buf[1], buf[2], buf[3], buf[4], buf[5], buf[6], buf[7], nonzero);
        // The shape of mod_file_native's read: a short string near the end, read long.
        uint8_t was8[8];
        std::memcpy(was8, (const void *)(uintptr_t)(end - 8), 8);
        std::memcpy((void *)(uintptr_t)(end - 8), "READPAST", 8);
        std::memset(buf, 0, sizeof buf);
        const bool ok2 = red_cpu_read(end - 8, buf, sizeof buf);
        std::memcpy((void *)(uintptr_t)(end - 8), was8, 8);
        nonzero = 0;
        for (size_t i = 0; i < sizeof buf; i++) nonzero += buf[i] != 0;
        rt::logf("red: readpast: 63 bytes from %08lx, 8 before the end (\"READPAST\" written there): %s; %02x %02x %02x %02x %02x %02x %02x %02x, %u non-zero of 63",
                 (unsigned long)(end - 8), ok2 ? "answered" : "REFUSED", buf[0], buf[1], buf[2], buf[3], buf[4], buf[5], buf[6], buf[7], nonzero);
    } else {
        std::memset(buf, 0, sizeof buf);
        const bool ok = red_cpu_read(end - 1, buf, sizeof buf);
        nonzero = 0;
        for (size_t i = 0; i < sizeof buf; i++) nonzero += buf[i] != 0;
        rt::logf("red: readpast: 63 bytes from the last byte (read-only region, nothing written): %s; %02x %02x %02x %02x, %u non-zero of 63",
                 ok ? "answered" : "REFUSED", buf[0], buf[1], buf[2], buf[3], nonzero);
    }
    // A read that starts in the gap after the region: refused, before the cure and after it.
    uint32_t gap_at = end;
    if (collides(gap_at)) gap_at += 0x800;   // (still inside the gap's first page)
    std::memset(buf, 0, sizeof buf);
    const bool ok_gap = red_cpu_read(gap_at, buf, 4);
    rt::logf("red: readpast: 4 bytes from %08lx, in the gap after: %s",
             (unsigned long)gap_at, ok_gap ? "ANSWERED (wrong)" : "refused, as before");
}

// What the red build has not yet: the frame trace (J3). And no guest arena: a pointer is itself.
namespace game {
uint8_t *aot_guest_base() { return nullptr; }
void frame_trace_note(const char *) {}
}   // namespace game
