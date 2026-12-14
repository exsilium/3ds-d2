// The bot port (issue #189): a controller outside the game plays it through this, for tests and
// their telemetry. Off unless a port number is given (the lane's D2_BOT_PORT, settings.txt's
// botport=): nothing listens otherwise, and nobody is asked who they are, so it is a development
// setting and never a build's default.
//
// The port is as small as it can be: the controller (tools/lab, TypeScript) reads and writes the
// game's memory and calls the game's own functions, at the addresses D2BS has for 1.14d
// (third_party/d2bs, D2Ptrs.h: they are this Game.exe's), and builds what a bot's scripts expect
// out of those.
//
// One controller at a time, over TCP, little-endian. A request is u32 length, u8 op, the op's
// words; an answer is u32 length, u8 status (0 ok), the op's words.
//   1 info                         -> version, the game's clock ms (u64), scratch va, scratch size, in game
//   2 read   va, n                 -> n bytes
//   3 write  va, bytes             ->
//   4 call   va, mask, eax ecx edx ebx esi edi (those in mask, bit 0 eax..), nargs, args  -> eax, edx
//   5 wait   ms                    -> the game's clock ms (u64), once it has moved on by ms
//   6 release                      -> ; the game runs on, and the next request is taken at a pump
//   7 batch  count, {u32 length, op, words}...  -> count, {u32 length, status, words}...
//   8 input  kind, a, b            -> ; 0 key down a, 1 key up a, 2 char a, 3 mouse to a,b,
//                                       4 mouse button (a: right, b: down)
//   9 read many  count, {va, n}... -> for each: u8 status, then its n bytes if 0 (sent as they are
//                                     read, with no copy of the whole kept: the console's heap is small)
//
// The game is held while the controller has the word: from its connecting, and after each
// answered wait, the message pump serves requests and nothing else until the next wait (or
// release). So a script's calls come between two frames, as D2BS's do inside the game's loop, and
// with the lane's virtual clock a run is the same each time. A controller silent for 30 s of host
// time is dropped and the game runs on.
#ifndef D2_GAME_BOT_PORT_H
#define D2_GAME_BOT_PORT_H

#include <cstdint>

namespace d2rt {
class Cpu;
}

namespace game {

// Listens on `port` (0: nothing). False when the socket could not be had. The sockets themselves
// are the caller's to have brought up (the console's service).
bool bot_port_listen(uint16_t port);
// From the message pump, on the game's own thread, where the game's code can be called.
void bot_port_pump(d2rt::Cpu &c);
// For the heartbeat: what the port did since the last asking (empty: nothing).
struct BotPortStats {
    uint32_t requests = 0, calls = 0, held_ms = 0;
    bool connected = false;
};
BotPortStats bot_port_take_stats();

}  // namespace game

#endif
