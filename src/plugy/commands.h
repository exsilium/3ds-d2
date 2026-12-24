// PlugY's commands (issue #175; Commands.cpp): lines typed into the game's
// chat that PlugY takes for itself. The stash's (/renamepage, /setindex,
// /setmainindex, /resetindex, /insertpage, /deletepage, /swappage,
// /togglepage and their short forms), /save, /renamechar, /page, /dlm,
// /dml, /dl, /dm and /listcube. Left out with the windowed mode:
// /lockmouse and /unlockmouse. Derived from PlugY v14.03 (GPL-3.0).
#ifndef D2_PLUGY_COMMANDS_H
#define D2_PLUGY_COMMANDS_H

#include "runtime/cpu.h"

#include <cstdint>
#include <string>

namespace plugy {

// The site; false if the game's bytes are not the expected.
bool install_commands(d2rt::Cpu &c);
// The GAMEPLAY row; off, the game takes every line as its own.
void set_commands(bool on);

// updatingConst.h's US_SAVE and US_RENAME, by the server's frame (stash.cpp's stash_frame); true if the
// command was one of them. ch: the server's player.
enum : uint32_t { kSaveGame = 0x24, kRenameChar = 0x28 };
bool commands_server(d2rt::Cpu &c, uint32_t game, uint32_t ch, uint32_t command, const std::string &text);

}  // namespace plugy

#endif
