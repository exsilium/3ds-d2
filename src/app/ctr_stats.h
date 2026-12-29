// The app's diagnostics: the INFO tab's figures and the heartbeat's lines
// about the app (src/app/ctr_stats.cpp).
//
// Moved out of src/app/ctr_game.cpp (issue #206): the figures are the same
// for both of the port's game cores, so what formats them stands here, on its
// own, knowing nothing of the guest (no d2rt::Cpu, no plugy; of the runtime
// only rt_host.h's host-side counters, of the game only second_screen.h and
// stereo.h, which the red build compiles as they are). The shell
// (ctr_game.cpp) hands over what the lines read of its own state (Shell) and
// answers the guest's lines and figures (Hooks), set once in setup() before
// the first frame.
//
// The lines about the app — frames (the presentation's counters), host memory
// (the host heap, the system's free memory), files (the runtime's file
// counters) — are formatted here. The guest's lines — the guest's heap and
// VA, the sprites, the AOT status, the natives' rows — come through the
// Hooks, which each core answers with its own.
#ifndef D2_APP_CTR_STATS_H
#define D2_APP_CTR_STATS_H

#include <cstddef>
#include <cstdint>
#include <functional>
#include <string>
#include <vector>

namespace game {
class SecondScreen;
}  // namespace game

namespace stats {

// What the shell's own state hands the lines, owned by the shell
// (ctr_game.cpp) and handed over once, before the first frame. `prof_on` is
// the profiler run's options running (the INFO tab's PROF mark); `autoplay_on`
// is whether a script drives the pad (the AUTO mark); the heap counters are
// the host heap's growth (ctr_game.cpp's __wrap__sbrk_r): `heap_room_low` is
// reset at each heartbeat, the rest read only.
struct Shell {
    game::SecondScreen *screen = nullptr;
    const uint32_t *prof_on = nullptr;
    const bool *autoplay_on = nullptr;
    const uint32_t *heap_room = nullptr;
    uint32_t *heap_room_low = nullptr;
    const uint32_t *heap_refused = nullptr;
    const uint32_t *heap_refused_first = nullptr;
};

// Where in the heartbeat's sequence the guest's account is asked. The unit
// calls the hook at each point the old sequence read the guest's state or
// logged the guest's lines, so the log's order is unchanged.
enum class HitchPhase {
    kWindow,         // the window's start: the frame thread's times, the last heartbeat's length, the mixer's famine count
    kAfterHitchLine, // after the "prof hitch" line: the guest's own lines (the sound's diagnostics)
    kDepthTags,      // at the 3D line, only while frames are drawn for two eyes: the depth tags' work
    kFrameLock,      // at the frame lock line: the guest clock moved ahead
    kAfterLockLine,  // after the frame lock line: the guest's own lines (the AOT lines, the dcc line, the natives' rows)
};

// What the guest's account hands the app's lines at a HitchPhase. The figures
// are read by the unit's own lines; `lines` are the guest's own log lines,
// logged by the unit where the sequence had them (the unit clears `lines`
// before each call).
struct GuestHitch {
    uint64_t frame_blocked_ms = 0, frame_ready_ms = 0, frame_host_ms = 0;
    uint64_t heartbeat_us = 0;
    unsigned long long famine = 0;
    uint64_t clock_ahead_us = 0;
    uint32_t depth_worlds = 0, depth_calls = 0, depth_runs = 0;
    std::vector<std::string> lines;
};

// The guest's lines and figures, answered by the shell. Set once in setup();
// called on the game's thread.
struct Hooks {
    // The INFO tab's guest lines, in the tab's order at each splice:
    // memory_lines after the app's draw line (the guest's heap and VA),
    // cache_lines after the app's memory lines (the sprites, the AOT status).
    // Each core formats its own figures; an empty vector: no lines there.
    std::function<std::vector<std::string>()> memory_lines;
    std::function<std::vector<std::string>()> cache_lines;
    // The heartbeat's guest account, at each phase (GuestHitch above).
    std::function<void(HitchPhase phase, GuestHitch &g)> hitch;
};

// The shell's state and the guest's answers, once, before the first frame.
void setup(const Shell &shell, const Hooks &hooks);

// The INFO tab's figures, once a second (the presentation's show_stats hook).
void show_stats(float fps, float draw_ms, float worst_ms);

// The hitch counters' window, at the heartbeat: the app's lines logged (the
// prof hitch, the screen, the 3D mode, the frame lock), the guest's lines
// through the hook between them, and the window kept for the INFO tab.
// `sprites_in`/`sprites_out` are the sprite cache's window (the guest's
// figures the prof hitch line reads). Game thread.
void hitch_window(uint32_t sprites_in, uint32_t sprites_out);

// The heartbeat's last lines, after the guest's account and the profiler:
// the system line, the log flushed in one write, the heartbeat's own timing
// line and the SD card writer's. `t0`..`t3` are the heartbeat's marks (the
// start, the guest's memory work done, the cache lines done, the profiler
// done). Game thread.
void heartbeat_end(uint64_t t0, uint64_t t1, uint64_t t2, uint64_t t3);

// What the system has left, as one line (the heartbeat's, and a video's
// open/close). `what` is "" or a suffix (" at video open").
void system_line(char *out, size_t size, const char *what);

// A refused heap growth, logged at once (the service call), not at the next
// heartbeat.
void report_heap_refusals();

}  // namespace stats

#endif
