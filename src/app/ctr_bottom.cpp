// The app's bottom screen: its view staged and drawn each frame, the startup
// console on it, the suspending panel, and the message path to it
// (src/app/ctr_bottom.h says what this unit is and what stays with the shell).
#include "app/ctr_bottom.h"

#include "app/ctr_session.h"   // session::logline (the log the messages also go to)
#include "app/ctr_stats.h"     // stats::system_line (a video's open and close in the log)
#include "game/osk.h"
#include "game/second_screen.h"

#include <3ds.h>

#include <cstdarg>
#include <cstdio>
#include <cstring>

extern "C" const uint8_t default_font_bin[];   // libctru's console font: 8x8, 1 bpp, bit 7 leftmost

namespace bottom {

namespace {

Shell g_shell;

// Until the game shows its first frame: one console, the startup messages,
// on the whole bottom screen from its top (issue #98; it had a statistics
// window above, which nothing wrote to any more). From then on the bottom
// screen is game::SecondScreen's (second_screen.h), drawn in pixels with
// each frame; the messages become its INFO tab. The game's end and a fatal
// message bring the console back (console_again).
PrintConsole g_log_con;
bool g_ss_active = false;     // the second screen owns the bottom framebuffer
bool g_bottom_double = false; // render thread: the bottom screen is double-buffered (second screen)
const uint16_t *g_bottom_shown = nullptr;   // render thread: then, the buffer it shows (screenshots)

// The staged view and whether it is drawn (the presentation's hooks).
game::BottomView g_bottom_staged;
bool g_bottom_draw = false;

// The suspending panel's state (the session's HOME trip times it).
bool g_panel_up = false;
uint64_t g_panel_at = 0;

// The first frame, the game's or a video's: the bottom screen is the second
// screen's from now on.
void second_screen_active()
{
    if (g_ss_active)
        return;
    g_ss_active = true;
    status("bottom screen: %s tab (tap the tabs to change)",
           g_shell.screen->tab() == game::BottomTab::Map && g_shell.screen->map_help() ? "help"
                                                                                        : game::bottom_tab_name(g_shell.screen->tab()));
}

}  // namespace

void setup(const Shell &shell) { g_shell = shell; }

void stage(const rt::Frame &f)
{
    // The first frame, the game's or a video's: the bottom screen is the second
    // screen's from now on.
    second_screen_active();
    if (f.yuv[0])
        g_shell.screen->set_video(f.video_name, f.video_ms, f.video_length_ms);
    g_bottom_draw = g_shell.screen->stage(g_bottom_staged, rt::now_ms());
    if (!f.yuv[0] && g_bottom_staged.kind == game::BottomView::kKeyboard)
        g_shell.osk->clear_dirty();
}

void video_event(const char *what)
{
    if (std::strcmp(what, "close") == 0)
        g_shell.screen->end_video();   // the tab as it was, with the game's next frame
    char sys[320];
    stats::system_line(sys, sizeof sys, std::strcmp(what, "open") ? " at video close" : " at video open");
    session::logline(sys);
}

present::BottomDraw draw_view(const present::BottomFrame &frame)
{
    present::BottomDraw r;
    r.double_buffered = g_bottom_double;
    if (!g_bottom_draw || g_bottom_staged.kind == game::BottomView::kNone)
        return r;
    // Double-buffered from the second screen's first draw: drawn in the
    // buffer not shown, so the screen never shows one half redrawn. Every
    // draw covers the whole screen.
    // The second buffer is linear memory; the .3dsx's 1 MiB linear heap may
    // not have it (Azahar: a null buffer). Single-buffered then, as before.
    static bool no_double = false;
    if (!g_bottom_double && !no_double) {
        gfxSetDoubleBuffering(GFX_BOTTOM, true);
        g_bottom_double = true;
        r.double_buffered = true;
        if (!gfxGetFramebuffer(GFX_BOTTOM, GFX_LEFT, nullptr, nullptr)) {
            gfxSetDoubleBuffering(GFX_BOTTOM, false);
            g_bottom_double = false;
            r.double_buffered = false;
            no_double = true;
            session::logline("bottom screen: no linear memory for a second buffer, single-buffered");
        }
    }
    uint16_t *bottom = (uint16_t *)gfxGetFramebuffer(GFX_BOTTOM, GFX_LEFT, nullptr, nullptr);
    if (!bottom)
        return r;
    // A cinematic's view (kVideo) uses neither the frame nor the palette.
    game::draw_bottom(bottom, g_bottom_staged, frame.pixels, frame.width, frame.height, frame.pal565, default_font_bin);
    g_bottom_shown = bottom;   // after the swap
    r.drawn = true;
    return r;
}

const uint16_t *shown_buffer()
{
    // The bottom screen as shown (issue #61): the buffer last drawn by the
    // second screen, or the text console's own. Read on the thread that draws
    // it, before its next draw (into the other buffer).
    const uint16_t *bottom = g_bottom_double ? g_bottom_shown
                                             : (const uint16_t *)gfxGetFramebuffer(GFX_BOTTOM, GFX_LEFT, nullptr, nullptr);
    if (gfxGetScreenFormat(GFX_BOTTOM) != GSP_RGB565_OES)
        bottom = nullptr;
    return bottom;
}

PrintConsole *log_console() { return &g_log_con; }

// A message for the screen: the startup console, or the INFO tab.
void screen_message(const char *s)
{
    if (g_ss_active)
        g_shell.screen->log(s);
    else {
        std::printf("%.*s\n", 39, s);   // the log window
        // Until the render thread presents frames, on the screen at once:
        // the console's text out of the CPU cache, and the bottom screen
        // presented. The console shows memory as it is; Azahar shows a
        // screen only once it is presented, and kept it black until the
        // first frame.
        if (!present::render_thread_running()) {
            gfxFlushBuffers();
            gfxScreenSwapBuffers(GFX_BOTTOM, false);
        }
    }
}

void status(const char *fmt, ...)
{
    char buf[256];
    va_list ap;
    va_start(ap, fmt);
    std::vsnprintf(buf, sizeof buf, fmt, ap);
    va_end(ap);
    screen_message(buf);
    session::logline(buf);
}

// A fatal message from the CPU backend (it exits right after): show it and
// the bottom screen back to the text console, over whatever the second
// screen drew (a fatal message, the game's end): single-buffered again, the
// consoles on the buffer shown, cleared.
void console_again()
{
    g_ss_active = false;
    if (g_bottom_double) {
        gfxSetDoubleBuffering(GFX_BOTTOM, false);
        g_bottom_double = false;
        g_bottom_shown = nullptr;
        u16 *fb = (u16 *)gfxGetFramebuffer(GFX_BOTTOM, GFX_LEFT, nullptr, nullptr);
        g_log_con.frameBuffer = fb;
    }
    // All of it: the consoles' clears left the bottom row of the second
    // screen's last picture (MAP's corner button) showing.
    std::memset(g_log_con.frameBuffer, 0, 320 * 240 * sizeof(u16));
    consoleSelect(&g_log_con);
    consoleClear();
}

void wait_render_idle()
{
    while (present::render_busy())
        svcSleepThread(1000000);
}

// The HOME button was pressed: the jump to the HOME menu takes ~5 s before
// the screens change, with the game's last frame up. The bottom screen says
// why, until the HOME menu has the screens. Drawn into the bottom's other
// buffer, so the screen as it was is one swap away on the way back. Only
// once the second screen is double-buffered (not over the startup console,
// which nothing would redraw). The top screen keeps the game's frame.
void show_suspending()
{
    g_panel_up = true;
    if (!g_bottom_double)
        return;
    wait_render_idle();   // no new frame starts meanwhile: only this thread (present) starts them
    gspWaitForVBlank1();  // the last frame's swap has taken: one swap per screen per frame
    uint16_t *fb = (uint16_t *)gfxGetFramebuffer(GFX_BOTTOM, GFX_LEFT, nullptr, nullptr);
    game::draw_suspending(fb, default_font_bin);
    gfxFlushBuffers();
    gfxScreenSwapBuffers(GFX_BOTTOM, false);
    gspWaitForVBlank1();  // on the glass before libctru takes the screens
    g_panel_at = present::host_us();
}

// Back from the HOME menu (or the jump did not happen): the bottom screen
// as it was, in the buffer behind the panel, and the second screen redraws
// it with the next frame anyway (apt_hook). At once: during a load or a
// cinematic no frame draws the bottom screen.
void hide_suspending()
{
    g_panel_up = false;
    if (!g_panel_at)
        return;
    wait_render_idle();
    gfxScreenSwapBuffers(GFX_BOTTOM, false);
}

bool panel_up() { return g_panel_up; }

uint64_t panel_at() { return g_panel_at; }

void reset_panel()
{
    g_panel_up = false;
    g_panel_at = 0;
}

}  // namespace bottom
