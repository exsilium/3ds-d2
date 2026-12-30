// 3ds-d2 game app: Diablo II 1.14d (Game.exe, windowed GDI mode) on 3ds-d2's
// Win32 runtime, its own code compiled ahead for ARMv6 (CpuAot, docs/aot.md).
//
//   sdmc:/3ds/3ds-d2/game/   Game.exe and the MPQs (read-only, the user's copy)
//   sdmc:/3ds/3ds-d2/save/   everything the game writes (saves, settings, registry)
//   sdmc:/3ds/3ds-d2/logs/   game.log (runtime diagnostics), a profiler run's traces
//   sdmc:/3ds/3ds-d2/reports/  a crashed or reported session's files (ctr_report.cpp)
//
// Display: the game draws an 8-bit frame, 640x480 in play (this port's
// default) and 800x600 in the menus. The top screen shows all of it stretched
// over the full screen, filtered: over 400x240 (640x480: 1.6:1 across, 2:1
// down; 800x600: 2:1 and 2.5:1), or, with the OPTIONS page's wide row, over
// the screen's 800 half-width columns (640: 1.25 columns a source column;
// 800: one each), 240 rows either way. Or a 1:1 400x240 window that follows
// the cursor, for reading text; Select switches. The bottom screen (game::SecondScreen) has tabs: the automap,
// touch buttons for the hotkeys, a 1:1 view around the cursor, diagnostics
// (frame rate, memory, the runtime's messages), and an open panel at 1:1 to
// touch directly; it is also the touchpad. When the game focuses a text
// field, an on-screen keyboard takes it over.
// Controls: src/game/controls.h. L+R+Select saves the frame into the
// console's Camera album (ctr_screenshot.cpp).
//
// The frame is drawn by the CPU straight into the RGB565 framebuffer: a
// palette lookup per sample, no texture upload, no GPU state. Cinematics
// (src/game/cinematics.cpp) arrive as YUV and are drawn the same way, scaled
// to fit the screen with their aspect ratio; their sound is ctr_audio.cpp's.
// The presentation — the frame to the screens, the render thread on core 2,
// the screen's refresh and the frame lock — is src/app/ctr_present.cpp; this
// file is the shell and the guest's account of each frame, handed over as
// hooks and options (issue #206). The input — the pad read every 4 ms and the
// pump's readings applied to the controls — is src/app/ctr_input.cpp, handed
// the shell's objects and what a poll does on the guest's account, as hooks
// (issue #206). The rest of the shell that both game cores share is in units
// of its own, reached the same way: the settings file and what it applies
// (ctr_settings.cpp), the bottom screen's view and the message path to it
// (ctr_bottom.cpp), the INFO tab's figures and the heartbeat's lines about
// the app (ctr_stats.cpp), and the session — the log, the storage, HOME and
// sleep, the exception handler, screenshots, the reports (ctr_session.cpp).
// What stays here is the AOT core's own: the heap and the arena, Game.exe's
// check, install_native and the natives' rows, run_exe, the profiler, the
// core-2 workers, and the answers to the units' callbacks.
#include "app/ctr_writer.h"
#include "app/ctr_present.h"
#include "app/ctr_input.h"
#include "app/ctr_settings.h"   // the settings file and what it applies (issue #206)
#include "app/ctr_bottom.h"     // the bottom screen's view and the message path to it (issue #206)
#include "app/ctr_stats.h"      // the INFO tab's figures and the heartbeat's app lines (issue #206)
#include "app/ctr_session.h"    // the log, the storage, HOME, the session's start and end (issue #206)
#include "app/ctr_report.h"     // the session's reports (ctr_report.cpp)
#include "game/autoplay.h"
#include "game/bot_port.h"
#include "game/automap.h"
#include "game/cinematics.h"
#include "game/controls.h"
#include "game/pad_history.h"
#include "game/d2_memory.h"
#include "game/aot_spike.h"
#include "game/d2_native.h"
#include "game/depth_tags.h"
#include "game/stereo_draw.h"
#include "game/d2_state.h"
#include "game/d2_units.h"
#include "game/draw_census.h"
#include "game/dcc_native.h"
#include "game/frame_reads.h"
#include "game/draw_miss.h"
#include "game/monster_pace.h"
#include "game/sound_defer.h"
#include "game/play_options.h"
#include "game/player_modes.h"
#include "game/gold_pickup.h"
#include "game/item_pick.h"
#include "plugy/extras.h"
#include "plugy/commands.h"
#include "plugy/pages.h"
#include "plugy/panel_ui.h"
#include "plugy/points.h"
#include "plugy/stash.h"
#include "plugy/stash_ui.h"
#include "plugy/uber_quest.h"
#include "plugy/world_event.h"
#include "game/sprite_headers.h"
#include "game/sprites_ahead.h"
#include "game/tiles_ahead.h"
#include "game/frame_trace.h"
#include "game/port_options.h"
#include "game/game_exe.h"
#include "game/osk.h"
#include "game/profiler.h"
#include "game/second_screen.h"
#include "game/d2_walk.h"
#include "game/journey.h"
#include "game/aim_settings.h"
#include "game/d2_menus.h"
#include "game/sprite_trace.h"
#include "game/storm_reads.h"
#include "runtime/ds_emul.h"
#include "runtime/rt_cpu_aot.h"
#include "runtime/rt_host.h"

#include <3ds.h>
#include <3ds/allocator/mappable.h>

#include <atomic>
#include <fcntl.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <malloc.h>
#include <string>
#include <dirent.h>
#include <strings.h>
#include <sys/stat.h>
#include <unistd.h>
#include <utility>
#include <vector>

// Memory: libctru's heap holds only the host side (runtime tables,
// file buffers); the guest arena (63 MiB, kCtrGameLayout) is mapped above it
// by the backend with svcControlMemory at a 16 MiB-aligned address (mman_ctr.c),
// which a default all-memory heap would leave no room for. The linear heap
// holds just the framebuffers and the keyboard applet's buffers.
//
// The memory budget: the CIA asks for the New 3DS's extended mode in its
// exheader (the 178 MB layout, scripts/package-cia.sh) and spends it on the
// guest's arena and, beyond it, the sprites' frames (issue #187). (A .3dsx of
// the app, with about 91 MiB from the Homebrew Launcher, was built until v0.6.0
// with the Box86 build: issue #205.)
extern "C" {
extern u32 __ctru_heap;
// All the memory the extended mode leaves goes to libctru's heap (size 0 =
// everything after the linear heap): the console's kernel will not map memory
// at an address of our choosing, so the memory services carve the guest arena
// out of this heap with a 16 MiB-aligned memalign (mman_ctr.c), and the rest
// is the host's: the runtime and the app.
u32 __ctru_heap_size = 0;
u32 __ctru_linear_heap_size = 2u << 20;

// The app has no translated code to keep (CpuAot, issue #138): a page stands
// for the pool the memory services (mman_ctr.c) name. (Box86's build of the
// app, gone with issue #205, kept 14 MiB of it here.)
alignas(0x1000) uint8_t dyn86_ctr_jitpool[0x1000];
extern const uint32_t dyn86_ctr_jitpool_size = 0x1000;
// The tile prefetch's store (issue #89, rt::set_prefetch_arena), here for
// the same reason: out of the heap, whose last MiB the JIT's records and
// the port's own allocations share. The pool's other MiB goes to the budget
// __system_allocateHeaps hands the linear heap, for jump tables that would
// otherwise take the main heap.

// libctru's own __system_allocateHeaps panics (svcBreak) when the kernel
// refuses the heap it asks for, and the console refused "all that is left":
// it grants less than its commit budget reports. This one asks for that
// budget, then steps down 4 MiB at a time until the kernel agrees, and keeps
// a record for main() to show. Same placement as libctru (OS_HEAP_AREA_BEGIN).
extern char *fake_heap_start, *fake_heap_end;
extern u32 __ctru_linear_heap;
struct HeapSetup {
    u32 budget;        // what the resource limit says is left
    u32 region_free;   // what the APPLICATION region says is free
    u32 tries;         // allocation attempts until one succeeded
    Result last_rc;    // the last refusal
    Result linear_rc;
    u32 linear_spare;  // linear memory beyond the framebuffers' (the budget the heap window leaves)
};
HeapSetup g_heap_setup;

// The guest arena, reserved in main (reserve_arena) once the log is open and
// the bottom screen shows its first line (issue #219), and lent to the
// backend when it maps it (mman_ctr.c): newlib's memalign needs the
// arena's size plus its alignment's slack in contiguous heap, which the
// 95 MiB heap only has before Game.exe and the rest of the startup take
// their share.
// Given back to the heap once the game has ended (give_back_arena), for the
// report's sockets; munmap still keeps the block's address for the app then,
// so that a late unmap does not free it a second time.
static void *g_arena, *g_arena_block;
static size_t g_arena_size;
void *dyn86_ctr_arena_take(size_t len) { return g_arena && len <= g_arena_size ? g_arena : NULL; }
int dyn86_ctr_arena_release(void *p) { return p && p == g_arena_block; }
void __system_allocateHeaps(void)
{
    HeapSetup &hs = g_heap_setup;
    Handle reslimit = 0;
    s64 max_commit = 0, cur_commit = 0;
    if (R_SUCCEEDED(svcGetResourceLimit(&reslimit, CUR_PROCESS_HANDLE))) {
        ResourceLimitType type = RESLIMIT_COMMIT;
        svcGetResourceLimitLimitValues(&max_commit, reslimit, &type, 1);
        svcGetResourceLimitCurrentValues(&cur_commit, reslimit, &type, 1);
        svcCloseHandle(reslimit);
    }
    hs.budget = (u32)(max_commit - cur_commit) & ~0xFFFu;
    hs.region_free = (u32)osGetMemRegionFree(MEMREGION_APPLICATION) & ~0xFFFu;
    u32 want = (hs.budget < hs.region_free ? hs.budget : hs.region_free);
    want = want > __ctru_linear_heap_size ? (want - __ctru_linear_heap_size) & ~0xFFFFFu : 0;
    // The console's heap window ends at 0x0E000000: it mapped 95 MiB and
    // refused 99. Starting at its limit keeps Azahar (which allows more) on
    // exactly the console's memory layout.
    constexpr u32 kHeapWindowMax = 95u << 20;
    if (want > kHeapWindowMax)
        want = kHeapWindowMax;
    const MemPerm rw = (MemPerm)(MEMPERM_READ | MEMPERM_WRITE);
    for (;;) {
        hs.tries++;
        const Result rc = svcControlMemory(&__ctru_heap, OS_HEAP_AREA_BEGIN, 0x0, want, MEMOP_ALLOC, rw);
        if (R_SUCCEEDED(rc))
            break;
        hs.last_rc = rc;
        if (want <= (8u << 20))
            svcBreak(USERBREAK_PANIC);   // not even 8 MiB: nothing can run
        want -= 4u << 20;
    }
    __ctru_heap_size = want;
    // The budget the heap window leaves (~2.9 MiB on the console) can only be
    // linear memory: it goes to the linear heap, for what the app keeps
    // beyond the arena (aot_linear_spare, rt_layout.h). 256 KiB stays unclaimed.
    const u32 avail = hs.budget < hs.region_free ? hs.budget : hs.region_free;
    const u32 spare = avail > want + __ctru_linear_heap_size ? avail - want - __ctru_linear_heap_size : 0;
    hs.linear_spare = spare > (256u << 10) ? (spare - (256u << 10)) & ~0x3FFFFu : 0;
    hs.linear_rc = svcControlMemory(&__ctru_linear_heap, 0x0, 0x0, __ctru_linear_heap_size + hs.linear_spare,
                                    MEMOP_ALLOC_LINEAR, rw);
    if (R_SUCCEEDED(hs.linear_rc)) {
        __ctru_linear_heap_size += hs.linear_spare;
    } else {
        hs.linear_spare = 0;
        hs.linear_rc = svcControlMemory(&__ctru_linear_heap, 0x0, 0x0, __ctru_linear_heap_size, MEMOP_ALLOC_LINEAR, rw);
    }
    if (R_FAILED(hs.linear_rc))
        svcBreak(USERBREAK_PANIC);   // no framebuffers: nothing can be shown
    mappableInit(OS_MAP_AREA_BEGIN, OS_MAP_AREA_END);
    fake_heap_start = (char *)__ctru_heap;
    fake_heap_end = fake_heap_start + __ctru_heap_size;
}

// The host heap's growth (issue #24): newlib's malloc takes more of libctru's
// heap through _sbrk_r (linked with --wrap=_sbrk_r), and returns NULL when
// that is refused. Kept here: the room left above the heap's top, its lowest
// since the last heartbeat, and the refused requests. Called under malloc's
// lock, so nothing here may allocate or log.
extern char *fake_heap_end;
void *__real__sbrk_r(struct _reent *r, ptrdiff_t incr);
uint32_t g_heap_room = 0, g_heap_room_low = UINT32_MAX;
uint32_t g_heap_refused = 0, g_heap_refused_first = 0;   // requests refused, the first one's size
void *__wrap__sbrk_r(struct _reent *r, ptrdiff_t incr)
{
    void *p = __real__sbrk_r(r, incr);
    if (p == (void *)-1) {
        if (!g_heap_refused++)
            g_heap_refused_first = (uint32_t)incr;
        return p;
    }
    g_heap_room = (uint32_t)(fake_heap_end - ((char *)p + incr));
    if (g_heap_room < g_heap_room_low)
        g_heap_room_low = g_heap_room;
    return p;
}

}

namespace d2rt {
namespace audio {
rt::VideoAudio *video_sink();   // ctr_video_audio.cpp
}  // namespace audio
}  // namespace d2rt


namespace tls {
int console_sockets_acquire();   // ctr_tls.cpp
}
namespace uds {
void enable();     // ctr_uds.cpp
void shutdown();
std::vector<std::string> choice_lines();
void choose(int row);
}

namespace {

std::atomic<uint32_t> g_play_now{0};        // GAMEPLAY's rows as they are in effect (fewer in a network game)
std::atomic<bool> g_net_rows_off{false};    // some were turned off for a network game: the bottom screen says so
const char kRoot[] = "sdmc:/3ds/3ds-d2";
const char kGameDir[] = "sdmc:/3ds/3ds-d2/game";
const char kSpriteHeaders[] = "sdmc:/3ds/3ds-d2/sprite-headers.bin";   // game/sprite_headers.h
const char kRomfsGameDir[] = "romfs:/game";   // the CIA carries the game files in its RomFS
const char kSaveDir[] = "sdmc:/3ds/3ds-d2/save";
const char kLogDir[] = "sdmc:/3ds/3ds-d2/logs";
const char kTracePath[] = "sdmc:/3ds/3ds-d2/logs/sprites.trc";   // the profiler run's sprite trace (issue #18)
const char kFileTracePath[] = "sdmc:/3ds/3ds-d2/logs/files.trc";  // ...and its file-read trace (issue #21)
const char kFrameTracePath[] = "sdmc:/3ds/3ds-d2/logs/frames.trc";  // ...and its frame trace
const char kSettings[] = "sdmc:/3ds/3ds-d2/settings.txt";   // the bottom screen's tab and map size, the profiler checklist

game::Controls g_controls;

// The console's model, read once (0xFF: not known).
u8 system_model()
{
    static int model = -1;
    if (model < 0) {
        u8 m = 0xFF;
        if (R_SUCCEEDED(cfguInit())) {
            if (R_FAILED(CFGU_GetSystemModel(&m)))
                m = 0xFF;
            cfguExit();
        }
        model = m;
    }
    return (u8)model;
}

// The original 2DS has no 800-column mode (libctru's gfxSetWide does not check).
bool wide_possible()
{
    return system_model() != CFG_MODEL_2DS;
}

// Neither 2DS has a 3D screen.
bool stereo_possible()
{
    return system_model() != CFG_MODEL_2DS && system_model() != CFG_MODEL_N2DSXL;
}

// ---- bottom screen -------------------------------------------------------------------
//
// Until the game shows its first frame: one console, the startup messages,
// on the whole bottom screen from its top (issue #98; it had a statistics
// window above, which nothing wrote to any more). From then on the bottom
// screen is game::SecondScreen's (second_screen.h), drawn in pixels with
// each frame; the messages become its INFO tab. The game's end and a fatal
// message bring the console back (console_again).

game::SecondScreen g_ss;
game::Osk g_osk;
d2rt::Cpu *g_guest_cpu = nullptr;       // the game's CPU, from install_native on
game::SpriteCacheWindow g_sprite_window{};   // the sprite cache in the last heartbeat's 10 s
// The profiler run (game/profiler.h), switched at the heartbeat.
uint32_t g_prof_on = 0;        // its options running
uint32_t g_prof_refused = 0;   // options that would not start: not again in this run
uint32_t g_prof_used = 0;      // options that ran: the session's report is offered for them
std::string g_bench_path;      // the SD card benchmark's file (the game's d2data.mpq)
game::Autoplay g_autoplay;
game::ItemPicker g_item_picker;   // the item pickup helper (item_pick.h, issue #174)
bool g_autoplay_on = false;   // sdmc:/3ds/3ds-d2/autoplay.txt, until the first physical input


using present::host_us;


// wait for START, instead of dropping silently back to the HOME menu.
extern "C" void d2_ctr_progress_hook(const char *msg)
{
    if (std::strncmp(msg, "FATAL", 5) != 0)
        return;
    bottom::console_again();
    std::printf("\x1b[31m%s\x1b[0m\n", msg);
    session::logline(msg);
    std::printf("Logs: sdmc:/3ds/3ds-d2/logs/. START: exit\n");
    if (report::enabled())
        std::printf("A report is offered at the next start.\n");
    while (aptMainLoop()) {
        hidScanInput();
        if (hidKeysDown() & KEY_START)
            break;
        gfxFlushBuffers();
        gspWaitForVBlank();
    }
}


bool g_screen50_want = false;     // the option, as present last applied it

void bot_port_follow(bool want);   // the OPTIONS page's row (below)
uint64_t g_archives_sig = 0;    // the archives' sizes, for the kept headers to be this copy's
void note_archives(const std::string &game_dir)
{
    uint64_t sig = 0;
    if (DIR *d = opendir(game_dir.c_str())) {
        while (const dirent *e = readdir(d)) {
            const size_t n = std::strlen(e->d_name);
            struct stat st;
            if (n > 4 && strcasecmp(e->d_name + n - 4, ".mpq") == 0 && stat((game_dir + "/" + e->d_name).c_str(), &st) == 0)
                sig += ((uint64_t)st.st_size + n) * 1099511628211ull;
        }
        closedir(d);
    }
    g_archives_sig = sig;
}

// The time-based profile sampler (rt::profile_tick): every 2 ms, from core 2
// at a priority above the drawing and the mixer, so its period holds while
// core 0 runs the game. Only during a profiler run's guest code profile.
Thread g_sampler = nullptr;
volatile bool g_sampler_stop = false;

void sampler_main(void *)
{
    while (!g_sampler_stop) {
        svcSleepThread(2000000);
        rt::profile_tick();
    }
}

#ifdef AOT_SAMPLE_ON
// The AOT build's own profile (game/aot_spike.cpp, aot_sample): the compiled
// function the game is in, every 2 ms, from the render core.
void aot_sampler_main(void *)
{
    for (;;) {
        svcSleepThread(2000000);
        game::aot_sample();
    }
}
void start_aot_sampler()
{
    s32 prio = 0x30;
    svcGetThreadPriority(&prio, CUR_THREAD_HANDLE);
    const Thread t = threadCreate(aot_sampler_main, nullptr, 4 * 1024, prio - 3, present::render_core() >= 0 ? present::render_core() : 2, false);
    bottom::status("aot sampler: %s", t ? "every 2 ms" : "not started");
}
#endif

void start_sampler()
{
    if (g_sampler)
        return;
    g_sampler_stop = false;
    s32 prio = 0x30;
    svcGetThreadPriority(&prio, CUR_THREAD_HANDLE);
    g_sampler = threadCreate(sampler_main, nullptr, 4 * 1024, prio - 3, present::render_core() >= 0 ? present::render_core() : 2, false);
    bottom::status("profile sampler: %s", g_sampler ? "every 2 ms" : "not started (instruction-quantum samples)");
}

void stop_sampler()
{
    if (!g_sampler)
        return;
    g_sampler_stop = true;
    threadJoin(g_sampler, U64_MAX);
    threadFree(g_sampler);
    g_sampler = nullptr;
}

// The floor queue's worker (issue #80, game::set_floor_worker): the floor
// tiles a frame queues, drawn on the second core beside the game's thread,
// below the I/O worker and the drawing (3DS-D2-18: at the I/O worker's own
// priority, a finished read waited out the worker's tiles, as threads of
// one priority do not preempt each other). What it has not drawn by the
// floor's end, the game's thread draws itself. Only on core 2 (a New 3DS):
// core 1's time share (30%) could hold a tile the frame thread then waits
// for, and with no worker the queue only adds copies. Switched on and off on the INFO tab's
// OPTIONS page (port_options.h's kPortCore2Draw, saved as "port=").
bool core2_draw() { return (g_ss.port_options() & game::kPortCore2Draw) != 0; }
bool native_dcc() { return (g_ss.port_options() & game::kPortNativeDcc) != 0; }
LightEvent g_floor_event;
Thread g_floor_thread = nullptr;
void (*g_floor_worker)() = nullptr;

void floor_main(void *) { g_floor_worker(); }

bool start_floor_thread(void (*worker)())
{
    if (present::render_core() != 2)
        return false;
    g_floor_worker = worker;
    LightEvent_Init(&g_floor_event, RESET_ONESHOT);
    s32 prio = 0x30;
    svcGetThreadPriority(&prio, CUR_THREAD_HANDLE);
    g_floor_thread = threadCreate(floor_main, nullptr, 16 * 1024, prio + 1, present::render_core(), false);
    return g_floor_thread != nullptr;
}

void join_floor_thread()
{
    if (!g_floor_thread)
        return;
    game::stop_floor_worker();
    threadJoin(g_floor_thread, U64_MAX);
    threadFree(g_floor_thread);
    g_floor_thread = nullptr;
}

// Asynchronous file reads (RunOptions::io_start): the runtime's I/O worker on
// the second core, above the drawing, so a finished SD read reaches the
// waiting guest thread at once. It sleeps on an event between requests.
LightEvent g_io_event;
LightEvent g_io_done_event;   // a read completed: wakes an idle scheduler (RunOptions::io_done)
Thread g_io_thread = nullptr;
void (*g_io_worker)() = nullptr;

void io_main(void *) { g_io_worker(); }

bool start_io_thread(void (*worker)())
{
    g_io_worker = worker;
    LightEvent_Init(&g_io_event, RESET_ONESHOT);
    LightEvent_Init(&g_io_done_event, RESET_ONESHOT);
    s32 prio = 0x30;
    svcGetThreadPriority(&prio, CUR_THREAD_HANDLE);
    g_io_thread = threadCreate(io_main, nullptr, 16 * 1024, prio - 1, present::render_core() >= 0 ? present::render_core() : 2, false);
    return g_io_thread != nullptr;
}

void join_io_thread()
{
    if (!g_io_thread)
        return;
    threadJoin(g_io_thread, U64_MAX);   // the runtime has told it to stop
    threadFree(g_io_thread);
    g_io_thread = nullptr;
}

// The SD card's writer (ctr_writer.h, issue #71): on the drawing core,
// below the drawing and the reads, so it writes in their gaps. Without a
// second core the streams write at once, from the thread that writes.
void start_writer_thread()
{
    if (present::render_core() < 0)
        return;
    s32 prio = 0x30;
    svcGetThreadPriority(&prio, CUR_THREAD_HANDLE);
    bottom::status("SD card writes: %s", app::writer_start(present::render_core(), prio + 1) ? "their own thread" : "at once (no thread)");
}


// ---- the presentation's hooks (src/app/ctr_present.h) -----------------------------------
//
// The presentation (ctr_present.cpp) takes a frame to the screens. What the
// guest's account of the frame needs, and the shell's own parts of a present,
// stay here and reach it as these hooks, set once in setup_present (called
// from main before the first frame). The options the presentation reads are
// present::Options, written as they change.

// The guest's account of the frame, at the top of present, before the last
// frame's copy is waited for.
void guest_frame_hook(const rt::Frame &f)
{
    if (g_guest_cpu) {   // issue #89: the tiles the next frames will load, read ahead (the OPTIONS row)
        game::set_tile_prefetch((g_ss.port_options() & game::kPortTilePrefetch) != 0);
        game::tiles_ahead_scan(*g_guest_cpu);
        game::draw_miss_frame(*g_guest_cpu);   // issue #183: how long a piece asked for in the background is left out
        if (!f.yuv[0])
            game::bot_port_frame(f.pixels, f.width, f.height, f.stride, f.palette);   // issue #189: a run's screenshots
    }   // issue #89: the tiles the next frames will load
}

// The shell's account of the frame, after the present's own timing and before
// it is staged: everything of the old present() that reads the guest or the
// shell's own state. `t0` is the present's own timestamp (the frame trace's
// sample reads it); `marks` takes the draw-phases diagnostic's timestamps.
void before_stage_hook(const rt::Frame &f, uint64_t t0, present::PhaseMarks &marks)
{
    present::Options &opt = present::options();
    if (!f.yuv[0]) {   // a cinematic's size is not the game's: the cursor keeps the game's frame
        g_controls.set_frame((int)f.width, (int)f.height);
        g_ss.set_frame((int)f.width, (int)f.height);
        g_item_picker.set_frame((int)f.width, (int)f.height);
        game::automap_frame(f.pixels, f.width, f.height, f.stride);
        if (settings::menu_nav_on())   // (it reads the frame for an NPC's menu: only when asked for)
            game::menus_frame(f.pixels, f.palette, f.width, f.height, f.stride);
        game::set_automap_capture(g_ss.wants_automap(), g_ss.map_ms(), g_ss.map_scale());
    }
    marks.automap_us = host_us();
    // The checklist's floor row (issue #80): at a frame's end, for the next floor.
    if (game::set_floor_queue_on(core2_draw()) && game::frame_trace_on())
        game::frame_trace_note(core2_draw() ? "floor queue: on" : "floor queue: off");
    const bool fifty = (g_ss.port_options() & game::kPortScreen50) != 0;
    {   // the OPTIONS page's screen row, and once a second what the screen's mode left of it (present::screen_hz_set)
        static uint32_t since = 0, logged_vtotal = 0;
        static bool logged_fifty = false;
        const bool asked = fifty != g_screen50_want;
        if (asked || ++since >= 25) {
            since = 0;
            g_screen50_want = fifty;
            const int r = present::screen_hz_set(fifty);
            const bool now50 = present::screen50_now();
            if (asked || present::vtotal_read() != logged_vtotal || now50 != logged_fifty) {
                logged_vtotal = present::vtotal_read();
                logged_fifty = now50;
                char line[160];
                std::snprintf(line, sizeof line, "screen: %s (the top LCD's VTotal read %u)%s",
                              now50 ? "50 Hz" : "59.83 Hz", (unsigned)present::vtotal_read(),
                              r == 0 ? ", not a value known: left alone" : r < 0 ? ", GSP refused the write" : "");
                session::logline(line);
                if (game::frame_trace_on())
                    game::frame_trace_note(now50 ? "screen: 50 Hz" : "screen: 60 Hz");
            }
        }
    }
    {   // the GAMEPLAY page (issue #173, play_options.h): which options are on, said once at each change
        static uint32_t said = ~0u;
        static game::PlayNumbers said_numbers;
        // In a network game the rows that are this console's own server's are off (kPlayNetworkOff),
        // and said so once at each game.
        static int said_role = 0;
        const int role = rt::net_role();
        const uint32_t set = g_ss.play_options();
        const game::PlayNumbers numbers = g_ss.play_numbers();
        // Joined to another's game: the host's rows for what the server decides (its hello), none of
        // those if it said nothing. Hosting: this console's rows are what its own hello says.
        static uint32_t told = ~0u, host_said = ~0u;
        static game::PlayNumbers told_numbers;
        if (set != told || numbers != told_numbers) {
            told = set;
            told_numbers = numbers;
            rt::net_set_hello(game::play_hello(set, numbers));
        }
        uint32_t host_bits = 0;
        std::string hello;
        if (role == 2 && rt::net_peer_hello(&hello)) {
            const bool ours = game::play_of_hello(hello, &host_bits);
            if (host_bits != host_said || !ours) {
                if (host_said != host_bits + (ours ? 0u : 0x80000000u))
                    session::logline(ours ? ("network game: the host's rows: " + game::play_names(host_bits)).c_str()
                                 : "network game: the host is not this port (no hello): PlugY's rows are off in it");
                host_said = host_bits + (ours ? 0u : 0x80000000u);
            }
        } else if (role != 2) {
            host_said = ~0u;
        }
        const uint32_t play = game::play_in_network(set, role, host_bits);
        g_play_now.store(play, std::memory_order_relaxed);
        if (role != said_role) {
            said_role = role;
            if (role && (set & game::kPlayNetworkOff)) {
                session::logline(("network game (" + std::string(role == 1 ? "hosting" : "joined") + "): off until it is left: " +
                         game::play_names(set & game::kPlayNetworkOff)).c_str());
                g_net_rows_off.store(true, std::memory_order_relaxed);
            }
        }
        bot_port_follow((g_ss.port_options() & game::kPortBotPort) != 0);
        if (play != said || numbers != said_numbers) {
            rt::net_link_wanted((set & game::kPlayWireless) != 0);
            said = play;
            said_numbers = numbers;
            const std::string names = game::play_names(play, numbers);
            session::logline(("gameplay options: " + (names != "-" ? names : std::string("none (the vanilla game)"))).c_str());
            plugy::set_extras(plugy::extras_of(play, numbers.v));
            game::set_gold_pickup((play & game::kPlayGoldPickup) != 0);
            // (Gold left to the gold pickup while that is on, and the items' scan: for these rows, or
            // for ZR's items with skills on the buttons.)
            settings::apply_controls();
            plugy::set_stash((play & game::kPlayPlugyStash) != 0, (play & game::kPlayPlugyShared) != 0);
            plugy::set_points((play & game::kPlayPlugyStatPoints) != 0, (play & game::kPlayPlugySkillPoints) != 0,
                              (play & game::kPlayPlugySkillOneForOne) != 0);
            plugy::set_stash_limits(numbers.v[game::kPlayOwnPages], numbers.v[game::kPlaySharedPages], (play & game::kPlayPlugyOpenShared) != 0,
                                    (play & game::kPlayPlugyAutoNames) != 0);
            plugy::set_commands((play & game::kPlayPlugyCommands) != 0);
            plugy::set_pages((play & game::kPlayPlugyPages) != 0);
            plugy::set_world_event((play & game::kPlayPlugyWorldEvent) != 0);
            plugy::set_uber_quest((play & game::kPlayPlugyUberQuest) != 0);
        }
    }
    {   // the OPTIONS page's wide row (issue #170): the thread that draws switches the mode
        // The 3D experiment: the row's second state, and the page's two rows.
        const bool stereo_asked = (g_ss.port_options() & game::kPortStereo) != 0;
        const bool stereo = stereo_asked && stereo_possible();
        static bool said_no_3d = false;
        if (stereo_asked && !stereo && !said_no_3d) {
            said_no_3d = true;
            session::logline("top screen: 3D asked for, and this console has no 3D screen: 400 columns");
        }
        const int mode = g_ss.stereo_mode(), most = g_ss.stereo_max();
        if (stereo != opt.stereo.load(std::memory_order_relaxed) ||
            (stereo && (mode != opt.stereo_mode.load(std::memory_order_relaxed) ||
                        most != opt.stereo_max.load(std::memory_order_relaxed)))) {
            char line[160];
            std::snprintf(line, sizeof line, "top screen: 3D, an eye each of 400 columns: depth %d (%s), at most %d pixels apart, slider %u%%",
                          mode, game::kStereoModeNames[mode], most, (unsigned)(osGet3DSliderState() * 100.0f + 0.5f));
            session::logline(stereo ? line : "top screen: 3D off");
            if (game::frame_trace_on())
                game::frame_trace_note(stereo ? "top screen: 3D" : "top screen: not 3D");
        }
        opt.stereo_mode.store(mode, std::memory_order_relaxed);
        opt.stereo_max.store(most, std::memory_order_relaxed);
        opt.stereo.store(stereo, std::memory_order_relaxed);
        // The cut-out modes' tags (depth_tags.h): written only while one of them is on.
        game::depth_tags_want(stereo && game::stereo_uses_tags(mode) ? (mode == game::kStereoFull ? 2 : 1) : 0);
        const bool wide = (g_ss.port_options() & game::kPortWide) != 0 && wide_possible();
        if (wide != opt.wide.load(std::memory_order_relaxed)) {
            opt.wide.store(wide, std::memory_order_relaxed);
            session::logline(wide ? "top screen: 800 columns (wide mode)" : "top screen: 400 columns");
            if (game::frame_trace_on())
                game::frame_trace_note(wide ? "top screen: wide" : "top screen: not wide");
        }
    }
    {   // the OPTIONS page's frame lock (issue #86)
        const bool lock = (g_ss.port_options() & game::kPortFrameLock) != 0;
        if (lock != opt.lock_on.load(std::memory_order_relaxed)) {
            opt.lock_on.store(lock, std::memory_order_relaxed);
            session::logline(lock ? (opt.lock_test ? "frame lock: on, against the host clock's 50 Hz (locktest)"
                                          : "frame lock: on (at 50 Hz, with core 2 draw)")
                         : "frame lock: off");
            if (game::frame_trace_on())
                game::frame_trace_note(lock ? "frame lock: on" : "frame lock: off");
        }
    }
    {   // settings.txt's "port=aot" or "aotbench" (port_options.h; no row on the OPTIONS page): compiled
        // code (issue #115) or its bench (issue #113), in a build with Box86 and the compiled code both
        const uint32_t port = g_ss.port_options();
        const game::AotMode want = !game::aot_linked()          ? game::AotMode::Off
                                   : (port & game::kPortAot)      ? game::AotMode::Sig
                                   : (port & game::kPortAotBench) ? game::AotMode::Bench
                                                                  : game::AotMode::Off;
        if (game::aot_mode() != want && g_guest_cpu) {
            game::set_aot_mode(*g_guest_cpu, want);
            session::logline(want == game::AotMode::Sig     ? "aot: compiled code on"
                    : want == game::AotMode::Bench ? "aot bench: on"
                                                   : "aot: off");
        }
    }
    {   // the OPTIONS page's sound limiter (issue #117)
        const bool lim = (g_ss.port_options() & game::kPortSoundLimit) != 0;
        if (lim != d2rt::dsound::limiter_on()) {
            d2rt::dsound::set_limiter(lim);
            session::logline(lim ? "sound limiter: on" : "sound limiter: off (hard clamp)");
        }
    }
    {   // the OPTIONS page's native sprite decoder (issue #83)
        const game::DccMode want = native_dcc() ? game::DccMode::Offload : game::DccMode::Off;
        if (game::dcc_mode() != want) {
            game::set_dcc_mode(want);
            if (game::frame_trace_on())
                game::frame_trace_note(native_dcc() ? "native dcc: on" : "native dcc: off");
        }
    }
    uint32_t floor_us, flush_us;
    game::floor_queue_take(floor_us, flush_us);
    if (game::frame_trace_on()) {
        rt::note_present();   // the stall column: how long since this present
        game::FrameSample s;
        s.host_us = t0;
        s.tick_ms = rt::tick_ms();
        rt::frame_thread_us(s.thread_us);
        rt::frame_thread_ready_by(s.ready_by);
        s.wait_us = rt::frame_thread_wait_top(s.wait_site, s.wait_owner, s.wait_from);
        s.stalls = rt::take_stall(s.stall, 8);
        s.floor_us = floor_us;
        s.flush_us = flush_us;
        s.copy_wait_us = present::take_copy_wait_us();
        game::sprite_decode_totals(s.decodes, s.decode_us);
        s.skipped = present::frames_skipped();
        game::frame_trace_frame(s);
    }
    marks.trace_us = host_us();   // the frame trace's sample: not the present's own work
    // The 3D experiment's depth tags: their natives placed or removed (before
    // the renderer guard the staging arms), and this frame's tags handed on
    // with it if the frame is taken (the take_depth_tags hook).
    game::depth_tags_present();
    // The cursor, for the 1:1 window the staging reads from the options.
    opt.cursor_x = g_controls.cursor_x();
    opt.cursor_y = g_controls.cursor_y();
}


// The presentation's hooks, set once before the first frame (main).
void setup_present()
{
    present::Hooks h;
    h.guest_frame = guest_frame_hook;
    h.before_stage = before_stage_hook;
    h.take_depth_tags = [](game::StereoTags &tags, bool taken) { return game::depth_tags_take(tags, taken); };
    h.arm_renderer_guard = [] { return core2_draw() && game::renderer_guard(&present::copy_wait); };
    h.lift_renderer_guard = [] { game::renderer_unguard(); };
    h.copycheck_changed = [](uint32_t bad) {
        const game::GameState gs = game::read_game_state();
        if (bad <= 40)
            bottom::status("copy check: the copy differs from the frame at present (%u times; %s%s)", (unsigned)bad,
                   gs.in_game ? "in game" : "menus", gs.panel_open ? ", a panel" : "");
    };
    h.stage_bottom = bottom::stage;
    h.draw_bottom_view = bottom::draw_view;
    h.take_shot_request = session::take_shot_request;
    h.save_shot = session::save_shot;
    h.show_stats = [](float fps, float draw_ms, float worst_ms) { stats::show_stats(fps, draw_ms, worst_ms); };
    h.after_stage = [](const rt::Frame &f, uint64_t automap_us, uint64_t copy_us, uint64_t bottom_us, uint64_t rest_us) {
        if (game::draw_phases_on() && !f.yuv[0])
            game::draw_phases_present(automap_us, copy_us, bottom_us, rest_us);
    };
    h.advance_guest_clock = [](uint32_t us) { rt::advance_guest_clock(us); };
    h.show_status = [](const char *line) { bottom::status("%s", line); };
    present::set_hooks(h);
}

// ---- the input's hooks (src/app/ctr_input.h) ----------------------------------------
//
// The input (ctr_input.cpp) takes the console's controls to the port's
// controls: the pad read every 4 ms on its own thread, the pump's readings
// applied to the controls, the keyboard's pump, autoplay's stepping. What a
// poll does on the guest's account, and the shell's own parts of it, stay
// here and reach the unit as these hooks, set once in setup_input (called
// from main before the first poll); the objects the unit works on are handed
// over with them.

// The bot port's pump (issue #189): the guest's account, with the shell.
void bot_port_pump_hook()
{
    if (g_guest_cpu && game::bot_port_listening())
        game::bot_port_pump(*g_guest_cpu);   // issue #189
}

// A profiler run from the script: started or stopped at the next heartbeat,
// as by its button.
void autoplay_profile_hook(const std::string &prof)
{
    if (prof != "off")
        g_ss.set_profile_choice(game::profile_bits(prof.c_str()));
    g_ss.set_profiling(prof != "off");
    rt::logf("autoplay: profile %s", prof.c_str());
}

// An item's description for PANEL and ZOOM: asked of the game only while
// they would show it. depth_tags.h's tip_rect stays here: its header is
// outside the units the red build compiles.
void item_tip_hook(uint64_t now)
{
    int x0, y0, x1, y1;
    const bool has = game::tip_rect(x0, y0, x1, y1);
    g_ss.set_tip(has, x0, y0, x1, y1, now);
    game::tip_rect_want(g_ss.wants_tip());
}

// CONTROLS' "Map places" (issue #208): the MAP page's list, and the pad held
// for a walk to one. journey.h's MapPlaces stays here: its header is outside
// the units the red build compiles.
void map_places_hook(game::Pad &pad, bool in_game, bool panel_open, uint64_t now)
{
    static game::MapPlaces places;
    const game::AimSettings s = game::pad_effective(settings::aim());
    places.step(g_ss, pad, s.map_places, in_game, panel_open, now, &g_controls, s.walk_native);
}


// PlugY (issue #175): the open panel's row of buttons, its pages of text, a
// notice; and the shell's own notices.
void notices_hook()
{
    g_ss.set_notice(plugy::take_load_notice());   // a character its natives refused to load, and why
    g_ss.set_choice(uds::choice_lines());   // local wireless: several games nearby, the one to join
    if (const int row = g_ss.take_choice(); row != -1)
        uds::choose(row);
    if (g_net_rows_off.exchange(false, std::memory_order_relaxed))
        g_ss.set_notice({"Network game: PlugY's shared stash is", "off until you leave it.", "",
                         "Its pages are single player's. Your", "own pages, points, gold pickup and", "the rest follow the host's rows."});
    if (rt::net_take_refusal())
        g_ss.set_notice({"No network game with PlugY's big", "stash on, for now.", "",
                         "Turn \"PlugY: big stash\" off on the", "GAMEPLAY page and start 3ds-d2 again."});
    if (session::take_home_refused())
        g_ss.set_notice({"HOME is off in a network game:", "the others would lose this console.", "",
                         "Leave the game first (Save and Exit", "Game), then press HOME."});
}


// What the pad's part costs the game's thread (the bottom screen's taps, the
// controls, the auto-target's reading of the game), with the controls' trace
// on: a line every ten seconds. `pad_t0` was taken before the readings were
// applied; `readings_now` is how many there were.
void controls_cost_hook(uint64_t pad_t0, size_t readings_now)
{
    if (!game::controls_trace())
        return;
    static uint64_t since = 0, total = 0, longest = 0, pumps = 0, readings = 0;
    static game::AimReadCost before;
    const uint64_t t = host_us(), took = t - pad_t0;
    total += took;
    longest = took > longest ? took : longest;
    pumps++;
    readings += readings_now;
    if (!since)
        since = t;
    if (t - since >= 10000000) {
        const game::AimReadCost c = game::game_aim_world().read_cost();
        rt::logf("controls: cost: %u pumps (%u pad readings) in %u ms: %u us in all, %u us a pump, %u us the longest, "
                 "%.2f%% of the time; of it the game read for targets: %u scans of %u units, %u us",
                 (unsigned)pumps, (unsigned)readings, (unsigned)((t - since) / 1000), (unsigned)total,
                 (unsigned)(total / (pumps ? pumps : 1)), (unsigned)longest, 100.0 * (double)total / (double)(t - since),
                 (unsigned)(c.scans - before.scans), (unsigned)(c.units - before.units),
                 (unsigned)(c.total_us - before.total_us));
        before = c;
        since = t;
        total = longest = pumps = readings = 0;
    }
}

// The input's hooks and objects, set once before the first poll (main).
void setup_input()
{
    input::Shell shell;
    shell.controls = &g_controls;
    shell.screen = &g_ss;
    shell.osk = &g_osk;
    shell.autoplay = &g_autoplay;
    shell.picker = &g_item_picker;
    shell.settings = &settings::aim();
    shell.play_now = &g_play_now;
    shell.autoplay_on = &g_autoplay_on;
    input::Hooks h;
    h.service = session::apt_service;
    h.bot_port_pump = bot_port_pump_hook;
    h.now_ms = [] { return rt::now_ms(); };
    h.log = [](const char *line) { rt::logf("%s", line); };
    h.show_status = [](const char *line) { bottom::status("%s", line); };
    h.autoplay_profile = autoplay_profile_hook;
    h.item_tip = item_tip_hook;
    h.map_places = map_places_hook;
    h.apply_controls = settings::apply_controls;
    h.settings_changed = settings::note_change;
    h.notices = notices_hook;
    h.request_shot = [] { session::request_shot(); };
    h.shot_result = session::shot_result;
    h.controls_cost = controls_cost_hook;
    input::setup(shell, h);
}

// ---- the settings' hooks (src/app/ctr_settings.h) ------------------------------------
//
// The settings (ctr_settings.cpp) are one file for both cores. What applying
// a setting does on the guest's account stays here and reaches the unit as
// these hooks, set once in setup_settings (called from main before
// settings::load()).

void setup_settings()
{
    settings::Shell shell;
    shell.screen = &g_ss;
    shell.controls = &g_controls;
    shell.storage_closed = session::storage_closed_flag();
    shell.path = kSettings;
    settings::Hooks h;
    h.set_aot_fns = [](uint32_t first, uint32_t last) { game::set_aot_fns(first, last); };
    h.set_aot_min_us = [](double us) { game::set_aot_min_us(us); };
    h.set_big_room_test = [](bool on) { game::set_big_room_test(on); };
    h.set_sound_protect = [](bool on) { game::set_sound_protect(on); };
    h.set_sound_limit_test = [](uint32_t bytes) { game::set_sound_limit_test(bytes); };
    h.draw_phases_set = [](bool on) { game::draw_phases_set(on); };
    settings::setup(shell, h);
}

// ---- the diagnostics' hooks (src/app/ctr_stats.h) -------------------------------------
//
// The INFO tab's figures and the heartbeat's lines about the app are
// ctr_stats.cpp's; the guest's lines and figures stay here and reach the unit
// as these hooks, set once in setup_stats (called from main before the first
// frame).

// The INFO tab's guest lines: the guest's heap and VA (heap and VA share one
// pool: their sizes are what each has taken).
std::vector<std::string> stats_memory_lines()
{
    const rt::MemoryReport m = rt::memory_report();
    char line[48];
    std::snprintf(line, sizeof line, "guest heap %6u pk %6u free %6u", m.heap_used >> 10, m.heap_peak >> 10, m.free >> 10);
    std::vector<std::string> lines = {line};
    std::snprintf(line, sizeof line, "guest va   %6u pk %6u big  %6u", m.va_used >> 10, m.va_peak >> 10,
                  m.largest_free >> 10);
    lines.push_back(line);
    return lines;
}

// ...and the sprites and the AOT status.
std::vector<std::string> stats_cache_lines()
{
    char line[48];
    // The sprite cache (issue #18): its size, and the last heartbeat's
    // sprites taken and let go of, per 10 s.
    const game::SpriteCacheStats sc = g_guest_cpu ? game::sprite_cache_stats(*g_guest_cpu) : game::SpriteCacheStats{};
    std::snprintf(line, sizeof line, "sprites %5u/%5u in %4u out %4u", sc.used >> 10, sc.limit >> 10,
                  g_sprite_window.inserted, g_sprite_window.evicted);
    std::vector<std::string> lines = {line};
    // No JIT in this build: the compiled functions and the start's check of
    // them (differ: 0 unless the image isn't the one compiled), the natives
    // bound, and the most a guest thread has used of its host stack, read at
    // the heartbeat's pace (it scans the stacks).
    static uint32_t peak = 0, size = 0, asked = 0;
    if (asked++ % 10 == 0)
        d2rt::cpu_aot_stack(&peak, &size);
    const game::AotStatus a = game::aot_status();
    std::snprintf(line, sizeof line, "aot %5u diff %u nat %u stk %u/%uK", a.functions, a.differ, a.natives, peak >> 10,
                  size >> 10);
    lines.push_back(line);
    return lines;
}

// The heartbeat's guest account, at each phase (ctr_stats.h's HitchPhase):
// the figures the app's lines read, and the guest's own lines.
void stats_hitch_hook(stats::HitchPhase phase, stats::GuestHitch &g)
{
    switch (phase) {
    case stats::HitchPhase::kWindow: {
        const rt::FrameThreadTimes t = rt::frame_thread_times();
        g.frame_blocked_ms = t.blocked_ms;
        g.frame_ready_ms = t.ready_ms;
        g.frame_host_ms = t.host_ms;
        g.heartbeat_us = rt::last_heartbeat_us();
        g.famine = d2rt::dsound::famine_count();
        break;
    }
    case stats::HitchPhase::kAfterHitchLine: {
        // The profiler run's sound clipping row (issue #117): ds_emul's mix
        // and limiter counters for the window.
        char son[640];
        if (d2rt::dsound::diag_line(son, sizeof son) > 0)
            g.lines.push_back(std::string("[rt] ") + son +
                              (d2rt::dsound::limiter_on() ? " (limiter on)" : " (limiter off)"));
        break;
    }
    case stats::HitchPhase::kDepthTags:
        // The depth tags' work on the game's thread in the window (counts
        // read as they are, not exact).
        game::depth_tags_stats(g.depth_worlds, g.depth_calls, g.depth_runs);
        break;
    case stats::HitchPhase::kFrameLock:
        g.clock_ahead_us = rt::guest_clock_ahead_us();
        break;
    case stats::HitchPhase::kAfterLockLine: {
        char line[256];
        for (const std::string &l : game::aot_lines()) {   // the AOT spike's bench (issue #113)
            char aot[360];
            std::snprintf(aot, sizeof aot, "[rt] %s", l.c_str());
            g.lines.push_back(aot);
        }
        // The native sprite decoder (issue #83): the window's groups by who decoded them.
        static game::DccStats dcc_mark;
        const game::DccStats d = game::dcc_stats();
        std::snprintf(line, sizeof line,
                      "[rt] dcc: %s; groups native %u (on the frame thread %u, the worker full %u), on the worker %u, "
                      "the game's %u (refused %u); native %u ms",
                      game::dcc_mode() == game::DccMode::Off ? "off" : "on", d.native - dcc_mark.native,
                      d.on_frame - dcc_mark.on_frame, d.worker_busy - dcc_mark.worker_busy,
                      d.offloaded - dcc_mark.offloaded, d.game - dcc_mark.game, d.refused - dcc_mark.refused,
                      (unsigned)((d.native_us - dcc_mark.native_us) / 1000));
        dcc_mark = d;
        g.lines.push_back(line);
        // The game thread's reads by file (issue #89).
        for (const std::string &l : game::frame_reads_lines())
            g.lines.push_back(l);
        for (const std::string &l : game::tiles_ahead_lines())
            g.lines.push_back(l);
        for (const std::string &l : game::sprites_ahead_lines())
            g.lines.push_back(l);
        for (const std::string &l : game::dcc_frame_lines())
            g.lines.push_back(l);
        for (const std::string &l : game::draw_miss_lines())
            g.lines.push_back(l);
        for (const std::string &l : game::monster_pace_lines())
            g.lines.push_back(l);
        for (const std::string &l : game::player_modes_lines())
            g.lines.push_back(l);
        for (const std::string &l : game::gold_pickup_lines())
            g.lines.push_back(l);
        for (const std::string &l : game::item_pick_lines())
            g.lines.push_back(l);
        for (const std::string &l : plugy::stash_lines())
            g.lines.push_back(l);
        for (const std::string &l : game::sprite_headers_lines())
            g.lines.push_back(l);
        for (const std::string &l : game::sound_defer_lines())
            g.lines.push_back(l);
        break;
    }
    }
}

void setup_stats()
{
    stats::Shell shell;
    shell.screen = &g_ss;
    shell.prof_on = &g_prof_on;
    shell.autoplay_on = &g_autoplay_on;
    shell.heap_room = &g_heap_room;
    shell.heap_room_low = &g_heap_room_low;
    shell.heap_refused = &g_heap_refused;
    shell.heap_refused_first = &g_heap_refused_first;
    stats::Hooks h;
    h.memory_lines = stats_memory_lines;
    h.cache_lines = stats_cache_lines;
    h.hitch = stats_hitch_hook;
    stats::setup(shell, h);
}

// ---- the session's hooks (src/app/ctr_session.h) --------------------------------------
//
// The session (ctr_session.cpp) is the same for both cores; what it does on
// the guest's account stays here and reaches the unit as these hooks, set
// once in setup_session (called from main before session::start_log()).

void trace_writes_service();   // below: the profiler's service part

void setup_session()
{
    session::Shell shell;
    shell.screen = &g_ss;
    shell.screen50_want = &g_screen50_want;
    shell.log_dir = kLogDir;
    shell.trace_path = kTracePath;
    shell.file_trace_path = kFileTracePath;
    shell.frame_trace_path = kFrameTracePath;
    shell.romfs_game_dir = kRomfsGameDir;
    session::Hooks h;
    h.bot_port_log = [](const char *line) { game::bot_port_log(line); };   // issue #189
    h.crash_report = [](const uint32_t r[16], uint32_t far) {
        rt::crash_report(r, far, [](const char *s) { session::logline(s); });
    };
    h.net_sockets_open = [] { return rt::net_sockets_open(); };
    h.trace_writes_service = [] { trace_writes_service(); };
    session::setup(shell, h);
}

// The OPTIONS page's bot port row (port_options.h, kPortBotPort): the port listens while the row is
// on, and the row's note says where. Nobody is asked who they are: for a test's run on a network
// that is one's own, and off again at the game's next start.
void bot_port_follow(bool want)
{
    static bool on = false, tried = false;
    if (want == on && (want || !tried))
        return;
    if (!want) {
        game::bot_port_stop();
        g_ss.set_port_note(game::kPortBotPort, "");
        on = tried = false;
        return;
    }
    if (tried)
        return;
    tried = true;
    game::bot_port_set_thread_start([](void (*main)()) {
        static void (*entry)() = nullptr;
        entry = main;
        s32 prio = 0x30;
        svcGetThreadPriority(&prio, CUR_THREAD_HANDLE);
        for (int core : {2, 1})
            if (threadCreate([](void *) { entry(); }, nullptr, 32 * 1024, prio + 2, core, true))
                return true;
        return false;
    });
    const uint16_t port = (uint16_t)(settings::knobs().bot_port ? settings::knobs().bot_port : 4777);
    if (tls::console_sockets_acquire() || !game::bot_port_listen(port)) {
        session::logline("bot port: not listening (the socket service, or the port)");
        g_ss.set_port_note(game::kPortBotPort, "no network: not listening");
        return;
    }
    on = true;
    const u32 ip = (u32)gethostid();
    char note[40];
    std::snprintf(note, sizeof note, "listening: %u.%u.%u.%u:%u", (unsigned)(ip & 255), (unsigned)(ip >> 8 & 255),
                  (unsigned)(ip >> 16 & 255), (unsigned)(ip >> 24), (unsigned)port);
    g_ss.set_port_note(game::kPortBotPort, note);
    session::logline((std::string("bot port: ") + note + " (the OPTIONS page's row; this session only)").c_str());
}

bool read_file(const std::string &path, std::vector<uint8_t> &out)
{
    FILE *f = std::fopen(path.c_str(), "rb");
    if (!f)
        return false;
    std::fseek(f, 0, SEEK_END);
    const long n = std::ftell(f);
    std::fseek(f, 0, SEEK_SET);
    out.resize(n > 0 ? (size_t)n : 0);
    const bool ok = !out.empty() && std::fread(out.data(), 1, out.size(), f) == out.size();
    std::fclose(f);
    return ok;
}

// The SD card's cost model, for sizing the game-file read cache
// (rt_shims_files.cpp): reads of each size at scattered offsets of an MPQ,
// as the game reads them. Time per read = per-call overhead + size /
// bandwidth; two sizes give both. A profiler run's option: about a second
// of the game stopped while it reads.
void sd_benchmark(const std::string &path)
{
    const int fd = ::open(path.c_str(), O_RDONLY);
    struct stat st;
    if (fd < 0 || ::fstat(fd, &st) != 0 || st.st_size < (1 << 20)) {
        bottom::status("sd bench: cannot open %s", path.c_str());
        if (fd >= 0)
            ::close(fd);
        return;
    }
    std::vector<uint8_t> buf(64 * 1024);
    uint32_t seed = 0x2545F491;
    for (uint32_t size : {512u, 2048u, 4096u, 8192u, 16384u, 32768u, 65536u}) {
        constexpr int kReads = 24;
        uint64_t ticks = 0;
        for (int i = 0; i < kReads; i++) {
            seed = seed * 1664525u + 1013904223u;
            const off_t at = (off_t)((seed % (uint32_t)(st.st_size - 65536)) & ~511u);
            const uint64_t t0 = svcGetSystemTick();
            ::lseek(fd, at, SEEK_SET);
            if (::read(fd, buf.data(), size) != (ssize_t)size)
                bottom::status("sd bench: short read at %ld", (long)at);
            ticks += svcGetSystemTick() - t0;
        }
        const double ms = ticks / (SYSCLOCK_ARM11 / 1000.0) / kReads;
        bottom::status("sd bench: %5u B: %6.3f ms/read, %5.0f KiB/s", (unsigned)size, ms, size / 1024.0 / (ms / 1000.0));
    }
    ::close(fd);
}


// The file-read trace's file, and its buffer: the game reads in small
// pieces, and the SD card wants few large writes. A second run in the same
// session goes on in the same file.
FILE *g_files_trace = nullptr;
char *g_files_trace_buf = nullptr;
bool g_files_traced = false;

bool file_trace_start()
{
    constexpr size_t kBuffer = 32 * 1024;
    g_files_trace_buf = (char *)std::malloc(kBuffer);
    g_files_trace = g_files_trace_buf ? (g_files_traced ? session::open_at_end(kFileTracePath, false) : std::fopen(kFileTracePath, "w")) : nullptr;
    if (!g_files_trace) {
        std::free(g_files_trace_buf);
        g_files_trace_buf = nullptr;
        return false;
    }
    // The buffer is the writer's ring (ctr_writer.h), or stdio's without it.
    if (FILE *w = app::writer_wrap(g_files_trace, g_files_trace_buf, kBuffer, "files.trc"))
        g_files_trace = w;
    else
        std::setvbuf(g_files_trace, g_files_trace_buf, _IOFBF, kBuffer);
    g_files_traced = true;
    rt::set_file_trace(g_files_trace);
    return true;
}

void file_trace_stop()
{
    if (!g_files_trace)
        return;
    rt::set_file_trace(nullptr);
    std::fclose(g_files_trace);
    std::free(g_files_trace_buf);
    g_files_trace = nullptr;
    g_files_trace_buf = nullptr;
}

// The frame trace (game/frame_trace.h): a line per frame, from present().
// ~25 lines of ~50 bytes a second: 1.2 KiB/s through the writer.
FILE *g_frame_trace = nullptr;
char *g_frame_trace_buf = nullptr;
bool g_frames_traced = false;   // a second run this session appends

// The frame trace's stall column (rt::stall_probe): a thread on the second
// core looks every 20 ms whether the frame thread has gone 150 ms without a
// present, and if so samples where it is; nothing on the game's core.
Thread g_stall_thread = nullptr;
volatile bool g_stall_stop = false;

void stall_main(void *)
{
    while (!g_stall_stop) {
        svcSleepThread(20000000);
        rt::stall_probe((uint64_t)settings::knobs().stall_ms * 1000);
    }
}

void start_stall_watch()
{
    if (g_stall_thread)
        return;
    g_stall_stop = false;
    s32 prio = 0x30;
    svcGetThreadPriority(&prio, CUR_THREAD_HANDLE);
    g_stall_thread = threadCreate(stall_main, nullptr, 4 * 1024, prio - 3, present::render_core() >= 0 ? present::render_core() : 2, false);
}

void stop_stall_watch()
{
    if (!g_stall_thread)
        return;
    g_stall_stop = true;
    threadJoin(g_stall_thread, U64_MAX);
    threadFree(g_stall_thread);
    g_stall_thread = nullptr;
}

bool frame_trace_file_start()
{
    constexpr size_t kBuffer = 16 * 1024;
    g_frame_trace_buf = (char *)std::malloc(kBuffer);
    g_frame_trace = g_frame_trace_buf ? (g_frames_traced ? session::open_at_end(kFrameTracePath, false)
                                                         : std::fopen(kFrameTracePath, "w"))
                                      : nullptr;
    if (!g_frame_trace) {
        std::free(g_frame_trace_buf);
        g_frame_trace_buf = nullptr;
        return false;
    }
    if (FILE *w = app::writer_wrap(g_frame_trace, g_frame_trace_buf, kBuffer, "frames.trc"))
        g_frame_trace = w;
    else
        std::setvbuf(g_frame_trace, g_frame_trace_buf, _IOFBF, kBuffer);
    g_frames_traced = true;
    start_stall_watch();   // the trace's stall column
    game::frame_trace_start(g_frame_trace);
    game::frame_trace_note(core2_draw() ? "floor queue: on" : "floor queue: off");
    game::note_game_state_again();
    return true;
}

void frame_trace_file_stop()
{
    if (!g_frame_trace)
        return;
    game::frame_trace_stop();
    stop_stall_watch();
    std::fclose(g_frame_trace);
    std::free(g_frame_trace_buf);
    g_frame_trace = nullptr;
    g_frame_trace_buf = nullptr;
}

// How game.log and the traces reach the SD card (issue #66: a crash in
// game lost the last minutes of both), as the checklist's last row says:
// the writer's mode (ctr_writer.h), and the traces' own records each at
// once into it for "at once". From the service call (every 50 ms, loads
// included) on the game's thread. A change applies at once and is logged as
//   profiler run: trace writes <buffered|second|now>
// (the first only if not buffered; the line keeps its old name, which the
// reports read).
game::TraceWrites g_trace_writes = game::TraceWrites::Buffered;

void trace_writes_service()
{
    const game::TraceWrites m = g_ss.trace_writes();
    if (m != g_trace_writes) {
        g_trace_writes = m;
        const bool each = m == game::TraceWrites::AtOnce;
        rt::set_file_trace_each(each);
        game::sprite_trace_each(each);
        app::writer_set_mode(each                                      ? app::WriterMode::AtOnce
                             : m == game::TraceWrites::EverySecond ? app::WriterMode::EverySecond
                                                                   : app::WriterMode::Batched);
        char line[64];
        std::snprintf(line, sizeof line, "%strace writes %s", game::kProfilerRunLine, game::trace_writes_info(m).name);
        session::logline(line);
    }
    // Every second: what the traces' own buffers hold, into the writer's
    // rings (it then writes them out by its own second).
    if (m != game::TraceWrites::EverySecond || *session::storage_closed_flag())   // the HOME menu has the SD card
        return;
    static uint64_t written_us = 0;
    const uint64_t now = host_us();
    if (now - written_us < 1000000)
        return;
    written_us = now;
    if (g_files_trace)
        std::fflush(g_files_trace);
    game::sprite_trace_flush();
}

// The profiler run's options (profiler.h) to `want`: those no longer
// wanted stopped, the new ones started. An option that does not start is
// left out of the run, and said so.
void profiler_switch(uint32_t want)
{
    const uint32_t stop = g_prof_on & ~want, start = want & ~g_prof_on;
    if (stop & game::kProfSprites)
        game::sprite_trace_stop();
    if (stop & game::kProfGuest) {
        rt::set_profiling(false);
        stop_sampler();
    }
    if (stop & game::kProfFiles)
        file_trace_stop();
    if (stop & game::kProfFrames)
        frame_trace_file_stop();
    if (stop & game::kProfSound)
        d2rt::dsound::set_diag(false);
    if (stop & game::kProfControls)
        game::controls_trace() = settings::knobs().aim_trace;   // (aimtrace=1 in settings.txt keeps it on)
    g_prof_on &= ~stop;
    uint32_t refused = 0;
    if ((start & game::kProfSprites) && !game::sprite_trace_start(kTracePath))
        refused |= game::kProfSprites;
    if (start & game::kProfGuest) {
        if (rt::set_profiling(true))
            start_sampler();
        else
            refused |= game::kProfGuest;
    }
    if ((start & game::kProfFiles) && !file_trace_start())
        refused |= game::kProfFiles;
    if ((start & game::kProfFrames) && !frame_trace_file_start())
        refused |= game::kProfFrames;
    if (start & game::kProfSdBench)
        sd_benchmark(g_bench_path);   // once, as the run starts
    if (start & game::kProfControls)   // issue #208: the "aim:", "walk:" and "menu:" lines
        game::controls_trace() = true;
    if (start & game::kProfSound)   // issue #117: the "sondiag" line each 10 s window, from the next one
        d2rt::dsound::set_diag(true);
    if (refused)
        bottom::status("profiler run: could not start %s", game::profile_names(refused).c_str());
    g_prof_refused |= refused;
    g_prof_on |= start & ~refused;
    g_prof_used |= start & ~refused;
    char line[96];
    std::snprintf(line, sizeof line, "%s%s%s", game::kProfilerRunLine, g_prof_on ? "start " : "stop",
                  game::profile_names(g_prof_on).c_str());
    session::logline(line);
}

// The profiler run, at the heartbeat: on and off as INFO's checklist says;
// the sprite trace's beat, with the cache and the pool.
void profiler_heartbeat(const rt::MemoryReport &m, const game::SpriteCacheStats &sc)
{
    if (!g_ss.profiling())
        g_prof_refused = 0;
    const uint32_t want = g_ss.profiling() ? g_ss.profile_choice() & ~g_prof_refused : 0;
    if (want != g_prof_on)
        profiler_switch(want);
    if (g_prof_on & game::kProfSprites)
        game::sprite_trace_beat({sc.limit, sc.used, sc.sprites, m.free, m.spare_used ? 1u : 0u, m.largest_free,
                                 game::sprite_cache_taken(), (uint32_t)game::dcc_cells_decoded(),
                                 present::total_frames()});
}


}  // namespace

// abort() (linked with --wrap=abort, issue #66). newlib's ends the app
// through _exit, and libctru's exit frees the heaps while the app's other
// threads still run on stacks in them: they fault on the unmapped pages, and
// the console went down in the kernel (3DS-D2-11, where the JIT's ARMv6
// bit-field check aborted on the game's arrival in Act II). Logged with its
// caller instead, then the app stops at once: Luma3DS dumps the thread that
// aborted, the heaps still mapped.
extern "C" __attribute__((noreturn)) void __wrap_abort(void)
{
    char s[80];
    std::snprintf(s, sizeof s, "FATAL: abort() called from %08lx", (unsigned long)__builtin_return_address(0));
    app::writer_crash();
    session::logline(s);
    svcBreak(USERBREAK_PANIC);
    for (;;) {
    }
}

// The guest arena is carved out of the heap, 16 MiB-aligned, and the host
// keeps the rest: the jump tables not in linear memory, the JIT's metadata
// and the runtime (JIT code is in its pool). The largest layout that the
// heap and the linear memory set aside for jump tables allow.
// The AOT build with its code off the hot list compiled for size (issue
// #153) has 6 MiB more than the 95 MiB heap window can take: the heap is at
// the window, and the rest (3.3 MiB) is linear memory, which Box86's jump
// tables aren't there to use. True when it is so.
static bool aot_linear_spare() { return g_heap_setup.linear_spare >= (3u << 20); }
// Linear memory first, the heap when it has none: for what the AOT build
// keeps out of the heap (reserve_arena).
static void *linear_first(size_t n)
{
    if (void *p = linearMemAlign(n, 8))
        return p;
    return memalign(8, n);
}
static void linear_first_free(void *p)
{
    const u32 a = (u32)p;
    if (a >= __ctru_linear_heap && a - __ctru_linear_heap < __ctru_linear_heap_size)
        linearFree(p);
    else
        free(p);
}
static const rt::Layout *reserve_arena()
{
    // A build with CpuAot (issue #138): no jump tables, no JIT records and no
    // alignment the backend asks for, so the arena is the heap less what the
    // host itself uses, whatever the heap's size (the compiled code is in the
    // executable, and the heap is the smaller for it: 93 MiB in Azahar).
    // kAotHostHeap: the host used 8.3 MiB at most outside the arena in
    // Azahar's town-walk (the cinematics; 7.3 in town), and Box86's builds
    // run with 4 MiB of room. The map is kCtrGameLayoutN3's with the pool's
    // end moved.
    constexpr u32 kAotHostHeap = 12u << 20;
    // With linear memory to spare (aot_linear_spare), the threads' host
    // stacks are there (128 KiB each), out of the heap.
    if (aot_linear_spare())
        d2rt::cpu_aot_set_stack_alloc(linear_first, linear_first_free);
    static rt::Layout aot = rt::kCtrGameLayoutN3;
    const u32 span = __ctru_heap_size > kAotHostHeap ? (__ctru_heap_size - kAotHostHeap) & ~0xFFFFFu : 0;
    // Issue #219: on a 64 KiB boundary, not a page's, so the arena comes out at
    // the same address on every launch of the same build. What runs before the
    // reservation (the log's first lines, the screens, and on a card that held
    // an unclosed session the moving of its logs aside) takes a different
    // number of pages each time, and a page's alignment let that move the
    // arena with it. newlib hands the alignment slack back to the heap, so the
    // boundary costs no heap, but memalign needs span + 64 KiB of contiguous
    // heap while it runs.
    if (span >= rt::kCtrGameLayout.span && (g_arena = memalign(0x10000, span))) {
        aot.name = "ctr-game-aot";
        aot.span = span;
        aot.va_size = span - aot.va_base;
        g_arena_block = g_arena;
        g_arena_size = span;
        return &aot;
    }
    const bool full = __ctru_heap_size >= (95u << 20);
    // The larger arena only with 3 MiB of jump tables in linear memory. The
    // console set 1,792 KiB aside, so it has always run ctr-game-n3-heap;
    // the JIT pool's cut to 14 MiB (issue #89) gives it 2,816 KiB, and that
    // MiB is for the host's heap, whose last MiB the JIT's records reached
    // with the tile prefetch (3DS-D2-1C), not for 2 MiB more arena.
    const rt::Layout *const candidates[] = {
        full && g_heap_setup.linear_spare >= (3u << 20) ? &rt::kCtrGameLayoutN3 : nullptr,
        full ? &rt::kCtrGameLayoutN3Heap : nullptr,   // the console's full heap
        __ctru_heap_size >= (87u << 20) ? &rt::kCtrGameLayout : nullptr,
    };
    for (const rt::Layout *L : candidates) {
        if (L && (g_arena = memalign(16u << 20, L->span))) {
            g_arena_block = g_arena;
            g_arena_size = L->span;
            return L;
        }
    }
    return nullptr;
}

// After rt::run_exe returns nothing touches the guest arena again (the I/O
// and render threads are joined, the second screen is off), and it is plain
// read-write heap. Without it the heap is nearly full at the game's end, too
// full for the 1 MiB socket buffer a report needs (issue #30).
static void give_back_arena()
{
    std::free(g_arena);
    g_arena = nullptr;
    g_arena_size = 0;
}

int main()
{
    osSetSpeedupEnable(true);   // New 3DS: 804 MHz and the L2 cache
    mkdir("sdmc:/3ds", 0777);
    mkdir(kRoot, 0777);
    mkdir(kSaveDir, 0777);
    mkdir(kLogDir, 0777);
    // The session's units, wired before the log is opened (issue #206).
    setup_session();
    bottom::setup({&g_ss, &g_osk});
    // Issue #219: the log is opened before the arena is reserved, and its
    // first lines are on the card at once (the writer thread starts later;
    // until then a line goes straight to the card), so that a launch which
    // reaches the app's own code always leaves them.
    const session::StartLines start = session::start_log();
    const std::string kept = start.kept;
    const std::string starting = start.starting;
    // The screens, and the same line on the bottom screen, before the arena
    // is reserved (issue #219): a player sees the app is alive. The whole
    // line, not screen_message's 39 columns, so that ": starting" is seen.
    gfxInit(GSP_RGB565_OES, GSP_RGB565_OES, false);
    consoleInit(GFX_BOTTOM, bottom::log_console());   // all 40 x 30 of it: text from the top, scrolling once full
    consoleSelect(bottom::log_console());
    g_ss.set_keyboard(&g_osk);
    g_autoplay.set_bottom(&g_ss);
    std::printf("%s\n", starting.c_str());
    gfxFlushBuffers();
    gfxScreenSwapBuffers(GFX_BOTTOM, false);   // Azahar shows a screen only once it is presented
    const rt::Layout *const arena_layout = reserve_arena();   // after the log and the screens (issue #219)
    bottom::status("3ds-d2: Diablo II on the 3DS");
    {
        std::string luma;
        const std::string env = report::environment(luma);
        char line[64];
        std::snprintf(line, sizeof line, "environment: %s%s%s", env.c_str(),
                      luma.empty() ? "" : env == "console" ? ", Luma3DS " : " ", luma.c_str());
        session::logline(line);
    }
    if (!kept.empty())
        bottom::status("The last session did not end normally. Its logs: %s", kept.c_str() + std::strlen(kRoot) + 1);
    bottom::status("heap %u KiB at %08lx, linear %u KiB, app memory %u KiB", (unsigned)(__ctru_heap_size >> 10),
           (unsigned long)__ctru_heap, (unsigned)(__ctru_linear_heap_size >> 10),
           (unsigned)(osGetMemRegionSize(MEMREGION_APPLICATION) >> 10));
    bottom::status("heap setup: budget %u KiB, region free %u KiB, %u tries, last refusal %08lx, jump tables %u KiB linear",
           (unsigned)(g_heap_setup.budget >> 10), (unsigned)(g_heap_setup.region_free >> 10),
           (unsigned)g_heap_setup.tries, (unsigned long)g_heap_setup.last_rc,
           (unsigned)(g_heap_setup.linear_spare >> 10));
    if (arena_layout)
        bottom::status("arena: %s, %u KiB at %08lx", arena_layout->name, (unsigned)(g_arena_size >> 10),
               (unsigned long)(uintptr_t)g_arena);

    // Game files: the CIA's RomFS if it has them, else the SD card.
    std::string game_dir = kGameDir;
    std::vector<uint8_t> exe;
    const bool romfs = R_SUCCEEDED(romfsInit());
    session::set_romfs(romfs);
    if (romfs && read_file(std::string(kRomfsGameDir) + "/Game.exe", exe))
        game_dir = kRomfsGameDir;
    bottom::status("app memory %u KiB, game files: %s",
           (unsigned)(osGetMemRegionSize(MEMREGION_APPLICATION) >> 10), game_dir.c_str());
    // Reports not answered yet (the last session's crash, or one kept for
    // later), before the game takes the memory.
    if (!session::offer_pending_reports(game_dir)) {
        session::close_log();
        gfxExit();
        return 0;
    }
    note_archives(game_dir);
    if (exe.empty() && !read_file(game_dir + "/Game.exe", exe)) {
        bottom::status("Game.exe not found in %s.", kGameDir);
        bottom::status("Copy Game.exe (1.14d) and the .mpq files there.");
        session::close_log();
        session::wait_for_start();
        gfxExit();
        return 1;
    }
    // Only 1.14d's Game.exe runs here (issue #77): any other is refused
    // before it starts, with what to do. The session ends in order
    // (close_log), so no crash report is made of it.
    const game::GameExe exe_check = game::check_game_exe(exe.data(), exe.size());
    if (exe_check.kind != game::GameExe::kOk) {
        if (exe_check.kind == game::GameExe::kNotPe)
            bottom::status("Game.exe (%u bytes) is not a Windows program.", (unsigned)exe.size());
        else if (exe_check.kind == game::GameExe::kBeforeV114)
            bottom::status("Game.exe (%u bytes, entry %08lx) is from a Diablo II before 1.14.", (unsigned)exe.size(),
                   (unsigned long)exe_check.entry);
        else
            bottom::status("Game.exe (%u bytes, entry %08lx) is not Diablo II 1.14d.", (unsigned)exe.size(),
                   (unsigned long)exe_check.entry);
        bottom::status("3ds-d2 runs only the 1.14d Game.exe (3.6 MB).");
        bottom::status("Patch Diablo II to 1.14d (the installers give 1.14c),");
        bottom::status("then copy its Game.exe and patch_d2.mpq to %s.", kGameDir);
        session::close_log();
        session::wait_for_start();
        gfxExit();
        return 1;
    }
    bottom::status("Game.exe: %u bytes. Starting...", (unsigned)exe.size());
    g_bench_path = game_dir + "/d2data.mpq";

    setup_settings();
    settings::load();
    // PlugY's options that change a table as the game reads it are asked for before the game starts.
    plugy::set_extras(plugy::extras_of(g_ss.play_options(), g_ss.play_numbers().v));
    // The big stash is read here once and changes the stash's size for the whole run: a console with it
    // and one without do not agree about a character's stash, so no network game with it until that is
    // settled between them (issue #178).
    rt::net_refuse((g_ss.play_options() & game::kPlayPlugyBigStash) != 0);
    settings::apply_controls();
    // The game's own walk (CONTROLS' "Game's walk", issue #208): asked from the pad's poll, on the game's thread.
    g_controls.set_walk_to([](int x, int y, bool run) { return g_guest_cpu && game::game_walk_to(*g_guest_cpu, x, y, run); });
    g_controls.set_loot_commands(false);   // ZR + D-pad's "pick up all of a kind": not offered for now (issue #208)
    // A store's tabs and PlugY's stash pages, stepped by ZL and ZR (issue #208).
    g_controls.set_panel_step([](int dir) {
        const game::GameState gs = game::read_game_state();
        if (g_guest_cpu && (gs.ui & (1ull << 0x0C)))
            return game::shop_tab_step(*g_guest_cpu, dir);
        if (g_guest_cpu && (gs.ui & (1ull << 0x14)))
            return game::waypoint_act_step(*g_guest_cpu, dir);   // the waypoints' act tabs
        if ((gs.ui & (1ull << 0x19)) && plugy::stash_view().active) {
            plugy::stash_ask(dir > 0 ? plugy::kSelectNext : plugy::kSelectPrevious);
            return true;
        }
        return false;
    });
    g_ss.set_aim_settings(settings::aim());   // AIM > SETTINGS shows and changes them
    {
        char line[400];
        std::snprintf(line, sizeof line,
                      "pad controls: %s; aim: %s; A %s %d degrees %d subtiles, B %s %d degrees %d subtiles; near %d subtiles; "
                      "flick %d degrees, %d ms, light %d%%, strong %d%%; objects %s, loot %s, gold first "
                      "%s; lost %d ms, forget %d ms, height %d px, confirm %d frames; a panel on one side: the stick "
                      "held %d ms walks (panel_walk_ms, 0: never)",
                      settings::aim().pad ? "on" : "off", settings::aim().enabled ? "on" : "off", game::aim_mode_name(settings::aim().a.mode),
                      settings::aim().a.cone_degrees, settings::aim().a.range_subtiles,
                      game::aim_mode_name(settings::aim().b.mode), settings::aim().b.cone_degrees,
                      settings::aim().b.range_subtiles, settings::aim().near_subtiles,
                      settings::aim().flick_cone_degrees, settings::aim().flick_ms, settings::aim().flick_light_percent,
                      settings::aim().flick_strong_percent, settings::aim().objects ? "on" : "off",
                      settings::aim().loot ? "on" : "off", settings::aim().gold_first ? "on" : "off",
                      settings::aim().lost_ms, settings::aim().forget_ms, settings::aim().height_px,
                      settings::aim().confirm_polls, settings::aim().panel_walk_ms);
        session::logline(line);   // game.log: what the auto-target runs with (settings.txt)
    }
    {
        std::vector<uint8_t> script;
        if (read_file(std::string(kRoot) + "/autoplay.txt", script)) {
            g_autoplay.load(std::string(script.begin(), script.end()));
            g_autoplay_on = true;
            bottom::status("autoplay.txt loaded (any input stops it)");
        }
    }

    rt::RunOptions opt;
    if (!arena_layout) {
        bottom::status("Only %u KiB of heap: the game needs at least 87 MiB.", (unsigned)(__ctru_heap_size >> 10));
        session::close_log();
        session::wait_for_start();
        gfxExit();
        return 1;
    }
    opt.layout = arena_layout;
    opt.data_root = game_dir;
    opt.write_root = kSaveDir;
    opt.exe_name = "Game.exe";
    opt.command_line = "game.exe -w";
    opt.cpuid_edx = rt::kCpuidNoSimd;
    opt.total_phys_mb = 64;   // the game's own 24 MiB sprite-cache floor
    opt.pool_spare = game::kCtrPoolSpare;
    opt.pool_large = game::kCtrPoolLarge;
    // The 178 MB layout (issue #187): what the heap's window could not take came as linear memory
    // (the linear heap, 60 MiB of it in place of 2). All but 10 MiB of what is free goes to the guest,
    // beyond its arena, for the sprites' frames: the tile store and the read cache take 3.5 MiB of the
    // rest after this, and with 6 MiB kept 2.6 MiB was left in play (Azahar). `beyondmb=0` in
    // settings.txt: none of it (to compare).
    if (settings::knobs().beyond_mb && linearSpaceFree() > (26u << 20)) {
        uint32_t want = ((uint32_t)linearSpaceFree() - (10u << 20)) & ~0xFFFFFu;
        if (settings::knobs().beyond_mb != ~0u && want > settings::knobs().beyond_mb << 20)
            want = settings::knobs().beyond_mb << 20;
        if (void *p = linearMemAlign(want, 0x10000)) {
            opt.ext_host = p;
            opt.ext_size = want;
            bottom::status("memory beyond the arena: %u KiB of linear memory (%u KiB left)", (unsigned)(want >> 10),
                   (unsigned)(linearSpaceFree() >> 10));
        }
    }
    opt.background_quantum = settings::knobs().background_quantum;
    opt.background_slice_us = settings::knobs().background_slice_us;
    if (settings::knobs().background_quantum != settings::kBackgroundQuantum ||
        settings::knobs().background_slice_us != settings::kBackgroundSliceUs)
        bottom::status("background threads' slice: %u instructions, %u us (settings.txt)", (unsigned)settings::knobs().background_quantum,
               (unsigned)settings::knobs().background_slice_us);
    // Cheaper video defaults than a PC's (the game's Options menu still
    // changes them): 640x480 in game (36% fewer pixels to draw, and exactly
    // 2:1 down to the 240-line screen), low lighting, no blended shadows, no
    // perspective.
    opt.registry_dwords = {{"Resolution", 0}, {"Light Quality", 0}, {"Blended Shadows", 0}, {"Perspective", 0}};
    opt.real_clock = true;
    opt.sleep_ms = [](uint32_t ms) { svcSleepThread((s64)ms * 1000000); };
    opt.heartbeat_ms = 10000;
    opt.heartbeat = [] {
        // A request served from the spare had no other piece of the pool
        // left: the cache goes down to its minimum, once per new take. What
        // stays in the spare after it does not hold the cache there.
        const uint64_t t0 = rt::now_us();
        static const uint64_t first = t0;
        if (settings::knobs().stop_test_s && t0 - first >= (uint64_t)settings::knobs().stop_test_s * 1000000u) {
            settings::knobs().stop_test_s = 0;
            d2rt::cpu_aot_stop_test();
        }
        const rt::MemoryReport m = rt::memory_report();
        static uint32_t spare_takes_seen = 0;
        const bool spare_taken = m.spare_takes != spare_takes_seen;
        spare_takes_seen = m.spare_takes;
        if (m.spare_used || m.free < game::kCtrPoolRelease)
            game::request_pool_release();
        const game::SpriteCacheWindow w = game::sprite_cache_window(*g_guest_cpu);
        game::govern_sprite_cache(*g_guest_cpu, m.free, spare_taken, w.evicted, game::kCtrPoolReserve,
                                  game::kCtrSpriteCacheMin);
        const uint64_t t1 = rt::now_us();
        g_sprite_window = w;
        stats::hitch_window(w.inserted, w.evicted);   // before the sprite cache line, the window's last (tools/session_report.py)
        const game::SpriteCacheStats sc = game::sprite_cache_stats(*g_guest_cpu);
        char line[208], frames[192];
        static uint32_t storm_mark[2] = {};
        uint32_t storm[2];
        game::storm_direct_counts(storm[0], storm[1]);
        const uint32_t sound_first = game::storm_sound_reads();
        if (storm[0] != storm_mark[0] || storm[1] != storm_mark[1] || sound_first) {
            std::snprintf(line, sizeof line, "[rt] storm reads: %u read by their caller, %u queued (the read thread reading); %u of sounds queued to be taken next",
                          (unsigned)(storm[0] - storm_mark[0]), (unsigned)(storm[1] - storm_mark[1]), (unsigned)sound_first);
            session::logline_held(line);
            storm_mark[0] = storm[0];
            storm_mark[1] = storm[1];
        }
        if (game::sprite_frames_line(frames, sizeof frames)) {
            std::snprintf(line, sizeof line, "[rt] %s", frames);
            session::logline_held(line);
        }
        std::snprintf(line, sizeof line, "[rt] sprite cache %u/%u KiB, %u sprites, in %u, out %u, decoded %u in %u ms",
                      sc.used >> 10, sc.limit >> 10, sc.sprites, w.inserted, w.evicted, w.decodes, w.decode_ms);
        session::logline_held(line);
        const uint64_t t2 = rt::now_us();
        profiler_heartbeat(m, sc);
        const uint64_t t3 = rt::now_us();
        stats::heartbeat_end(t0, t1, t2, t3);   // the system line, the flush, the steps and the writer's lines
    };
    // Sound through ds_emul into the DSP (ctr_audio.cpp), mixed on another core.
    setenv("WX86_SON", "vita", 1);   // ds_emul's name for the console's realtime sink
    opt.audio = true;
    // Native floor, wall and sprite blitters in place of their translations,
    // and the native cinematics player.
    // Memory (issue #15): a smaller sprite cache, the game's fatal exit
    // ending the run at once, and the cache's fill after each heartbeat;
    // the pool systems' empty blocks given back when the pool runs short,
    // and their blocks 128 KiB instead of 512 KiB; the sprites' frames in
    // blocks of their own, in finer classes (issue #44).
    opt.install_native = [](d2rt::Cpu &c) {
        g_guest_cpu = &c;
        // With the sprites' frames in memory beyond the arena (issue #187), the cache is as large as
        // that memory less 10 MiB for what its blocks waste, 40 MiB at the most: with 4 MiB allowed and
        // the cache full at 40 MiB, the blocks held 45 to 47 MiB of the 47.9 there (13 to 15% over the
        // sprites in them) and three groups in an hour found no block (the console, session 13b55f5f).
        const uint32_t beyond = rt::ext_size();
        const uint32_t floor = !beyond ? game::kCtrSpriteCacheFloor
                                       : std::min<uint32_t>(beyond > (26u << 20) ? beyond - (10u << 20) : game::kCtrSpriteCacheFloor, 40u << 20);
        game::set_sprite_cache_floor(c, settings::knobs().sprite_mb ? settings::knobs().sprite_mb << 20 : floor);
        if (beyond)
            rt::logf("sprite cache: %u KiB, with %u KiB beyond the arena for its frames", floor >> 10, beyond >> 10);
        // And the pool, without the frames, has room for more of the game's sounds than its 5 MiB.
        if (beyond && !game::sound_limit_is_set()) {
            game::set_sound_limit_test(10u << 20);
            rt::logf("sound memory: 10240 KiB, with the sprites' frames beyond the arena");
        }
        game::install_sprite_cache_counter(c);
        game::install_sprite_decode_timer(c);
        game::install_sprite_trace(c);
        game::install_dcc_native(c, native_dcc() ? game::DccMode::Offload : game::DccMode::Off);
        game::set_storm_sound_first(settings::knobs().sound_first);
        game::install_storm_read_priority(c);
        if (settings::knobs().storm_direct)
            game::install_storm_direct_reads(c);
        game::install_frame_reads(c);
        game::install_sound_defer(c, settings::knobs().sound_defer);
        game::install_monster_pace(c, settings::knobs().monster_pace);
        game::set_class_ahead(settings::knobs().class_ahead);
        game::install_draw_miss(c, settings::knobs().draw_miss);
        game::install_bot_packets(c);   // issue #189: what the client receives, for the bot port's controller
        game::install_sprite_headers(c, kSpriteHeaders, g_archives_sig, settings::knobs().sprite_headers);
        game::install_player_modes(c, settings::knobs().player_modes);
        // PlugY's features (src/plugy, issue #175) are the compiled build's alone. Many of its natives
        // call a long routine of the game's from inside one of the game's calls, and Box86 cuts such a
        // call short where it waits (a page's items read with five missing, a table compiled empty): in
        // the x86 build none of its sites is applied, and the game is as it was without them.
        plugy::install_extras(c);
        plugy::install_world_event(c);
        plugy::install_stash_ui(c);
        plugy::install_panel_ui(c);
        plugy::install_commands(c);
        plugy::install_uber_quest(c);
        plugy::install_stash(c);        // PlugY's stash (issue #175): off until the GAMEPLAY page says
        game::install_gold_pickup(c);   // a gameplay option (play_options.h): off until the GAMEPLAY page says
        game::set_sprites_ahead(settings::knobs().sprites_ahead);
        if (settings::knobs().sprite_keep_kib) {
            void *keep = memalign(64, settings::knobs().sprite_keep_kib << 10);
            rt::set_sprite_keep(keep, settings::knobs().sprite_keep_kib << 10);
            bottom::status("sprite store: %s", keep ? (std::to_string(settings::knobs().sprite_keep_kib) + " KiB of the heap").c_str() : "no memory for it, off");
        } else
            bottom::status("sprite store: off");
        {
            // The AOT build's store: 1.5 MiB of the linear memory to spare,
            // where the console's log had the 1 MiB one full all session
            // with 0.4-1.5 MiB of the nearest rooms' tiles not loaded and
            // the frame thread waiting 4 s of 380 on tiles (3DS-D2-1H).
            // Without the room, 1 MiB of the heap. The read cache has 2 MiB
            // of that memory after it (set_read_cache), and 1 MiB stays
            // free, as the Box86 build has.
            const u32 want = aot_linear_spare() ? 1536u << 10 : 0;
            void *store = want && linearSpaceFree() >= want + (3u << 20) ? linearMemAlign(want, 64) : nullptr;
            const u32 size = store ? want : 1u << 20;
            if (!store)
                store = memalign(64, size);
            rt::set_prefetch_arena(store, store ? size : 0);
            bottom::status("tile store: %u KiB, %s", (unsigned)(store ? size >> 10 : 0), store && size == want ? "linear" : "heap");
            void *slab = store && size == want && linearSpaceFree() >= (3u << 20) ? linearMemAlign(2u << 20, 64) : nullptr;
            rt::set_read_cache(slab ? 32 : 8, slab, slab ? 2u << 20 : 0);
            bottom::status("read cache: %s", slab ? "32 blocks a file, 2048 KiB of them linear" : "8 blocks a file");
        }
        game::set_storm_read_rate(c, settings::knobs().storm_rate_kib << 10);
        {
            std::string detail;
            if (report::environment(detail) != "azahar")
                bottom::status("sd model: off (never on outside an emulator)");
            else if (!settings::knobs().sd_model[0])
                bottom::status("sd model: off (sdmodel=0), the emulator's own reads");
            else {
                rt::set_sd_model(settings::knobs().sd_model[0], settings::knobs().sd_model[1], settings::knobs().sd_model[2]);
                bottom::status("sd model: a read %u us and %u us a KiB, within %u%% (an emulator's run)", (unsigned)settings::knobs().sd_model[0],
                       (unsigned)settings::knobs().sd_model[1], (unsigned)settings::knobs().sd_model[2]);
            }
        }
        game::install_fatal_exit(c);
        game::install_pool_release(c);
        game::set_pool_block_size(c, game::kCtrPoolBlock);
        game::install_sprite_frames(c);
        game::set_floor_queue(present::render_core() == 2 ? 1 : 0);
        game::set_floor_queue_on(core2_draw());
        game::FloorWorker fw;
        fw.start = start_floor_thread;
        fw.wait = [] { LightEvent_Wait(&g_floor_event); };
        fw.wake = [] { LightEvent_Signal(&g_floor_event); };
        game::set_floor_worker(fw);
        game::install_d2_native(c);
        game::install_cinematics(c);
        game::install_automap_capture(c);   // the bottom screen's MAP tab
    };
    opt.video_audio = d2rt::audio::video_sink();
    opt.video_event = [](const char *what) {
        if (std::strcmp(what, "close") == 0)
            g_ss.end_video();   // the tab as it was, with the game's next frame
        char sys[320];
        stats::system_line(sys, sizeof sys, std::strcmp(what, "open") ? " at video close" : " at video open");
        session::logline(sys);
    };
    opt.log = [](const char *s) {
        char line[600];
        std::snprintf(line, sizeof line, "[rt] %s", s);
        // The heartbeat's own lines wait for its end (log_flush).
        if (std::strncmp(s, "t=", 2) == 0 || std::strncmp(s, "prof", 4) == 0)
            session::logline_held(line);
        else
            session::logline(line);
        // Heartbeats: the panel shows those numbers.
        // The sound engine's "[son]" diagnostics (WinVita writes them in
        // French) go to game.log only.
        // So do the per-interval profile lines ("prof...").
        if (std::strncmp(s, "t=", 2) != 0 && std::strncmp(s, "[son]", 5) != 0 && std::strncmp(s, "prof", 4) != 0)
            bottom::screen_message(s);
    };
    opt.present = present::present_frame;
    opt.poll_input = input::poll;
    opt.service = [] {
        session::apt_service();
        stats::report_heap_refusals();
    };
    opt.io_start = start_io_thread;
    opt.io_wait = [] { LightEvent_Wait(&g_io_event); };
    opt.io_wake = [] { LightEvent_Signal(&g_io_event); };
    opt.io_done = [] { LightEvent_Signal(&g_io_done_event); };
    opt.io_idle_wait = [](uint32_t ms) { LightEvent_WaitTimeout(&g_io_done_event, (s64)ms * 1000000); };

    setup_present();
    setup_input();
    setup_stats();
    present::start_render_thread();
    start_writer_thread();
    game::sprite_trace_set_wrap([](FILE *f, char *buf, size_t n) { return app::writer_wrap(f, buf, n, "sprites.trc"); });
    session::install_apt_hook();
    input::start_input_sampler();
#ifdef AOT_SAMPLE_ON
    start_aot_sampler();
#endif
    // The game's sockets are the console's (issue #178; the AOT build's alone). The socket service and its
    // 1 MiB buffer are taken at the first socket the game asks for, which is the TCP/IP menu's: a game
    // played alone pays nothing.
    rt::net_enable(true, settings::knobs().net_trace, [] {
        const int r = tls::console_sockets_acquire();
        if (r)
            session::logline(r == 1 ? "network: no memory for the socket service's buffer" : "network: the socket service did not start");
        return r == 0;
    });
    // The bot port (issue #189): the OPTIONS page's row, on for the session it is turned on in
    // (bot_port_follow, at each change of the rows). botport=<n> in settings.txt, a measurement's
    // line, turns the row on at the start with that port.
    if (settings::knobs().bot_port)
        g_ss.set_port_options(g_ss.port_options() | game::kPortBotPort);
    uds::enable();   // used when GAMEPLAY's "TCP/IP games over local wireless" is on (rt::net_link_wanted)
    rt::net_link_wanted((g_ss.play_options() & game::kPlayWireless) != 0);
    rt::RunResult r = rt::run_exe(std::move(exe), opt);
    uds::shutdown();
    aptSetSleepAllowed(true);   // a network game's hold (net_hold_service), should the game have ended in one
    aptSetHomeAllowed(true);
    input::stop_input_sampler();
    join_io_thread();
    join_floor_thread();
    if (g_prof_on)
        profiler_switch(0);   // a run still on: its traces closed, in time for the report
    session::remove_apt_hook();
    settings::save_now_if_pending();   // the game ended: a change tapped in its last second still saved
    present::stop_render_thread();
    present::screen_hz_set(false);   // the console's own rate, whatever the game's end
    bottom::console_again();   // the game's end shows on the console, as before the second screen
    if (!r.loaded)
        bottom::status("FATAL: %s", r.error.c_str());
    else
        bottom::status("Game ended: exited=%d code=%u %s", r.exited, r.exit_code, r.error.c_str());
    if (rt::stats().alloc_failures)
        bottom::status("Diablo II ran out of memory (%u requests refused, see game.log).", rt::stats().alloc_failures);
    else if (game::fatal_exit_caller())
        bottom::status("Diablo II stopped on an internal error at %08lx.", (unsigned long)game::fatal_exit_caller());
    // A stop of the build without Box86 (issue #139): what it can't run.
    const char *const stopped = d2rt::cpu_aot_stop_text();
    static char stopped_why[240];
    if (stopped) {
        bottom::status("FATAL: the compiled code stopped:");
        bottom::status("%s", stopped);
        std::snprintf(stopped_why, sizeof stopped_why, "the compiled code stopped: %s", stopped);
    }
    // A report (issue #26), now that the game's memory is free: for an
    // error, or because the player asked for one on the INFO tab.
    const char *why = !r.loaded                    ? "the game did not start"
                      : rt::stats().alloc_failures ? "ran out of memory"
                      : stopped                    ? stopped_why
                      : game::fatal_exit_caller()  ? "stopped on an internal error"
                      : g_ss.report_requested()    ? "asked for by the player"
                      : g_prof_used                ? "a profiler run"
                                                   : nullptr;
    // What follows can take a minute or two (a long run's traces copied on
    // the SD card, then read for the report): said on the bottom screen, so
    // that it doesn't look like a hang (issue #96).
    const bool reporting = why && report::enabled();
    if (reporting) {
        bottom::status("Preparing the report. This can take a");
        bottom::status("minute or two; please wait.");
    }
    const uint64_t closing_ms = osGetTime();
    session::close_log();
    give_back_arena();
    if (reporting && !session::offer_session_report(game_dir, why, (uint32_t)(osGetTime() - closing_ms))) {
        gfxExit();   // closing: offered again at the next start
        return 0;
    }
    session::wait_for_start();
    gfxExit();
    return 0;
}
