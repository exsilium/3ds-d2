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
//                                     (in the free way too, from version 2: done at one pump of the game's)
//   8 input  kind, a, b            -> ; 0 key down a, 1 key up a, 2 char a, 3 mouse to a,b,
//                                       4 mouse button (a: right, b: down)
//  13 packets                      -> count, {u16 length, bytes}...: what the game's client has received
//                                     since the last asking (the last 512 are kept; none while nobody is connected)
//  14 frame  [2]                   -> (with 2, from version 3: every second pixel of every second row)
//                                     width, height, 256 x (r, g, b), then width x height bytes, the top
//                                     row first: the picture the game last showed (0 x 0: none yet), for
//                                     a run's screenshots. Sent from the game's own picture, no copy kept.
//  15 log    what                 -> bytes of the game's log: what 0, its beginning (16 KiB at the most:
//                                     the session's line and the start's); what 1, the lines written since
//                                     the last asking (the last 128 KiB of them). A console's log is on its
//                                     card: this is how a run from another machine has the game's figures.
//  16 read many, the changed  count, {va, n | 0x80000000 if the controller has bytes of it, their sum}...
//                                  -> for each: u8 status (0 its n bytes follow, 1 not readable, 2 the same
//                                     as the sum says: no bytes). The sum is FNV-1a of the bytes. Version 3.
//  17 read runs, the changed  piece (a multiple of 256), reader (0..255), runs, {va, u16 pieces}...
//                                  -> for each piece, as op 16; the port remembers what each reader was
//                                     last sent, so no sums are sent. No runs: that reader's are forgotten.
//                                     Version 4.
//  20 read runs, the changed quarters  as op 17; a piece some of whose four quarters are as last sent
//                                     is answered 3, a byte of which quarters follow (bit 0 the first),
//                                     and those quarters. Version 5.
//  21 wait, then read the changed quarters  ms, then op 20's words -> the game's clock ms (u64), then
//                                     op 20's answer. The free way only. Version 6.
//  18 picture held  scale (1, 2, 4) -> width, height, 256 x (r, g, b): taken whole at a present and kept
//  19 picture's part  from, n       -> n bytes of it (n 0: it is let go). Version 4.
//  10 mode   0 held, 1 free        -> ; see "free" below
//  11 hold   ms                    -> ; free: the game waits while what belongs together is done
//  12 unhold                       -> ;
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
// The site that shows the port the packets the game's client receives (native_sites_table.h,
// bot_packets). False when the game's bytes there are not the ones expected.
bool install_bot_packets(d2rt::Cpu &c);
// The picture the game shows, at each present (the app's): where it is, for op 14. Its bits are the
// game's own (a DIB the game keeps); the palette is copied while a controller is there.
void bot_port_frame(const uint8_t *pixels, uint32_t width, uint32_t height, int32_t stride, const uint32_t *palette);
// A line of the game's log, from the app's writer of it (any thread), for op 15.
void bot_port_log(const char *line);
// No more listening, and a controller that is there is let go (the OPTIONS page's row turned off).
void bot_port_stop();
bool bot_port_listening();
// From the message pump, on the game's own thread, where the game's code can be called.
void bot_port_pump(d2rt::Cpu &c);
// The other way, for a game on the real clock (Azahar, the console): "free". Asked for by the
// controller (op 10, mode 1). A thread of the port's own then answers reads, and waits on the
// game's clock, beside the running game, as D2BS's scripts read beside it; calls, writes and input
// wait for the pump, which the game is held for and no longer. A script then reads memory that
// moves under it, and a run is not the same twice: the lane keeps the first way.
// The thread is the app's to start (its cores and priorities are the app's to know).
using BotPortThreadStart = bool (*)(void (*main)());
void bot_port_set_thread_start(BotPortThreadStart start);
// For the heartbeat: what the port did since the last asking (empty: nothing).
struct BotPortStats {
    uint32_t requests = 0, calls = 0, held_ms = 0;
    bool connected = false;
};
BotPortStats bot_port_take_stats();

}  // namespace game

#endif
