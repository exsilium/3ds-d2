// The top screen's modes as the OPTIONS page's rows say them (issues #170, #177): the wide mode
// and the 3D mode with its depth and its limit, followed at each frame by the thread that
// draws. The app's own, for both cores: it reads the second screen's rows, the console's model
// and the 3D slider, writes the presentation's options (ctr_present.h) and says a change in the
// log. What a core does on its own account at a change is its glue's, through the hooks.
#ifndef D2_APP_CTR_TOP_SCREEN_H
#define D2_APP_CTR_TOP_SCREEN_H

#include <cstdint>
#include <functional>

namespace game {
class SecondScreen;
}  // namespace game

namespace topscreen {

struct Hooks {
    // The cut-out modes' depth tags: 0 none wanted, 1 the cut-outs', 2 the full mode's. Each
    // core takes them where its game draws (the AOT build's natives, the red build's slots).
    std::function<void(int want)> depth_tags_want;
    // A change said to whoever keeps a trace of the frames (the AOT build's profiler run).
    std::function<void(const char *note)> trace_note;
};

void setup(game::SecondScreen *screen, const Hooks &hooks);

// The console's model, read once (0xFF: not known), and what it can show: the original 2DS has
// no 800-column mode (libctru's gfxSetWide does not check), and neither 2DS has a 3D screen.
uint8_t system_model();
bool wide_possible();
bool stereo_possible();

// Each frame, from the thread that draws: the rows as they are now, into the presentation.
void step();

}  // namespace topscreen

#endif
