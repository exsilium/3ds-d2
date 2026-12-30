// The app's diagnostics: the INFO tab's figures and the heartbeat's lines
// about the app (src/app/ctr_stats.h says what this unit is and what stays
// with the shell).
#include "app/ctr_stats.h"

#include "app/ctr_present.h"   // the presentation's counters, present::rgb565
#include "app/ctr_session.h"   // session::logline_held, session::logline, session::log_flush
#include "app/ctr_writer.h"    // the SD card writer's stats
#include "game/second_screen.h"   // game::BottomView::Line, the INFO tab
#include "game/stereo.h"       // game::kStereoModeNames (the 3D line)
#include "runtime/rt_host.h"   // rt::now_ms, rt::now_us, rt::stats, rt::last_prof_report_us

#include <3ds.h>   // linearSpaceFree, osGetMemRegionFree, svcQueryMemory, svcGetResourceLimit

#include <cstdio>
#include <cstring>
#include <malloc.h>
#include <string>
#include <utility>
#include <vector>

// The host heap's size (libctru's symbol; ctr_game.cpp's __system_allocateHeaps sets it).
extern "C" {
extern u32 __ctru_heap_size;
}

namespace stats {

namespace {

Shell g_shell;
Hooks g_hooks;

// The hitch counters (issue #19), per heartbeat window: the intervals
// between presents by length, and the longest, from the timestamp present_frame
// takes anyway (the window itself is ctr_present.cpp's). The heartbeat adds
// what else stopped frames (sprites taken and let go of; the frame thread's
// time blocked, ready while another guest thread ran, and waiting on host
// work; the heartbeat before, whose length the frame after it waited; frames
// not drawn; the mixer's starved grains), logs the window as "prof hitch:"
// and starts the next. Both on the game's thread.
struct HitchWindow {
    present::HitchCounts h;
    uint32_t wait_ms = 0, ready_ms = 0, host_ms = 0, heartbeat_ms = 0, skipped = 0, famine = 0;
} g_hitch_last;    // the last whole window: INFO shows it
struct HitchMark {
    uint64_t blocked_ms = 0, ready_ms = 0, host_ms = 0;
    uint32_t skipped = 0;
    unsigned long long famine = 0;
} g_hitch_mark;

// What the system has left (issue #24: going East crashed the HOME Menu
// once and the kernel once, with nothing from the app): the memory blocks of
// the app's address space (one kernel object per run of pages with the same
// state and permission).
unsigned memory_blocks()
{
    unsigned n = 0;
    u32 addr = 0;
    while (addr < 0x40000000u && n < 100000) {
        MemInfo mi;
        PageInfo pi;
        if (R_FAILED(svcQueryMemory(&mi, &pi, addr)) || !mi.size)
            break;
        n++;
        addr = mi.base_addr + mi.size;
    }
    return n;
}

}  // namespace

void setup(const Shell &shell, const Hooks &hooks)
{
    g_shell = shell;
    g_hooks = hooks;
}

void show_stats(float fps, float draw_ms, float worst_ms)
{
    const struct mallinfo mi = mallinfo();
    const uint64_t t = rt::now_ms() / 1000;
    const rt::Stats &st = rt::stats();
    const HitchWindow &hw = g_hitch_last;
    char line[48];
    std::vector<std::string> text;
    std::snprintf(line, sizeof line, "3ds-d2  game time %02u:%02u:%02u%s", (unsigned)(t / 3600), (unsigned)(t / 60 % 60),
                  (unsigned)(t % 60), *g_shell.prof_on ? "  PROF" : "");   // a profiler run
    text.push_back(line);
    std::snprintf(line, sizeof line, "fps %5.1f   worst frame gap %6.1f ms", fps, worst_ms);
    text.push_back(line);
    std::snprintf(line, sizeof line, "draw %5.2f ms c%d skip %u frames %u", draw_ms, present::render_core() < 0 ? 0 : present::render_core(),
                  (unsigned)present::frames_skipped(), (unsigned)present::total_frames());
    text.push_back(line);
    for (const std::string &l : g_hooks.memory_lines())   // the guest's heap and VA
        text.push_back(l);
    std::snprintf(line, sizeof line, "host heap  %6u/%6u KiB", (unsigned)(mi.uordblks >> 10), (unsigned)(__ctru_heap_size >> 10));
    text.push_back(line);
    std::snprintf(line, sizeof line, "linear free %5u  app free %5u KiB", (unsigned)(linearSpaceFree() >> 10),
                  (unsigned)(osGetMemRegionFree(MEMREGION_APPLICATION) >> 10));
    text.push_back(line);
    for (const std::string &l : g_hooks.cache_lines())   // the sprites, the AOT status
        text.push_back(l);
    // The hitch counters (issue #19), the last heartbeat's 10 s.
    std::snprintf(line, sizeof line, "files %3u read %4u MiB skip %3u fam %3u", st.files_opened,
                  (unsigned)(st.bytes_read >> 20), (unsigned)hw.skipped, (unsigned)hw.famine);
    text.push_back(line);
    std::snprintf(line, sizeof line, "hitch >100ms %3u >250ms %3u max %5u ms", (unsigned)(hw.h.frames[2] + hw.h.frames[3]),
                  (unsigned)hw.h.frames[3], (unsigned)hw.h.longest_ms);
    text.push_back(line);
    std::snprintf(line, sizeof line, "wait %4u ready %4u host %4u hb %4u", (unsigned)hw.wait_ms, (unsigned)hw.ready_ms,
                  (unsigned)hw.host_ms, (unsigned)hw.heartbeat_ms);
    text.push_back(line);
    std::snprintf(line, sizeof line, "top: %s%s", present::options().zoom ? "1:1 zoom (Select)" : "whole frame (Select: zoom)",
                  *g_shell.autoplay_on ? "  AUTO" : "");
    text.push_back(line);
    std::vector<game::BottomView::Line> lines;
    for (size_t i = 0; i < text.size(); i++) {
        if (text[i].size() > 40)
            text[i].resize(40);   // 40 columns
        const uint16_t c = i == 0 ? present::rgb565(255, 220, 90) : present::rgb565(255, 255, 255);
        lines.push_back({text[i], c});
    }
    lines.push_back({"----------------------------------------", present::rgb565(130, 120, 100)});
    g_shell.screen->set_stats(std::move(lines));
}

void hitch_window(uint32_t sprites_in, uint32_t sprites_out)
{
    GuestHitch g;
    g_hooks.hitch(HitchPhase::kWindow, g);
    HitchMark now{g.frame_blocked_ms, g.frame_ready_ms, g.frame_host_ms, present::frames_skipped(), g.famine};
    HitchWindow &hw = g_hitch_last;
    hw.h = present::take_hitch_counts();
    hw.wait_ms = (uint32_t)(now.blocked_ms - g_hitch_mark.blocked_ms);
    hw.ready_ms = (uint32_t)(now.ready_ms - g_hitch_mark.ready_ms);
    hw.host_ms = (uint32_t)(now.host_ms - g_hitch_mark.host_ms);
    hw.heartbeat_ms = (uint32_t)(g.heartbeat_us / 1000);
    hw.skipped = now.skipped - g_hitch_mark.skipped;
    hw.famine = (uint32_t)(now.famine - g_hitch_mark.famine);
    g_hitch_mark = now;
    char line[256];
    std::snprintf(line, sizeof line,
                  "[rt] prof hitch: frames %u, <=50ms %u, <=100ms %u, <=250ms %u, >250ms %u, longest %u ms, "
                  "sprites in %u out %u, wait %u ms, ready %u ms, host %u ms, heartbeat %u ms, skipped %u, famine %u",
                  (unsigned)(hw.h.frames[0] + hw.h.frames[1] + hw.h.frames[2] + hw.h.frames[3]),
                  (unsigned)hw.h.frames[0], (unsigned)hw.h.frames[1], (unsigned)hw.h.frames[2],
                  (unsigned)hw.h.frames[3], (unsigned)hw.h.longest_ms, (unsigned)sprites_in, (unsigned)sprites_out,
                  (unsigned)hw.wait_ms, (unsigned)hw.ready_ms, (unsigned)hw.host_ms, (unsigned)hw.heartbeat_ms,
                  (unsigned)hw.skipped, (unsigned)hw.famine);
    session::logline_held(line);
    g.lines.clear();   // the guest's own lines after the hitch line (the sound's diagnostics)
    g_hooks.hitch(HitchPhase::kAfterHitchLine, g);
    for (const std::string &l : g.lines)
        session::logline_held(l.c_str());
    // The screen (swap_screens): how long the frames stayed on it.
    const present::ScreenWindow sw = present::take_screen_window();
    const uint32_t hz100 = sw.span_us ? (uint32_t)(100000000ull * sw.refreshes / sw.span_us) : 0;
    const uint32_t drawn = sw.draw_frames, drawn_us = sw.draw_us;
    const uint32_t drawn_wide = sw.draw_wide, drawn_stereo = sw.draw_stereo;
    const uint32_t draw100 = drawn ? (uint32_t)((uint64_t)drawn_us / 10 / drawn) : 0;   // hundredths of a ms
    int n = std::snprintf(line, sizeof line,
                  "[rt] screen: %s, refresh %u.%02u Hz measured; frames on it for 1 refresh %u, 2 %u, 3 %u, "
                  "4+ %u; held back a refresh %u; ready in a refresh's last 2 ms %u (held %u); "
                  "drawn %u frames in %u.%02u ms each, %u of them 800 wide",
                  sw.screen50 ? "50 Hz" : "59.83 Hz", (unsigned)(hz100 / 100), (unsigned)(hz100 % 100),
                  (unsigned)sw.shown[0], (unsigned)sw.shown[1], (unsigned)sw.shown[2], (unsigned)sw.shown[3],
                  (unsigned)sw.held, (unsigned)sw.edge, (unsigned)sw.edge_held, (unsigned)drawn,
                  (unsigned)(draw100 / 100), (unsigned)(draw100 % 100), (unsigned)drawn_wide);
    session::logline_held(line);
    if (drawn_stereo) {   // the 3D experiment: a line of its own (the screen's fills a log line), only while it is on
        g.lines.clear();
        g_hooks.hitch(HitchPhase::kDepthTags, g);
        n = std::snprintf(line, sizeof line, "[rt] 3D: %u of %u frames drawn for two eyes in %u.%02u ms each (mode %d, %s, at most %d pixels; slider %u%%)",
                          (unsigned)drawn_stereo, (unsigned)drawn, (unsigned)(draw100 / 100), (unsigned)(draw100 % 100),
                          sw.stereo_mode, game::kStereoModeNames[sw.stereo_mode],
                          sw.stereo_max, (unsigned)(sw.stereo_slider * 100 / 256));
        // The depth tags' work on the game's thread in the window (counts read as they are, not exact).
        if (g.depth_worlds && n > 0 && n < (int)sizeof line)
            std::snprintf(line + n, sizeof line - n, "; depth tags: %u world draws, %u tagged calls and %u runs each",
                          (unsigned)g.depth_worlds, (unsigned)(g.depth_calls / g.depth_worlds),
                          (unsigned)(g.depth_runs / g.depth_worlds));
        session::logline_held(line);
    }
    // The frame lock (issue #86): where in a refresh the swaps fell, and how
    // far the game's clock has been moved ahead.
    g_hooks.hitch(HitchPhase::kFrameLock, g);
    static uint32_t pushes_mark = 0;
    const uint32_t pushes = sw.lock_pushes;
    std::snprintf(line, sizeof line,
                  "[rt] frame lock: %s%s; swaps in a refresh's 0-5 ms %u, 5-10 %u, 10-15 %u, 15-20 %u; "
                  "clock moved for %u frames, %u.%03u ms ahead in all",
                  sw.lock_on ? "on" : "off", sw.lock_test ? " (locktest)" : "", (unsigned)sw.phase[0],
                  (unsigned)sw.phase[1], (unsigned)sw.phase[2], (unsigned)sw.phase[3], (unsigned)(pushes - pushes_mark),
                  (unsigned)(g.clock_ahead_us / 1000), (unsigned)(g.clock_ahead_us % 1000));
    pushes_mark = pushes;
    session::logline_held(line);
    g.lines.clear();   // the guest's own lines after the lock line (the AOT lines, the dcc line, the natives' rows)
    g_hooks.hitch(HitchPhase::kAfterLockLine, g);
    for (const std::string &l : g.lines)
        session::logline_held(l.c_str());
}

void heartbeat_end(uint64_t t0, uint64_t t1, uint64_t t2, uint64_t t3)
{
    char line[256];
    char sys[320];
    system_line(sys, sizeof sys, "");
    session::logline_held(sys);
    *g_shell.heap_room_low = UINT32_MAX;   // "low": since this heartbeat
    const uint64_t t4 = rt::now_us();
    session::log_flush();   // the heartbeat's lines, in one write
    // Where the heartbeat's time went (issue #71): with the profiler on,
    // about 240 ms against 30 without, and three of 3-4 s in a 3 h
    // session. Every heartbeat while profiling, else only a long one.
    // Written with the next lines: its own write is in it.
    const uint64_t t5 = rt::now_us();
    const uint64_t prof = rt::last_prof_report_us();
    const uint64_t total = prof + (t5 - t0);
    if (*g_shell.prof_on || total >= 100000) {
        auto ms = [](uint64_t us) { return (unsigned)((us + 500) / 1000); };
        std::snprintf(line, sizeof line,
                      "[rt] heartbeat steps: total %u ms; profile lines %u, memory %u, cache lines %u, sprite trace %u, "
                      "system %u, write %u",
                      ms(total), ms(prof), ms(t1 - t0), ms(t2 - t1), ms(t3 - t2), ms(t4 - t3), ms(t5 - t4));
        session::logline_held(line);
    }
    // The writer's work since the last heartbeat (issue #71): per file,
    // the bytes, the writes and the time in them, and anything dropped.
    // While profiling, or when something was dropped.
    static app::WriterStats last[4] = {};
    app::WriterStats now[4];
    const size_t n = app::writer_stats(now, 4);
    std::string sd;
    bool dropped = false;
    for (size_t i = 0; i < n; i++) {
        app::WriterStats was{};
        for (const app::WriterStats &l : last)
            if (l.name && std::strcmp(l.name, now[i].name) == 0 && l.bytes <= now[i].bytes)
                was = l;
        char item[128];
        std::snprintf(item, sizeof item, "%s%s %u KiB in %u writes, %u ms (longest %u ms so far), %u B dropped",
                      i ? "; " : "", now[i].name, (unsigned)((now[i].bytes - was.bytes) >> 10),
                      now[i].writes - was.writes, now[i].ms - was.ms, now[i].longest_ms, now[i].lost - was.lost);
        sd += item;
        dropped |= now[i].lost != was.lost;
    }
    for (size_t i = 0; i < 4; i++)
        last[i] = i < n ? now[i] : app::WriterStats{};
    if (n && (*g_shell.prof_on || dropped))
        session::logline_held(("[rt] sd writes: " + sd).c_str());
}

// What the system has left (issue #24: going East crashed the HOME Menu
// once and the kernel once, with nothing from the app): free memory in the
// three regions, the app's linear memory and host heap, the heap's growth,
// the app's kernel objects and the memory blocks of its address space.
void system_line(char *out, size_t size, const char *what)
{
    const struct mallinfo mi = mallinfo();
    s64 n[8] = {};
    Handle rl;
    if (R_SUCCEEDED(svcGetResourceLimit(&rl, CUR_PROCESS_HANDLE))) {
        ResourceLimitType names[] = {RESLIMIT_THREAD, RESLIMIT_EVENT,        RESLIMIT_MUTEX,          RESLIMIT_SEMAPHORE,
                                     RESLIMIT_TIMER,  RESLIMIT_SHAREDMEMORY, RESLIMIT_ADDRESSARBITER};
        svcGetResourceLimitCurrentValues(n, rl, names, 7);
        svcCloseHandle(rl);
    }
    const uint32_t low = *g_shell.heap_room_low == UINT32_MAX ? *g_shell.heap_room : *g_shell.heap_room_low;
    std::snprintf(out, size,
                  "[rt] system%s: free KiB app %u sys %u base %u linear %u heap %u, heap room %u low %u, heap refused "
                  "%u (first %u B), threads %d events %d mutexes %d semaphores %d timers %d shmem %d arbiters %d, "
                  "blocks %u",
                  what, (unsigned)(osGetMemRegionFree(MEMREGION_APPLICATION) >> 10),
                  (unsigned)(osGetMemRegionFree(MEMREGION_SYSTEM) >> 10),
                  (unsigned)(osGetMemRegionFree(MEMREGION_BASE) >> 10), (unsigned)(linearSpaceFree() >> 10),
                  (unsigned)((__ctru_heap_size - mi.uordblks) >> 10), (unsigned)(*g_shell.heap_room >> 10),
                  (unsigned)(low >> 10), (unsigned)*g_shell.heap_refused, (unsigned)*g_shell.heap_refused_first, (int)n[0],
                  (int)n[1], (int)n[2], (int)n[3], (int)n[4], (int)n[5], (int)n[6], memory_blocks());
}

// A refused heap growth, logged at once from the service call (every 50 ms),
// not at the next heartbeat: a crash that follows may come sooner.
void report_heap_refusals()
{
    static uint32_t reported = 0;
    const uint32_t n = *g_shell.heap_refused;
    if (n == reported)
        return;
    reported = n;
    char line[160];
    std::snprintf(line, sizeof line, "[rt] host heap: growth refused %u times (first %u B), room %u KiB",
                  (unsigned)n, (unsigned)*g_shell.heap_refused_first, (unsigned)(*g_shell.heap_room >> 10));
    session::logline(line);
}

}  // namespace stats
