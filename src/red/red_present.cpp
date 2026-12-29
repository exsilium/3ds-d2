// The red build's frame to the port's presentation (issue #206; docs/red-parity.md, rows B2
// and D8). Redivivus' video driver hands its finished frame to RedPresent (patches/0005:
// 8 bits a pixel and the palette, as the AOT build's game hands its own), and the app's
// presentation takes it from there as it does for the AOT build (src/app/ctr_present.cpp): the
// stretch to the top screen, the render thread on the New 3DS's third core, the frame's pacing.
//
// What the presentation asks of the app around it (its Hooks) is answered with nothing yet:
// the bottom screen's view, screenshots, the INFO tab's figures, the 3D mode's depth tags, and
// what the AOT build does on its guest's account at each frame.
#include "app/ctr_present.h"

#include <3ds.h>

#include <cstdio>

#include "red/red_shell.h"
#include "red_core.h"

namespace {

void start()
{
    // SDL's own video driver set the screens up for itself (32 bits a pixel); the presentation
    // draws 16, as the AOT build's app asks at its start.
    gfxSetScreenFormat(GFX_TOP, GSP_RGB565_OES);
    gfxSetScreenFormat(GFX_BOTTOM, GSP_RGB565_OES);
    gfxSetDoubleBuffering(GFX_TOP, true);
    present::Hooks h;
    h.guest_frame = [](const rt::Frame &) {};
    h.before_stage = [](const rt::Frame &, uint64_t, present::PhaseMarks &) {};
    h.take_depth_tags = [](game::StereoTags &, bool) { return false; };
    h.arm_renderer_guard = [] { return false; };   // the frame is copied at once: the game draws the next into the same buffer
    h.lift_renderer_guard = [] {};
    h.copycheck_changed = [](uint32_t) {};
    h.stage_bottom = red::stage_bottom;
    h.draw_bottom_view = red::draw_bottom_view;
    h.take_shot_request = [] { return false; };
    h.save_shot = [](const present::StagedShot &) {};
    h.show_stats = [](float fps, float draw_ms, float worst_ms) {
        static unsigned n;
        if (n++ % 10 == 0) std::printf("red: frames: %.1f a second, %.1f ms to draw one, the longest gap %.0f ms\n", fps, draw_ms, worst_ms);
    };
    h.after_stage = [](const rt::Frame &, uint64_t, uint64_t, uint64_t, uint64_t) {};
    h.advance_guest_clock = [](uint32_t) {};
    h.show_status = [](const char *line) { std::printf("%s\n", line); };
    present::set_hooks(h);
    present::start_render_thread();
    std::printf("red: the port's presentation takes the game's frames; drawn on core %d\n", present::render_core());
}

}   // namespace

extern "C" int RedPresent(const unsigned char *pixels, int width, int height, int stride, int depth, const uint32_t *palette)
{
    if (depth != 8 || !pixels || !palette) return 0;   // (a cinematic's 32 bits: SDL's, until the port's player has them)
    static bool started;
    if (!started) {
        started = true;
        start();
    }
    red::frame_size(width, height);
    rt::Frame f{};
    f.pixels = pixels;
    f.width = (uint32_t)width;
    f.height = (uint32_t)height;
    f.stride = stride;
    f.palette = palette;
    present::present_frame(f);
    return 1;
}
