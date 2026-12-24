// A sprite missing at its draw, asked for in the background (issue #183).
//
// D2CMP's fetch (0x6001f0: the sprite's description, a "only if it is there" flag, a third
// argument) looks the sprite up in its table and, with no entry for it (0x600445), reads and
// decodes its file there and then (0x5ffe90), on the thread that asked: the frame's, in the
// middle of a draw. With the cache full and sprites leaving and coming back, one such path was
// 3,800 sprite groups and 68 s of a 68 min session, 18 ms each, frames of 300 to 480 ms among
// them (the console, 2026-12-11, the Chaos Sanctuary).
//
// The game has the other way already: 0x6004e0 asks for the sprite in the background (its file
// read by the read thread, decoded in the read's callback), and the fetch answers 0 for an entry
// still loading, which every draw site takes as "leave this piece out". A monster's modes are
// asked for so as it arrives (monster_pace.h).
//
// So at 0x600445 a native looks at who asked: for a fetch of a monster's sprite from one of the
// draw's own sites (draw_miss.cpp's list), on the frame's thread, it asks for the sprite in the
// background and the fetch answers 0; the piece is drawn from the frame its sprite is there. Any
// other fetch reads and decodes as before: the background request takes a player's or a monster's
// sprite only, and the player is never left out.
#ifndef D2_GAME_DRAW_MISS_H
#define D2_GAME_DRAW_MISS_H

#include <string>
#include <vector>

namespace d2rt { struct Cpu; }

namespace game {

// A class's sprites loaded before its monsters come (0x46f870, the Throne's waves: issue #190) go
// the same way, kept at the miss and asked for in the background over the frames after
// (draw_miss.cpp). Off: read at once in the one frame, as the game does. Before install_draw_miss.
void set_class_ahead(bool on);

// After linking. `on` false: the site alone, every miss read at once as the game does. False,
// changing nothing, on a different Game.exe.
bool install_draw_miss(d2rt::Cpu &c, bool on = true);
// At each frame presented, on the frame's thread: the sprites asked for are looked for again, so the
// heartbeat's line can say how long their pieces were left out.
void draw_miss_frame(d2rt::Cpu &c);
// The heartbeat's line (none when the window had no miss).
std::vector<std::string> draw_miss_lines();

}  // namespace game

#endif
