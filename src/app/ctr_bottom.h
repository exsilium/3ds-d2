// The app's bottom screen: its view staged and drawn each frame, the startup
// console on it, the suspending panel, and the message path to it
// (src/app/ctr_bottom.cpp).
//
// Moved out of src/app/ctr_game.cpp (issue #206): the bottom screen is one
// screen for both of the port's game cores, so what owns its framebuffer
// stands here, on its own, knowing nothing of the guest (no d2rt::Cpu, no
// plugy; of the game only second_screen.h, which the red build compiles as it
// is). The shell (ctr_game.cpp) hands over the second screen and the keyboard
// (Shell), set once in setup() before the first frame; the presentation
// (ctr_present.cpp) reaches the view through its stage_bottom and
// draw_bottom_view hooks, which the shell answers with this unit's entry
// points.
//
// Until the game shows its first frame the bottom screen is one console, the
// startup messages on the whole of it (screen_message); from then on it is
// game::SecondScreen's, drawn in pixels with each frame (stage, draw_view),
// and the messages become its INFO tab. The game's end and a fatal message
// bring the console back (console_again). While the HOME menu takes the
// screens, the suspending panel says why (show_suspending, hide_suspending).
#ifndef D2_APP_CTR_BOTTOM_H
#define D2_APP_CTR_BOTTOM_H

#include "app/ctr_present.h"   // present::BottomFrame, present::BottomDraw (the presentation's hooks)

#include <3ds.h>   // PrintConsole (the startup console)

#include <cstdint>

namespace game {
class Osk;
class SecondScreen;
}  // namespace game

namespace bottom {

// The objects the unit works on, owned by the shell (ctr_game.cpp) and handed
// over once, before the first frame.
struct Shell {
    game::SecondScreen *screen = nullptr;
    game::Osk *osk = nullptr;
};

// The shell's objects, once, before the first frame.
void setup(const Shell &shell);

// The bottom screen's view for the frame being staged (the presentation's
// stage_bottom hook): the first frame makes the second screen own the bottom
// screen, a cinematic sets its panel, the view is staged. Game thread.
void stage(const rt::Frame &f);
// A cinematic's "open" or "close" (rt::RunOptions::video_event): at its close the bottom screen
// has its tab again with the game's next frame; either way the system's line goes to the log.
void video_event(const char *what);
// The staged view drawn into the bottom screen (the presentation's
// draw_bottom_view hook). Render thread, or the game's with no render thread.
present::BottomDraw draw_view(const present::BottomFrame &frame);

// The bottom screen as shown, for a screenshot: the buffer the second screen
// last drew (double-buffered), or the console's own; null when the bottom
// screen is not RGB565. Read on the thread that draws it.
const uint16_t *shown_buffer();

// The startup console on the bottom screen (main's consoleInit, the report's
// Host).
PrintConsole *log_console();

// A message for the screen: the startup console, or the INFO tab.
void screen_message(const char *s);
// A message for the screen and the log (status).
void status(const char *fmt, ...);

// The bottom screen back to the text console, over whatever the second screen
// drew (a fatal message, the game's end): single-buffered again, the console
// on the buffer shown, cleared.
void console_again();

// The HOME button was pressed: the panel saying why, drawn into the bottom
// screen's other buffer. Only once the second screen is double-buffered (not
// over the startup console, which nothing would redraw).
void show_suspending();
// Back from the HOME menu (or the jump did not happen): the bottom screen as
// it was, in the buffer behind the panel.
void hide_suspending();
// Whether the suspending panel is up (the session's service reads it).
bool panel_up();
// The panel's timestamp, for the HOME trip's log line (0: none drawn).
uint64_t panel_at();
// The panel's state forgotten (a HOME trip ended).
void reset_panel();

// Wait for the render thread to be idle (no frame being presented): before
// the bottom screen is drawn into by hand (the suspending panel) or taken
// away (the HOME menu). No new frame starts meanwhile: only the presenting
// thread starts them, and it is the one in aptMainLoop.
void wait_render_idle();

}  // namespace bottom

#endif
