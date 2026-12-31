// The port's input into the red build's game (issue #206; include/red_core.h says what each
// call is). Redivivus' layer under the game keeps a Windows message queue of its own and fills
// it from SDL's events; these fill it from the port's controls instead, the way the layer's own
// scripted run does (UserScript.cpp): a mouse event is given to the layer as SDL would report
// it, so the cursor, the capture and the buttons' state are the layer's own doing, and a key is
// queued as the message it is with the key's state set.
//
// Compiled with the game (it reads the layer's own header), not into ctr-compat's library.
#include "Source/StormMac/Win32Posix/UserInternal.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "red_core.h"

using namespace Win32Posix;

namespace {

void (*g_pump)(void);
int g_x, g_y;   // the cursor, in the game's pixels, as the port last put it

Wnd* Main() {
    HWND hMain = MainWindow();
    return hMain ? WndFromHandle(hMain) : nullptr;
}

// ---- a test: input read from a file (a line a step: "<ms> move <x> <y>", "<ms> button
// <right 0|1> <down 0|1>", "<ms> key <vk> <down 0|1>", "<ms> char <code>"), the times from the
// first pump. sdmc:/3ds/3ds-d2/red/input.txt. It drives the calls above as the port's controls
// will, where the layer's own script goes round them.
struct TestStep { unsigned ms; char verb[8]; int a, b; };
TestStep g_steps[128];
int g_nsteps = -1, g_next;
Uint64 g_start;

void TestLoad() {
    g_nsteps = 0;
    FILE* f = fopen("/3ds/3ds-d2/red/input.txt", "r");
    if (!f) return;
    char line[128];
    while (g_nsteps < 128 && fgets(line, sizeof line, f)) {
        TestStep t = {};
        if (line[0] == '#' || sscanf(line, "%u %7s %d %d", &t.ms, t.verb, &t.a, &t.b) < 3) continue;
        g_steps[g_nsteps++] = t;
    }
    fclose(f);
    g_start = SDL_GetTicks();
    printf("red: input.txt: %d steps\n", g_nsteps);
}

void TestRun() {
    if (g_nsteps < 0) TestLoad();
    if (!red_input_ready()) return;
    const Uint64 now = SDL_GetTicks() - g_start;
    while (g_next < g_nsteps && g_steps[g_next].ms <= now) {
        const TestStep& t = g_steps[g_next++];
        if (!strcmp(t.verb, "move")) red_input_mouse_move(t.a, t.b);
        else if (!strcmp(t.verb, "button")) red_input_button(t.a, t.b);
        else if (!strcmp(t.verb, "key")) red_input_key((uint8_t)t.a, t.b);
        else if (!strcmp(t.verb, "char")) red_input_char((uint32_t)t.a);
        printf("red: input.txt %u ms: %s %d %d\n", (unsigned)now, t.verb, t.a, t.b);
    }
}

}  // namespace

extern "C" int red_input_ready(void) { return Main() != nullptr; }

extern "C" void red_input_mouse_move(int x, int y) {
    Wnd* pWnd = Main();
    if (!pWnd) return;
    g_x = x; g_y = y;
    float fX, fY;
    ClientToSdl(pWnd, x, y, &fX, &fY);
    SDL_Event tEvent;
    SDL_zero(tEvent);
    tEvent.type = SDL_EVENT_MOUSE_MOTION;
    tEvent.motion.windowID = pWnd->nSdlId;
    tEvent.motion.x = fX;
    tEvent.motion.y = fY;
    TranslateSdlEvent(tEvent);
}

extern "C" void red_input_button(int right, int down) {
    Wnd* pWnd = Main();
    if (!pWnd) return;
    float fX, fY;
    ClientToSdl(pWnd, g_x, g_y, &fX, &fY);
    SDL_Event tEvent;
    SDL_zero(tEvent);
    tEvent.type = down ? SDL_EVENT_MOUSE_BUTTON_DOWN : SDL_EVENT_MOUSE_BUTTON_UP;
    tEvent.button.windowID = pWnd->nSdlId;
    tEvent.button.button = right ? SDL_BUTTON_RIGHT : SDL_BUTTON_LEFT;
    tEvent.button.down = down != 0;
    tEvent.button.clicks = 1;
    tEvent.button.x = fX;
    tEvent.button.y = fY;
    TranslateSdlEvent(tEvent);
}

extern "C" void red_set_key(uint8_t vk, int down) { SetAsyncKey(vk, down != 0); }

extern "C" void red_input_key(uint8_t vk, int down) {
    HWND hMain = MainWindow();
    if (!hMain) return;
    const bool bAlt = vk == 0x12 /* VK_MENU */ || (GetAsyncKeyState(0x12) & 0x8000);
    SetAsyncKey(vk, down != 0);
    // lParam as Windows has it: the repeat count, and on a release the "was down" and
    // "transition" bits; with Alt held the context bit.
    LPARAM lParam = 1 | (down ? 0 : (LPARAM)0xC0000000u) | (bAlt ? (LPARAM)0x20000000u : 0);
    Post(hMain, bAlt ? (down ? kWmSysKeyDown : kWmSysKeyUp) : (down ? kWmKeyDown : kWmKeyUp), vk, lParam);
    if (down && !bAlt && (vk == 0x0D || vk == 0x1B || vk == 0x08)) Post(hMain, kWmChar, vk, 1);
}

extern "C" void red_input_char(uint32_t ch) {
    HWND hMain = MainWindow();
    if (hMain) Post(hMain, kWmChar, (WPARAM)ch, 1);
}

extern "C" int red_take_input_message(uint32_t* message, uint32_t* wparam, uint32_t* lparam) {
    MSG tMsg;
    // (PeekMessageA pumps SDL and the port first, as the game's own loop does.)
    if (!PeekMessageA(&tMsg, nullptr, 0x0100, 0x0108, 1 /* PM_REMOVE */) && !PeekMessageA(&tMsg, nullptr, 0x0200, 0x0209, 1)) return 0;
    *message = tMsg.message;
    *wparam = (uint32_t)tMsg.wParam;
    *lparam = (uint32_t)tMsg.lParam;
    return 1;
}

extern "C" int red_quit_pending(void) { return Win32Posix_QuitPending() ? 1 : 0; }

extern "C" void red_request_quit(void) { PostQuitMessage(0); }

extern "C" void red_set_pump(void (*pump)(void)) { g_pump = pump; }

extern "C" void RedPump(void) {
    TestRun();
    if (g_pump) g_pump();
}
