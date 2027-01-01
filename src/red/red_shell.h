// What the red build's own pieces of the port's shell say to each other (issue #206):
// src/red/red_app.cpp (the controls' turn in the game's pump, the bottom screen's state) and
// src/red/red_present.cpp (the frames to the presentation).
#pragma once
#include "app/ctr_present.h"

namespace game {
class Osk;
class SecondScreen;
}   // namespace game

namespace red {
void load_settings();
void install_panels(game::SecondScreen &screen);
void install_stash(game::SecondScreen &screen);
void install_extras(game::SecondScreen &screen);   // PlugY's extras (red_extras.cpp)
void install_events(game::SecondScreen &screen);   // the World Event and the Uber Quest (red_events.cpp)
void install_gold();                               // the gold pickup's native (red_gold.cpp)
void present(const rt::Frame &f);                                     // a frame to the presentation (red_present.cpp)
void frame_size(int width, int height);                               // each frame's, from RedPresent
void before_stage(const rt::Frame &f);                                // the frame to those that read it (the automap)
void stage_bottom(const rt::Frame &f);                                // the presentation's hooks
present::BottomDraw draw_bottom_view(const present::BottomFrame &frame);
void show_stats(float fps, float draw_ms, float worst_ms);            // the INFO tab's figures, once a second
game::SecondScreen &second_screen();                                 // the red build's objects (red_app.cpp),
game::Osk &keyboard();                                                // for the session's start (red_main.cpp)
}   // namespace red
