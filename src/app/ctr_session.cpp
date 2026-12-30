// The app's session: its log and storage, the HOME menu and sleep, the CPU
// exception handler, screenshots, and the session's start and end
// (src/app/ctr_session.h says what this unit is and what stays with the shell).
#include "app/ctr_session.h"

#include "app/ctr_bottom.h"     // the bottom screen (the suspending panel, the console, status)
#include "app/ctr_input.h"      // input::reset_pad_history (back from the HOME menu)
#include "app/ctr_report.h"     // the session's reports (ctr_report.cpp)
#include "app/ctr_screenshot.h" // shot::save (ctr_screenshot.cpp)
#include "app/ctr_settings.h"   // the settings' save (save_when_due, save_now_if_pending)
#include "app/ctr_writer.h"     // the SD card's writer (ctr_writer.h, issue #71)
#include "game/second_screen.h"
#include "runtime/rt_host.h"    // rt::request_exit, rt::suspend_files, rt::resume_files

#include <3ds.h>

#include <atomic>
#include <cstdio>
#include <cstring>
#include <string>
#include <sys/stat.h>
#include <utility>

namespace session {

namespace {

Shell g_shell;
Hooks g_hooks;

// game.log: its lines go to a ring that the writer thread writes to the SD
// card (ctr_writer.h, issue #71). Written from the game's thread, the
// heartbeat's ~11 KiB held the game ~213 ms every 10 s while profiling, and
// one write took 2.4 s (3DS-D2-13). A line is queued at once; the
// heartbeat's lines wake the writer together at its end (log_flush), other
// lines as they come.
FILE *g_log = nullptr;
char g_log_ring[64 << 10];
std::string g_log_path;

// The app's storage while the HOME menu has the system (issue #6: the HOME
// menu stopped itself when it could not open its own extdata while 3ds-d2
// ran; why is not known, so the app keeps nothing open meanwhile): the
// game's files, the log, the RomFS and the SD card's archive are closed on
// the way out and opened again on the way back.
bool g_storage_closed = false;
bool g_romfs = false;          // the CIA's RomFS is mounted

// HOME button and sleep (issue #6): libctru acts on them inside aptMainLoop,
// on this thread. RunOptions::service calls apt_service every 50 ms even while
// the game pumps no messages (loading a level), not only from the pump (poll);
// before, a press during a load waited for the load to end. False: the HOME
// menu's "close", or the system shutting down.
u32 g_apt_thread = 0;   // the thread in aptMainLoop (the game's)
aptHookCookie g_apt_cookie;

// A HOME round trip (issue #27): the press seen here, the suspend hook and
// its parts, the return. Host clock, us; logged as one "home:" line when
// the storage is open again. The suspending panel's own state (panel_up,
// panel) is the bottom screen's (ctr_bottom.cpp).
struct HomeTrip {
    uint64_t seen = 0, hook = 0, hook_exit = 0, restore = 0;
    uint64_t render_wait = 0, storage = 0, reopen = 0;
} g_home;

// A network game (issue #178): while the game has a socket open the console
// neither sleeps nor leaves for the HOME menu. Either would stop this
// console's part of the game for the others (a host's stops everyone's), and
// local wireless does not outlast them at all. A HOME press then is answered
// by a notice on the bottom screen; a closed lid leaves the game running.
bool g_net_hold = false;
std::atomic<bool> g_home_refused{false};

// Screenshots (L+R+Select): the request rides on the next staged frame, and
// the thread that draws it saves it after drawing, so the picture is the one
// on screen. Encoding and writing take a moment, while the screen holds that
// frame (frames arriving meanwhile are skipped, as for any slow draw). The
// result is shown by the game's thread (poll): the console is not thread-safe.
bool g_shot_request = false;
volatile bool g_shot_done = false;
std::string g_shot_msg;

}  // namespace

// An existing file opened to write at its end: without append mode, whose
// every write seeks to the end and asks the FS for the file's size. After a
// HOME suspend game.log reopened with "a" cost 55-90 ms a write instead of
// 10-13 (3DS-D2-14). A file that is gone is created.
FILE *open_at_end(const char *path, bool binary)
{
    FILE *f = std::fopen(path, binary ? "r+b" : "r+");
    if (f && std::fseek(f, 0, SEEK_END) != 0) {
        std::fclose(f);
        f = nullptr;
    }
    return f ? f : std::fopen(path, binary ? "wb" : "w");
}

namespace {

FILE *open_log(bool again)
{
    FILE *f = again ? open_at_end(g_log_path.c_str(), false) : std::fopen(g_log_path.c_str(), "w");
    if (!f)
        return nullptr;
    if (FILE *w = app::writer_wrap(f, g_log_ring, sizeof g_log_ring, "game.log"))
        return w;
    std::setvbuf(f, nullptr, _IOLBF, 0);   // no stream for the writer: a line at a time, as it comes
    return f;
}

void close_storage()
{
    // What is queued goes out now, and nothing more while the archive is
    // closed: the traces keep queueing, game.log is closed below.
    settings::save_now_if_pending();   // the SD card is about to close: a change still waiting goes now
    app::writer_pause(true);
    rt::suspend_files();
    if (FILE *f = g_log) {
        g_log = nullptr;
        std::fclose(f);
    }
    if (g_romfs)
        romfsExit();
    archiveUnmount("sdmc");
    g_storage_closed = true;
}

void open_storage()
{
    g_storage_closed = false;
    archiveMountSdmc();
    if (g_romfs)
        g_romfs = R_SUCCEEDED(romfsInit());
    if (!g_log_path.empty())
        g_log = open_log(true);
    rt::resume_files();
    app::writer_pause(false);
}

void net_hold_service()
{
    const bool net = g_hooks.net_sockets_open() != 0;
    if (net != g_net_hold) {
        g_net_hold = net;
        aptSetSleepAllowed(!net);
        aptSetHomeAllowed(!net);
        logline(net ? "network game: sleep and the HOME menu are off until it is left"
                    : "network game over: sleep and the HOME menu are back");
    }
    if (net && aptCheckHomePressRejected())
        g_home_refused.store(true, std::memory_order_relaxed);
}

// For example "home: seen +0 ms, panel +21, hook +40, render wait 0,
// storage 120, restore after 8.2 s, reopen 35 ms". "seen -": the suspend
// came without the press seen here first; "panel -": none drawn.
void log_home_trip()
{
    const HomeTrip &h = g_home;
    if (!h.hook)
        return;   // no suspend: nothing to time
    const uint64_t t0 = h.seen ? h.seen : h.hook;
    const uint64_t panel_at = bottom::panel_at();
    char panel[16] = "-";
    if (panel_at)
        std::snprintf(panel, sizeof panel, "+%u", (unsigned)((panel_at - t0) / 1000));
    char line[160];
    std::snprintf(line, sizeof line,
                  "home: seen %s ms, panel %s, hook +%u, render wait %u, storage %u, restore after %.1f s, reopen %u ms",
                  h.seen ? "+0" : "-", panel, (unsigned)((h.hook - t0) / 1000), (unsigned)(h.render_wait / 1000),
                  (unsigned)(h.storage / 1000), h.restore ? (double)(h.restore - h.hook_exit) / 1e6 : 0.0,
                  (unsigned)(h.reopen / 1000));
    logline(line);
}

void apt_hook(APT_HookType type, void *)
{
    u32 thread = 0;
    svcGetThreadId(&thread, CUR_THREAD_HANDLE);
    const bool game_thread = thread == g_apt_thread;
    if ((type == APTHOOK_ONRESTORE || type == APTHOOK_ONWAKEUP) && *g_shell.screen50_want)
        present::screen_hz_set(true);   // back from the HOME menu or sleep: 50 Hz again
    if (type == APTHOOK_ONSUSPEND || type == APTHOOK_ONSLEEP || type == APTHOOK_ONEXIT)
        present::screen_hz_set(false);  // the console's own rate for the HOME menu, sleep and the end
    if (type == APTHOOK_ONRESTORE || type == APTHOOK_ONWAKEUP) {
        g_shell.screen->invalidate();   // the HOME menu or sleep drew over the bottom screen
        input::reset_pad_history();   // presses made in the HOME menu aren't the game's
        present::reset_present_clock();   // the time away is not a frame (worst gap, hitches)
    }
    if (type == APTHOOK_ONRESTORE && game_thread) {
        g_home.restore = present::host_us();
        if (g_storage_closed) {
            open_storage();
            g_home.reopen = present::host_us() - g_home.restore;
        }
    }
    if (type != APTHOOK_ONSUSPEND && type != APTHOOK_ONSLEEP)
        return;
    const bool home = type == APTHOOK_ONSUSPEND && game_thread;
    if (home)
        g_home.hook = present::host_us();
    bottom::wait_render_idle();
    if (home) {
        const uint64_t t = present::host_us();
        g_home.render_wait = t - g_home.hook;
        if (!g_storage_closed)
            close_storage();
        g_home.hook_exit = present::host_us();
        g_home.storage = g_home.hook_exit - t;
    }
}

// ---- CPU exceptions (issue #5) --------------------------------------------------------
//
// A guest memory fault in translated code ends the app with a Luma3DS dump of
// host registers only: the guest thread, block and registers have to be
// worked out from the ELF and Game.exe by hand, and what the faulting
// registers pointed at is lost. This handler writes that guest picture to
// game.log (the crash_report hook), then hands the fault back: it removes
// itself and re-runs the faulting instruction, so Luma3DS still shows its
// screen and saves its usual dump of the same fault.

alignas(8) uint8_t g_exc_stack[0x8000];

// Resumes at frame[13] with r0-r12 = frame[0..12], sp = frame + 14, the
// condition flags of `cpsr` and lr = `lr` (user mode cannot set the rest).
__attribute__((naked, noreturn)) void resume_regs(uint32_t *frame, uint32_t cpsr, uint32_t lr)
{
    asm volatile("msr cpsr_f, r1\n\t"
                 "mov lr, r2\n\t"
                 "mov sp, r0\n\t"
                 "ldmia sp!, {r0-r12, pc}\n\t");
}

void on_cpu_exception(ERRF_ExceptionInfo *e, CpuRegisters *regs)
{
    // Once only: a second exception (in this report, or the re-run fault on a
    // thread that falls back to the main thread's handler) ends the app.
    static volatile int entered = 0;
    if (entered++)
        svcBreak(USERBREAK_PANIC);
    app::writer_crash();   // the queued lines, then this report, from this thread
    static const char *const kType[] = {"prefetch abort", "data abort", "undefined instruction", "VFP exception"};
    char s[200];
    std::snprintf(s, sizeof s, "crash: %s at pc %08lx, fsr %08lx, far %08lx, lr %08lx, sp %08lx, cpsr %08lx",
                  e->type <= ERRF_EXCEPTION_VFP ? kType[e->type] : "exception", (unsigned long)regs->pc,
                  (unsigned long)e->fsr, (unsigned long)e->far, (unsigned long)regs->lr, (unsigned long)regs->sp,
                  (unsigned long)regs->cpsr);
    logline(s);
    std::snprintf(s, sizeof s, "crash: r0-r12 %08lx %08lx %08lx %08lx %08lx %08lx %08lx %08lx %08lx %08lx %08lx %08lx %08lx",
                  (unsigned long)regs->r[0], (unsigned long)regs->r[1], (unsigned long)regs->r[2],
                  (unsigned long)regs->r[3], (unsigned long)regs->r[4], (unsigned long)regs->r[5],
                  (unsigned long)regs->r[6], (unsigned long)regs->r[7], (unsigned long)regs->r[8],
                  (unsigned long)regs->r[9], (unsigned long)regs->r[10], (unsigned long)regs->r[11],
                  (unsigned long)regs->r[12]);
    logline(s);
    uint32_t r[16];
    for (int i = 0; i < 13; i++)
        r[i] = regs->r[i];
    r[13] = regs->sp;
    r[14] = regs->lr;
    r[15] = regs->pc;
    g_hooks.crash_report(r, e->far);
    logline("crash: handing the fault to Luma3DS (luma/dumps/arm11)");

    // From here the fault is fatal again: no handler, the same instruction.
    threadOnException(nullptr, nullptr, nullptr);
    if (e->type == ERRF_EXCEPTION_VFP)
        __builtin_trap();
    uint32_t *frame = reinterpret_cast<uint32_t *>(regs->sp - 14 * 4);
    for (int i = 0; i < 13; i++)
        frame[i] = regs->r[i];
    frame[13] = regs->pc | ((regs->cpsr & 0x20) ? 1u : 0u);   // Thumb state: interworking load
    resume_regs(frame, regs->cpsr, regs->lr);
}

// The game files' flavour, for reports: the SD card's, or the CIA's own
// with the cinematics (full) or empty stand-ins for them (slim).
const char *game_files(const std::string &dir)
{
    if (dir != g_shell.romfs_game_dir)
        return "sdcard";
    struct stat st;
    return stat((dir + "/d2video.mpq").c_str(), &st) == 0 && st.st_size > (1 << 20) ? "romfs-full" : "romfs-slim";
}

report::Host report_host(const std::string &game_dir)
{
    const char *app = "cia";
    return {bottom::log_console(), [](const char *s) { bottom::status("%s", s); }, bottom::console_again, app,
            game_files(game_dir)};
}

}  // namespace

void setup(const Shell &shell, const Hooks &hooks)
{
    g_shell = shell;
    g_hooks = hooks;
}

StartLines start_log()
{
    // Issue #219: the log is opened before the arena is reserved, and its
    // first lines are on the card at once (the writer thread starts later;
    // until then a line goes straight to the card), so that a launch which
    // reaches the app's own code always leaves them.
    g_log_path = std::string(g_shell.log_dir) + "/game.log";
    StartLines lines;
    // The last session's logs, if it never closed, move to a report folder
    // before this session's replace them.
    lines.kept = report::keep_unclosed_session();
    std::remove(g_shell.trace_path);   // the last session's, if it closed (its report has its own copy)
    std::remove(g_shell.file_trace_path);
    std::remove(g_shell.frame_trace_path);
    g_log = open_log(false);
    std::freopen((std::string(g_shell.log_dir) + "/stderr.txt").c_str(), "w", stderr);
    install_exception_handler();
    lines.starting = report::starting_line();
    logline(lines.starting.c_str());
    logline(report::start_line().c_str());   // the session's line, so a launch cut short is kept as one
    return lines;
}

void log_flush() { app::writer_kick(); }

void logline(const char *s)
{
    g_hooks.bot_port_log(s);   // issue #189: a controller on another machine reads the log over the port
    if (g_log) {
        std::fprintf(g_log, "%s\n", s);
        app::writer_kick();
    }
}

// One of the heartbeat's lines: written with the rest at its end.
void logline_held(const char *s)
{
    g_hooks.bot_port_log(s);
    if (g_log)
        std::fprintf(g_log, "%s\n", s);
}

// game.log's last line: the session ended in order (report.h). A log
// without it is a crash, offered as a report at the next start.
void close_log()
{
    logline(report::closed_line());
    app::writer_stop();   // what is queued, written; the streams write at once from here
    if (g_log)
        std::fclose(g_log);
    g_log = nullptr;
}

bool apt_service()
{
    svcGetThreadId(&g_apt_thread, CUR_THREAD_HANDLE);
    g_hooks.trace_writes_service();
    net_hold_service();
    settings::save_when_due();
    // libctru takes the system's signals (the HOME press among them) on its
    // APT thread, priority 0x31 on core 0, below this thread (0x30), which
    // runs the game there and seldom blocks: a press waited seconds for it
    // before aptShouldJumpToHome() said so (issue #27). Block for a moment so
    // it runs; with no signal pending it stays asleep.
    svcSleepThread(1000);
    if (!bottom::panel_up() && aptShouldJumpToHome()) {
        g_home = HomeTrip{};
        bottom::reset_panel();
        g_home.seen = present::host_us();
        bottom::show_suspending();
    }
    if (aptMainLoop()) {
        if (bottom::panel_up() || g_home.hook) {
            bottom::hide_suspending();
            log_home_trip();
            g_home = HomeTrip{};
            bottom::reset_panel();
        }
        return true;
    }
    if (g_storage_closed)
        open_storage();   // closed from the HOME menu: the game may still write on its way out
    settings::save_now_if_pending();   // closing: a change tapped just before still saved
    rt::request_exit(0);
    return false;
}

void install_apt_hook() { aptHook(&g_apt_cookie, apt_hook, nullptr); }

void remove_apt_hook() { aptUnhook(&g_apt_cookie); }

void install_exception_handler()
{
    // The main thread's handler is the default for the others; the guest runs here.
    threadOnException(on_cpu_exception, g_exc_stack + sizeof g_exc_stack, WRITE_DATA_TO_HANDLER_STACK);
}

// The request for the frame being staged. It waits while the last result is
// still unread (the drawing thread would overwrite g_shot_msg).
bool take_shot_request()
{
    return !__atomic_load_n(&g_shot_done, __ATOMIC_ACQUIRE) && std::exchange(g_shot_request, false);
}

// The staged frame saved as a screenshot, after it is drawn.
void save_shot(const present::StagedShot &s)
{
    const uint64_t t0 = present::host_us();
    const shot::Source src{s.pixels, s.width, s.height, s.palette, s.yuv, s.display_height};
    // The bottom screen as shown (issue #61), read on the thread that draws
    // it, before its next draw (into the other buffer).
    const uint16_t *bottom = bottom::shown_buffer();
    std::string msg;
    const bool ok = shot::save(src, bottom, msg);
    char ms[24];
    std::snprintf(ms, sizeof ms, ", %u ms", (unsigned)((present::host_us() - t0) / 1000));
    g_shot_msg = (ok ? "screenshot: " : "screenshot failed: ") + msg + (ok ? ms : "");
    __atomic_store_n(&g_shot_done, true, __ATOMIC_RELEASE);
}

void request_shot() { g_shot_request = true; }

// The screenshot's result, shown once it is saved.
void shot_result()
{
    if (__atomic_load_n(&g_shot_done, __ATOMIC_ACQUIRE)) {
        __atomic_store_n(&g_shot_done, false, __ATOMIC_RELAXED);
        bottom::status("%s", g_shot_msg.c_str());
    }
}

bool offer_pending_reports(const std::string &game_dir)
{
    // Reports not answered yet (the last session's crash, or one kept for
    // later), before the game takes the memory.
    return report::offer_pending(report_host(game_dir));
}

bool offer_session_report(const std::string &game_dir, const char *why, uint32_t before_ms)
{
    const report::Host host = report_host(game_dir);
    const std::string dir = report::keep_session(host, why, before_ms);
    return report::offer_one(host, dir);
}

bool take_home_refused() { return g_home_refused.exchange(false, std::memory_order_relaxed); }

const bool *storage_closed_flag() { return &g_storage_closed; }

void set_romfs(bool mounted) { g_romfs = mounted; }

void wait_for_start()
{
    std::printf("\nPress START to exit.\n");
    while (aptMainLoop()) {
        hidScanInput();
        if (hidKeysDown() & KEY_START)
            break;
        gfxFlushBuffers();   // the console's text, out of the CPU cache
        gfxScreenSwapBuffers(GFX_BOTTOM, false);
        gspWaitForVBlank();
    }
}

}  // namespace session
