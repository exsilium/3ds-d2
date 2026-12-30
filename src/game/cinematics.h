// Diablo II's cinematics, played natively (cinematics.cpp). Install after
// linking, before the game runs (rt::RunOptions::install_native). Returns 1
// if installed; a different Game.exe is left as it was (no videos).
#ifndef D2_GAME_CINEMATICS_H
#define D2_GAME_CINEMATICS_H

#include <cstdint>
#include <string>

namespace d2rt { struct Cpu; }

namespace game {

// play false: the code is installed (the AOT code is compiled with it, issue
// #138) but answers as the game's own stubs do: no video is played.
int install_cinematics(d2rt::Cpu &c, bool play = true);

// A cinematic is playing (from its open to its last frame or skip).
bool cinematic_playing();

// The player itself, for the core's own way from the game's video call (cinematics_aot.cpp's
// natives; the red build's hook): a video opened by the name the game asks for it by (false:
// not there, or it cannot be played; the game goes on as after one), then stepped until it is
// over. A step shows the frames that are due and answers the milliseconds to wait before the
// next, or less than zero once the video has ended or was skipped.
bool cinematic_open(const std::string &name, unsigned mode);
int cinematic_step();

// The host's own clock in microseconds, for what a frame's decoding costs (the game's clock may
// be a virtual one): each core's glue has it.
uint64_t cinematic_host_us();

}  // namespace game

#endif
