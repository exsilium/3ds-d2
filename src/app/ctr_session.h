// The app's session: its log and storage, the HOME menu and sleep, the CPU
// exception handler, screenshots, and the session's start and end
// (src/app/ctr_session.cpp).
//
// Moved out of src/app/ctr_game.cpp (issue #206): the session is the same for
// both of the port's game cores, so what runs it stands here, on its own,
// knowing nothing of the guest (no d2rt::Cpu, no plugy; of the runtime only
// rt_host.h's host-side calls, of the game only second_screen.h, which the
// red build compiles as it is). The shell (ctr_game.cpp) hands over what the
// session reads of its own state (Shell) and answers what the session does on
// the guest's account (Hooks), set once in setup() before start_log().
//
// The log (game.log, through the SD card's writer, ctr_writer.h) is opened at
// the start and closed in order at the end (close_log's "session: closed"
// line: a log without it is a crash, offered as a report at the next start).
// The storage (the SD card's archive, the RomFS, the log) is closed while the
// HOME menu has the system and opened again on the way back. apt_service runs
// every 50 ms from the game's pump and service call: the HOME press, sleep,
// the settings' save, and no HOME or sleep while a network game has a socket
// open. Screenshots' request and result ride here (ctr_screenshot.cpp saves
// them); the report check at the start and the report offered at the end call
// ctr_report.cpp from here.
#ifndef D2_APP_CTR_SESSION_H
#define D2_APP_CTR_SESSION_H

#include "app/ctr_present.h"   // present::StagedShot (a screenshot's staged frame)

#include <cstdint>
#include <functional>
#include <string>

namespace game {
class SecondScreen;
}  // namespace game

namespace session {

// What the session reads of the shell's own state, owned by the shell
// (ctr_game.cpp) and handed over once, before start_log(). `screen50_want` is
// the 50 Hz option as the presentation last applied it (apt_hook re-applies
// it on the way back from the HOME menu); the paths are the shell's own
// constants.
struct Shell {
    game::SecondScreen *screen = nullptr;
    const bool *screen50_want = nullptr;
    const char *log_dir = nullptr;          // the log's folder (game.log, stderr.txt)
    const char *trace_path = nullptr;       // the last session's traces, removed at the start
    const char *file_trace_path = nullptr;
    const char *frame_trace_path = nullptr;
    const char *romfs_game_dir = nullptr;   // the CIA's RomFS game folder (the report's "romfs-full"/"romfs-slim")
};

// What the session does on the guest's account, answered by the shell. Set
// once in setup(); called on the game's thread (the exception handler on the
// faulting thread).
struct Hooks {
    // A line for the bot port's controller (game/bot_port.h, issue #189):
    // logline and logline_held give it every line.
    std::function<void(const char *line)> bot_port_log;
    // The guest's picture of a CPU fault (rt::crash_report in the AOT build):
    // the host registers worked out into the guest's thread, block and
    // registers, written to the log line by line.
    std::function<void(const uint32_t r[16], uint32_t far)> crash_report;
    // Whether the game has a socket open (rt::net_sockets_open): no HOME or
    // sleep while it does (a network game's hold).
    std::function<uint32_t()> net_sockets_open;
    // The profiler's service part (trace_writes_service, with the shell):
    // how the traces are written, applied from the service call.
    std::function<void()> trace_writes_service;
};

// The session's first lines, for main to show on the screens.
struct StartLines {
    std::string kept;      // the last session's logs moved aside ("" if it closed in order)
    std::string starting;  // the first line, before the arena is reserved (issue #219)
};

// The shell's state and the guest's answers, once, before start_log().
void setup(const Shell &shell, const Hooks &hooks);

// The session's start: the log opened (the last session's logs moved aside
// first, its traces removed), stderr redirected, the CPU exception handler
// installed, and the session's first lines written. Issue #219: all of it
// before the arena is reserved. Returns the lines main shows on the screens.
StartLines start_log();

// game.log's lines. logline queues at once (the writer wakes); logline_held
// holds the heartbeat's lines for log_flush, which writes them in one go.
void logline(const char *s);
void logline_held(const char *s);
void log_flush();

// game.log's last line: the session ended in order (report.h). The queued
// lines written, the stream closed.
void close_log();

// An existing file opened to write at its end (no append mode: every write
// would seek to the end and ask the FS for the file's size). A file that is
// gone is created. The traces' files use it too.
FILE *open_at_end(const char *path, bool binary);

// The session's service, every 50 ms (the pump's and the service call's):
// the HOME press and sleep, the storage closed and opened around them, the
// settings' save, no HOME in a network game. False: the app is closing.
bool apt_service();
// The apt hook installed around the game (main calls install/remove at the
// same points it called aptHook/aptUnhook).
void install_apt_hook();
void remove_apt_hook();

// The CPU exception handler installed (the main thread's, the default for the
// others): a fault writes the guest's picture to the log, then hands the
// fault back to Luma3DS.
void install_exception_handler();

// Screenshots (L+R+Select, a script's "shot"): the request rides on the next
// staged frame (take_shot_request, the presentation's hook), the thread that
// draws it saves it after drawing (save_shot), and the result is shown by the
// game's thread (shot_result, the input's hook).
bool take_shot_request();
void save_shot(const present::StagedShot &shot);
void request_shot();
void shot_result();

// The report check at the start (the last session's crash, or one kept for
// later): false: the app closes. The report offered at the end: the session
// kept and offered; false: not offered (offered again at the next start).
bool offer_pending_reports(const std::string &game_dir);
bool offer_session_report(const std::string &game_dir, const char *why, uint32_t before_ms);

// A HOME press refused in a network game, once (the bottom screen's notice).
bool take_home_refused();

// The storage's flag, for the settings' save (no save while the HOME menu has
// the SD card).
const bool *storage_closed_flag();

// The CIA's RomFS mounted (main mounts it for the game files' discovery; the
// storage closes and opens it around the HOME menu).
void set_romfs(bool mounted);

// Wait for START, instead of dropping silently back to the HOME menu (the
// session's end, and the exits before the game starts).
void wait_for_start();

}  // namespace session

#endif
