// The game's sockets as the port keeps them, for whichever core runs the game (issue #206: one code, two
// cores). The table of sockets by the game's handle and everything the port adds to them: host sockets
// that never block, a hosted game's own client as a connection inside the process, local wireless as a
// carrier (rt_net_link.h), the hello at the game's port plus one, the count of live sockets, the trace
// lines and the counts (issue #178, docs/network.md).
//
// Nothing here knows of a guest: handles are numbers, addresses the host's sockaddr_in, buffers the
// host's memory, and each call answers with a value and Winsock's error. The core that runs the game
// reads the game's arguments and writes its results where the game wants them: the compiled Game.exe's
// is rt_shims_net.cpp. It also gives the clock, the log and the wait (Host, below).
//
// One thread at a time, as the calls of the game's threads come (the guest lock, under the compiled
// Game.exe); what may be asked from any thread says so.
#pragma once

#include "runtime/rt_net_link.h"

#include <cstdint>
#include <functional>
#include <netinet/in.h>
#include <string>

namespace rt {
namespace net {

constexpr uint32_t kSocketError = 0xFFFFFFFFu;   // SOCKET_ERROR / INVALID_SOCKET

// What a call answers: its value, as Winsock's call returns it (kSocketError where it failed), and
// Winsock's error (WSAGetLastError's) where it failed; 0 where it did not, and the game's last error is
// then left as it was.
struct Result {
    uint32_t value;
    uint32_t error;
    Result(uint32_t v = 0, uint32_t e = 0) : value(v), error(e) {}
};

// What the core that runs the game gives (install, before the first call or line of the log).
struct Host {
    // The calling thread off its core for `ms`, inside the call: the game's other threads run meanwhile
    // and the call goes on after. A socket the call was about may be closed by then.
    std::function<void(uint32_t ms)> wait;
    // Whether `wait` gives the others their turn from inside a call. Where it can't (Box86, the lane's
    // two-process test: a shim can't be left midway) the hello's asker waits on its socket itself.
    std::function<bool()> waits_inside;
    // The game's clock, in milliseconds and in microseconds.
    uint64_t (*now_ms)() = nullptr;
    uint64_t (*now_us)() = nullptr;
    // One line for the log.
    void (*log)(const char *line) = nullptr;
};
void install(Host host);

// Off (the default) the embedding core fails the game's socket calls itself; on, they are the host's TCP
// sockets. trace_calls: each call in the log ("net: ..."). bring_up: called once, at the first socket the
// game asks for, to bring the network up (the console's socInit); false from it leaves the calls failing.
void enable(bool on, bool trace_calls, std::function<bool()> bring_up);
bool enabled();
// Local wireless: with a carrier, the game's sockets are streams over it and none is the host's; the game
// is given 10.255.0.<node> for each console's address. Null: the host's sockets again. The carrier
// outlives its use.
void set_link(link::Carrier *carrier);
// Whether a carrier given is used (true unless said otherwise): taken up when the game next has no
// socket open. From any thread.
void link_wanted(bool on);
// The sockets the game has live now (listening, connected or being connected). From any thread.
uint32_t sockets_open();
// This console's part in a network game: 0 none, 1 it hosts (the game listens), 2 it joined another's.
// From any thread.
int role();
// The hello: one line a host says of itself (no newline in it) to a console about to join. peer_hello:
// on a joined console, true once the host was asked, with its line, empty for a host that is not this
// port. From any thread.
void set_hello(const std::string &line);
bool peer_hello(std::string *line);
// No network game while on: the game is given no socket. take_refusal: true once after the game asked
// for one and was refused.
void refuse(bool on);
bool take_refusal();

// Local wireless on or off as it is wanted (link_wanted), taken up while the game has no live socket.
void link_sync();
// The game asks this machine's name (its TCP/IP menu, to show the host's address): the network is
// brought up, unless the sockets are local wireless's.
void name_asked();
// The address this machine's name gives, in network order: its own once the network is up or the
// sockets are local wireless's, the loopback address before.
uint32_t name_address();

// Winsock's calls, as the game means them. s: the game's handle. An address not given (null) is one the
// game's could not be read from: WSAEFAULT.
Result ws_socket(uint32_t af, uint32_t type);
Result ws_close(uint32_t s);
Result ws_bind(uint32_t s, const sockaddr_in *to);
Result ws_listen(uint32_t s, int backlog);
// The value is the new socket's handle; *from its other end's address.
Result ws_accept(uint32_t s, sockaddr_in *from);
Result ws_connect(uint32_t s, const sockaddr_in *to);
// Up to `len` bytes into buf; the value is how many. flags: Winsock's (2: MSG_PEEK).
Result ws_recv(uint32_t s, uint8_t *buf, uint32_t len, uint32_t flags);
Result ws_send(uint32_t s, const uint8_t *buf, uint32_t len);
// Winsock's fd_set: a count, then that many sockets (64 at most).
struct Set {
    uint32_t count = 0, socks[64] = {};
};
// in, out: the read, write and error sets. limit_ms: how long to wait for any (0: not at all, ~0: with
// no end). The value is how many are ready, and out says which; out is not written where the call fails.
Result ws_select(const Set in[3], uint64_t limit_ms, Set out[3]);
// cmd: Winsock's FIONBIO (*arg read: not 0 for a socket not to block) or FIONREAD (*arg written: the
// bytes there to read).
Result ws_ioctl(uint32_t s, uint32_t cmd, uint32_t *arg);
// level, name: Winsock's numbers. v: the option's value.
Result ws_setsockopt(uint32_t s, uint32_t level, uint32_t name, int v);
// getpeername (peer) or getsockname.
Result ws_name(uint32_t s, bool peer, sockaddr_in *out);

}  // namespace net
}  // namespace rt
