// The game's own walk, asked for by the pad (issue #208): the routine a left click on the ground
// ends in, called with a place on the screen and whether to run, and with nothing selected. So a
// walk is a walk: it cannot talk, open, pick up or attack, the cursor is not used for it, and the
// hero goes where the game's own path search takes him.
//
// Facts for Game.exe 1.14d (the routines' names are Redivivus's, third_party/redivivus; read from
// the game's code, none of theirs is here):
//   0x00462D00  ClickMap: fastcall (kind, x; y, mouse flags), ret 8. Kind 0 is the left button
//               going down; the flags' 8 (Ctrl) is "run, if there is stamina", 4 (Shift) "stand".
//               It takes the place on the screen to the world itself, and acts on the unit the
//               game has selected (the one under the cursor) if there is one.
//   0x00466FE0  ClearSelectedUnit: no unit is selected (until the game looks under the cursor
//               again at its next frame).
//   0x00462920  ClearRecursionClick: ClickMap takes a second call only after this (the game calls
//               it when the button goes up).
#ifndef D2_GAME_D2_WALK_H
#define D2_GAME_D2_WALK_H

namespace d2rt {
class Cpu;
}

namespace game {

// Walk (or run) towards the place x,y of the game's frame. From the game's own thread, between its
// frames (where the pad is read). False when there is no game to ask (the menus, another Game.exe).
bool game_walk_to(d2rt::Cpu &c, int x, int y, bool run);

}  // namespace game

#endif
