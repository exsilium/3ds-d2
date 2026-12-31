// The red build's start and end around the game's own main (issue #206; docs/red-parity.md rows
// A3, A4, A7, A9 and B7): the session, as the AOT build's main has it (src/app/ctr_game.cpp),
// from the app's own unit (src/app/ctr_session.cpp).
//
// The log is opened and closed by the session unit, with its lines and its writer; a session
// that did not end in order is kept and offered as a report at the next start, whichever build
// that is; the crash handler, the HOME menu and screenshots are the unit's. What is this
// core's own: the game's main is entered where the AOT build starts its guest, and what the
// game and this build's layer print (standard output) is put in the log a line at a time.
#include "app/ctr_bottom.h"
#include "app/ctr_report.h"
#include "red/red_reads.h"
#include "app/ctr_session.h"
#include "app/ctr_input.h"
#include "app/ctr_uds.h"
#include "red/red_shell.h"
#include "runtime/rt_host.h"

#include <3ds.h>
#include <sys/iosupport.h>
#include <sys/stat.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

#include "red_core.h"

extern "C" int __real_main(int argc, char **argv);

namespace {

const char kRoot[] = "sdmc:/3ds/3ds-d2";
const char kGameDir[] = "sdmc:/3ds/3ds-d2/game";
const char kRomfsGameDir[] = "romfs:/game";
const char kLogDir[] = "sdmc:/3ds/3ds-d2/logs";

bool g_screen50_want;   // (the 50 Hz screen: not this build's yet)

// Standard output. Before the game and after it, the bottom screen's console, as the app's units
// expect of printf (the AOT build's is nothing else). While the game runs, the log: the game and
// this build's layer print there, having no other place.
const devoptab_t *g_console;
devoptab_t g_out;
bool g_to_log;
LightLock g_out_lock;
char g_line[1024];
size_t g_line_len;

ssize_t out_write(struct _reent *r, void *fd, const char *p, size_t len)
{
    if (!g_to_log)
        return g_console && g_console->write_r ? g_console->write_r(r, fd, p, len) : (ssize_t)len;
    LightLock_Lock(&g_out_lock);
    for (size_t i = 0; i < len; ++i) {
        if (p[i] != '\n' && g_line_len + 1 < sizeof g_line) {
            g_line[g_line_len++] = p[i];
            continue;
        }
        g_line[g_line_len] = 0;
        session::logline(g_line);
        g_line_len = 0;
        if (p[i] != '\n')   // (a line longer than the buffer: in pieces)
            g_line[g_line_len++] = p[i];
    }
    LightLock_Unlock(&g_out_lock);
    return (ssize_t)len;
}

void out_install()
{
    LightLock_Init(&g_out_lock);
    g_console = devoptab_list[STD_OUT];
    g_out = *g_console;
    g_out.name = "redout";
    g_out.write_r = out_write;
    devoptab_list[STD_OUT] = &g_out;
}

void crash_report(const uint32_t r[16], uint32_t far)
{
    char line[160];
    std::snprintf(line, sizeof line, "red: fault: pc %08lx lr %08lx sp %08lx far %08lx", (unsigned long)r[15], (unsigned long)r[14],
                  (unsigned long)r[13], (unsigned long)far);
    session::logline(line);
    for (int i = 0; i < 12; i += 4) {
        std::snprintf(line, sizeof line, "red: fault: r%-2d %08lx %08lx %08lx %08lx", i, (unsigned long)r[i], (unsigned long)r[i + 1],
                      (unsigned long)r[i + 2], (unsigned long)r[i + 3]);
        session::logline(line);
    }
    std::snprintf(line, sizeof line, "red: fault: r12 %08lx", (unsigned long)r[12]);
    session::logline(line);
}

void at_end()
{
    std::fprintf(stderr, "red: entering session exit handler\n");
    red::stop_files();
    input::stop_input_sampler();
    uds::shutdown();   // the local wireless carrier down before anything else needs the radio
    red_end_say();
    std::fflush(stdout);
    session::remove_apt_hook();
    session::close_log();   // "session: closed": the game came to its end by itself
    g_to_log = false;
}

}   // namespace

extern "C" int __wrap_main(int argc, char **argv)
{
    mkdir("sdmc:/3ds", 0777);
    mkdir(kRoot, 0777);
    mkdir(kLogDir, 0777);
    session::Shell shell;
    shell.screen = &red::second_screen();
    shell.screen50_want = &g_screen50_want;
    shell.log_dir = kLogDir;
    shell.trace_path = "sdmc:/3ds/3ds-d2/logs/sprites.trc";
    shell.file_trace_path = "sdmc:/3ds/3ds-d2/logs/files.trc";
    shell.frame_trace_path = "sdmc:/3ds/3ds-d2/logs/frames.trc";
    shell.romfs_game_dir = kRomfsGameDir;
    session::Hooks h;
    h.bot_port_log = [](const char *) {};
    h.crash_report = crash_report;
    h.net_sockets_open = [] { return rt::net_sockets_open(); };   // (no HOME, no sleep while a game is on the network)
    h.trace_writes_service = [] {};
    session::setup(shell, h);
    bottom::setup({&red::second_screen(), &red::keyboard()});
    const session::StartLines start = session::start_log();

    // The screens and the console for the start's lines and a report's questions, as the AOT
    // build has them; given back before the game, whose own layer (SDL) takes the screens.
    gfxInit(GSP_RGB565_OES, GSP_RGB565_OES, false);
    consoleInit(GFX_BOTTOM, bottom::log_console());
    consoleSelect(bottom::log_console());
    out_install();
    std::printf("%s\n", start.starting.c_str());
    gfxFlushBuffers();
    gfxScreenSwapBuffers(GFX_BOTTOM, false);
    bottom::status("3ds-d2: Diablo II on the 3DS");
    bottom::status("the RED build: the game compiled from Redivivus' source");
    {
        std::string luma;
        const std::string env = report::environment(luma);
        char line[64];
        std::snprintf(line, sizeof line, "environment: %s%s%s", env.c_str(), luma.empty() ? "" : env == "console" ? ", Luma3DS " : " ",
                      luma.c_str());
        session::logline(line);
    }
    if (!start.kept.empty())
        bottom::status("The last session did not end normally. Its logs: %s", start.kept.c_str() + std::strlen(kRoot) + 1);
    const bool romfs = R_SUCCEEDED(romfsInit());
    session::set_romfs(romfs);
    if (!session::offer_pending_reports(kGameDir)) {
        session::close_log();
        gfxExit();
        return 0;
    }
    g_to_log = true;
    red_start_say();
    gfxExit();
    if (std::atexit(at_end)) std::fprintf(stderr, "red: cannot register session exit handler\n");
    red::load_settings();
    return __real_main(argc, argv);
}
