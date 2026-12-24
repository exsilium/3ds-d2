// WS2_32 / WSOCK32. Off (the default): Winsock starts, the host has a name
// and a loopback address, and every socket call fails with "network down";
// the game probes its TCP/IP support at startup and carries on without it
// (single player and the local menus need no network). On (rt::net_enable,
// issue #178): the game's sockets are the host's, over POSIX calls that
// both the Linux lane and libctru's soc:U have. The game uses TCP alone.
//
// A host socket is never blocking. A call the guest means to block (accept,
// recv, send, connect, select) asks without waiting and sleeps the guest
// thread a few milliseconds between tries (sleep_guest): the other guest
// threads run meanwhile, on either scheduler, and the game's 25 frames a
// second do not notice the 2 ms.
//
// Imported by ordinal, so each function is registered under its ordinal and
// its name.
//
// DSOUND lives here too for now: DirectSoundCreate reports "no driver" and
// the game runs silent until an ndsp-backed sink exists.
#include "runtime/rt_cpu_aot.h"
#include "runtime/rt_host.h"
#include "runtime/rt_layout.h"
#include "runtime/rt_net_link.h"

#include "runtime/bridge.h"
#include "runtime/cpu.h"
#include "runtime/guest_scratch.h"

#include <arpa/inet.h>
#include <atomic>
#include <cerrno>
#include <cstdarg>
#include <functional>
#include <cstdio>
#include <cstring>
#include <deque>
#include <fcntl.h>
#include <map>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <string>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <unistd.h>

using namespace d2rt;

namespace rt {
namespace {

constexpr uint32_t kSocketError = 0xFFFFFFFFu;   // SOCKET_ERROR / INVALID_SOCKET
constexpr uint32_t WSAENOTSOCK = 10038, WSAENETDOWN = 10050, WSAEINVAL = 10022;

uint32_t g_hostent = 0;     // guest hostent for 127.0.0.1, built on first use
uint32_t g_ntoa_buf = 0;    // inet_ntoa's static buffer (16 bytes)

uint32_t bswap16(uint32_t v) { return ((v & 0xFF) << 8) | ((v >> 8) & 0xFF); }
uint32_t bswap32(uint32_t v) { return (v >> 24) | ((v >> 8) & 0xFF00) | ((v << 8) & 0xFF0000) | (v << 24); }

uint32_t fail(Cpu &c, uint32_t err)
{
    set_last_error(c, err);   // WSAGetLastError reads the thread's last error, as on Windows
    return kSocketError;
}

// ---- the host's sockets (rt::net_enable) ------------------------------------------------------
constexpr uint32_t WSAEWOULDBLOCK = 10035, WSAETIMEDOUT = 10060, WSAECONNREFUSED = 10061, WSAECONNRESET = 10054,
                   WSAEADDRINUSE = 10048, WSAEINPROGRESS = 10036, WSAEISCONN = 10056, WSAENOTCONN = 10057,
                   WSAECONNABORTED = 10053, WSAEHOSTUNREACH = 10065, WSAENETUNREACH = 10051, WSAEMFILE = 10024,
                   WSAEFAULT = 10014;
constexpr uint32_t kPollMs = 2;          // a blocked call's sleep between tries
constexpr uint32_t kSelectMs = 4;        // and a waiting select's: the game's server steps every 40 ms
constexpr uint32_t kConnectMs = 10000;   // a blocking connect gives up after this long

std::atomic<bool> g_net_on{false}, g_net_trace{false};
std::function<bool()> g_net_up;   // the embedder's: the network brought up at the first socket (the console's socInit)
bool g_net_is_up = false;
struct Sock {
    int fd = -1;             // the host's; -1 for an end of a connection inside this process
    bool nonblock = false;   // as the guest set it (FIONBIO); the host's fd never blocks
    uint32_t rcv_ms = 0;     // SO_RCVTIMEO, 0 none
    uint16_t port = 0;       // bound to (host order), and listening
    bool listening = false;
    // A hosted game's own client connects to its own server. That connection is made here, of two ends
    // and their bytes in memory, not through the network: the console's sockets gave the server's end an
    // end of file at once (Azahar), a console's Wi-Fi may not turn its own address round, and the host
    // would pay the network for every packet of its own.
    bool inside = false;
    uint32_t peer = 0;            // the other end's handle
    bool peer_gone = false;       // the other end was closed
    std::deque<uint8_t> rx;       // what the other end sent and this one has not taken
    std::deque<uint32_t> waiting; // a listener's: the server's ends not accepted yet
    // An end whose other end is a console nearby (rt::net_set_link, local wireless): a stream of
    // rt_net_link's. It is kept as an end inside the process is (inside, rx, peer_gone), links_pump
    // moving what arrives into rx; -1: not one.
    int link = -1;
    // Listening, connected, or being connected. A socket whose connect failed is not: the game leaves
    // such a one open at its menu (it never closes it), and it is no network game.
    bool live = false;
};
// Local wireless (issue #178): the carrier's streams, this console's node, and the addresses the game
// is given for the nodes: 10.255.0.<node>, which no home network hands out.
link::Links *g_links = nullptr;
link::Carrier *g_carrier = nullptr;
std::atomic<bool> g_link_wanted{true};
// This console's node; before it is in a network, the host's (the address the TCP/IP menu shows is then
// the one the others are to join).
uint16_t link_node()
{
    const uint16_t n = g_carrier ? g_carrier->node() : 0;
    return n ? n : 1;
}
constexpr uint32_t kLinkNet = 0x0AFF0000u;
std::map<uint32_t, Sock> g_socks;   // guest SOCKET -> the host's; under the guest lock, as every shim runs
uint32_t g_next_sock = 0x100;

void trace(const char *fmt, ...) __attribute__((format(printf, 1, 2)));
void trace(const char *fmt, ...)
{
    if (!g_net_trace.load(std::memory_order_relaxed))
        return;
    char line[200];
    va_list ap;
    va_start(ap, fmt);
    std::vsnprintf(line, sizeof line, fmt, ap);
    va_end(ap);
    logf("net: %s", line);
}

// What the game asks of the sockets, said every ten seconds while it asks anything: a thread of the game's
// that asks again and again without waiting (a select with no time, a recv on a socket it set not to
// block) is seen here.
struct NetStats {
    uint32_t select = 0, select_now = 0, select_pass = 0, select_ms = 0, select_host_ms = 0, select_asked_ms = 0, recv = 0, recv_none = 0, send = 0, accept_none = 0, host_calls = 0;
    uint64_t since_us = 0;
} g_stats;
void stats_beat()
{
    const uint64_t now = now_us();
    if (!g_stats.since_us)
        g_stats.since_us = now;
    if (now - g_stats.since_us < 10000000)
        return;
    logf("net: select's %u passes took %u ms on the game's clock, %u ms on the host's, of %u ms asked", (unsigned)g_stats.select_pass,
         (unsigned)g_stats.select_ms, (unsigned)g_stats.select_host_ms, (unsigned)g_stats.select_asked_ms);
    logf("net: in %u ms: select %u (%u with no time to wait), recv %u (%u with nothing there), send %u, accept with none %u; the host's "
         "sockets asked %u times",
         (unsigned)((now - g_stats.since_us) / 1000), (unsigned)g_stats.select, (unsigned)g_stats.select_now, (unsigned)g_stats.recv,
         (unsigned)g_stats.recv_none, (unsigned)g_stats.send, (unsigned)g_stats.accept_none, (unsigned)g_stats.host_calls);
    g_stats = NetStats();
    g_stats.since_us = now;
}
// A call that found nothing and was not to wait gives the other guest threads their turn before it
// returns: the game's threads ask in loops, and under one guest thread at a time a loop that never waits
// keeps the frame's thread from running (the console: a hosted game at 4 to 18 frames a second, the
// frame's thread ready and not run for half of every ten seconds).
// How long a waiting call has waited: the game's clock since it began, and no less than the sleeps it has
// asked for. A sleep ends when the thread next runs, so behind a busy frame's thread the clock is the
// one that is right (counted in sleeps alone, a select asked for 100 ms outlasted the two seconds the
// game gives its server's thread to end at Save and Exit: the console's data abort); where the clock
// stands still between a thread's sleeps the count is.
uint32_t waited_ms(uint64_t from_ms, uint32_t slept_ms)
{
    const uint64_t by_clock = now_ms() - from_ms;
    return by_clock > slept_ms ? (uint32_t)(by_clock > 0x7fffffff ? 0x7fffffff : by_clock) : slept_ms;
}

// The calling thread off the core for `ms`, inside the call. A sleep asked of the scheduler from a shim
// only marks the thread: it leaves the core when the shim returns. So under the compiled code's CPU,
// whose threads have host stacks of their own, the thread is switched away from here and the call goes
// on when the scheduler runs it again. (Without that the loops below never waited: a select asked for
// 100 ms made its 25 tries at once, 7,200 calls a second into the host's sockets, and the server's
// thread had the core for seven seconds of every ten.) Under Box86 (the lane's two-process test) a shim
// can't be left midway: the tries are made at once there and the one sleep is taken at the return.
void wait_guest(Cpu &c, uint32_t ms)
{
    // On the virtual clock (the lanes) a sleeper wakes only when no thread can run, and the frame's
    // thread, waiting for the server in a loop of its own, always can: a turn given up is the wait there.
    sleep_guest(real_clock() ? ms : 0);
    if (!d2rt::cpu_is_aot(c))
        return;
    // The scheduler takes a run that ended inside a call for a slice that ran out (the Bridge names a
    // yield only at a call's return), which leaves the thread as the sleep marked it; the sleep's own
    // yield request is served at this call's return, one more turn given up.
    d2rt::cpu_aot_yield_inside(c);
}

void nothing_there(Cpu &c)
{
    wait_guest(c, 1);
}

uint32_t wsa_of(int e)
{
    switch (e) {
    case EWOULDBLOCK: return WSAEWOULDBLOCK;
#if EAGAIN != EWOULDBLOCK
    case EAGAIN: return WSAEWOULDBLOCK;
#endif
    case EINPROGRESS: return WSAEWOULDBLOCK;   // a non-blocking connect under way, as Winsock says it
    case EALREADY: return WSAEINPROGRESS;
    case ECONNREFUSED: return WSAECONNREFUSED;
    case ECONNRESET: return WSAECONNRESET;
    case EPIPE: return WSAECONNRESET;
    case ECONNABORTED: return WSAECONNABORTED;
    case EADDRINUSE: return WSAEADDRINUSE;
    case EISCONN: return WSAEISCONN;
    case ENOTCONN: return WSAENOTCONN;
    case ETIMEDOUT: return WSAETIMEDOUT;
    case EHOSTUNREACH: return WSAEHOSTUNREACH;
    case ENETUNREACH: return WSAENETUNREACH;
    case EMFILE: return WSAEMFILE;
    case EBADF: return WSAENOTSOCK;
    case EFAULT: return WSAEFAULT;
    case EINVAL: return WSAEINVAL;
    default: return WSAENETDOWN;
    }
}

Sock *sock_of(Cpu &c, uint32_t s)
{
    const auto it = g_socks.find(s);
    if (it == g_socks.end()) {
        set_last_error(c, WSAENOTSOCK);
        return nullptr;
    }
    return &it->second;
}

bool set_nonblocking(int fd)
{
    const int flags = ::fcntl(fd, F_GETFL, 0);
    return flags >= 0 && ::fcntl(fd, F_SETFL, flags | O_NONBLOCK) == 0;
}
// How many sockets the game has open, for the embedder (rt::net_sockets_open): a network game is on
// while it has any, and the console is then not to sleep or leave for the HOME menu.
std::atomic<uint32_t> g_socks_open{0};
uint32_t live_socks()
{
    uint32_t n = 0;
    for (const auto &kv : g_socks)
        n += kv.second.live;
    return n;
}
// And what this console is in it (rt::net_role): 1 the host (it listens), 2 joined to another's.
std::atomic<int> g_net_role{0};
// The embedder's word against network games (rt::net_refuse): while set, the game gets no socket.
std::atomic<bool> g_net_refused{false}, g_net_refusal_met{false};
void note_socks()
{
    uint32_t live = 0;
    bool hosting = false;
    for (const auto &kv : g_socks) {
        live += kv.second.live;
        hosting = hosting || (kv.second.live && kv.second.listening);
    }
    g_socks_open.store(live, std::memory_order_relaxed);
    g_net_role.store(hosting ? 1 : live ? 2 : 0, std::memory_order_relaxed);

}

uint32_t new_sock(int fd)
{
    set_nonblocking(fd);
    const uint32_t s = g_next_sock;
    g_next_sock += 4;   // Winsock's handles are multiples of four
    g_socks[s].fd = fd;
    note_socks();
    return s;
}

// Winsock's sockaddr_in in guest memory: family (16 bits, little-endian), port and address in network order.
bool read_addr(Cpu &c, uint32_t va, uint32_t len, sockaddr_in &out)
{
    uint8_t b[8] = {};
    if (!va || len < 8 || !c.read(va, b, 8))
        return false;
    std::memset(&out, 0, sizeof out);
    out.sin_family = AF_INET;
    std::memcpy(&out.sin_port, b + 2, 2);
    std::memcpy(&out.sin_addr.s_addr, b + 4, 4);
    return (b[0] | b[1] << 8) == 2;
}
void write_addr(Cpu &c, uint32_t va, uint32_t len_va, const sockaddr_in &in)
{
    uint8_t b[16] = {2, 0};
    std::memcpy(b + 2, &in.sin_port, 2);
    std::memcpy(b + 4, &in.sin_addr.s_addr, 4);
    uint32_t room = len_va ? c.read_u32(len_va) : 16;
    if (room > 16)
        room = 16;
    if (va)
        c.write(va, b, room);
    if (len_va)
        c.write_u32(len_va, 16);
}

bool readable(int fd, short what)
{
    pollfd p{fd, what, 0};
    return ::poll(&p, 1, 0) > 0 && (p.revents & (what | POLLERR | POLLHUP));
}

// This machine's address on its network, in network order (0: none found): what the game shows a host to
// give the others. A UDP socket "connected" to an address outside sends nothing and names the interface.
// Local wireless on or off as it is wanted (net_link_wanted), taken up while the game has no socket:
// at the TCP/IP menu's first question, not in the middle of a game.
void link_sync();

uint32_t own_address()
{
    link_sync();
    if (g_links)   // on a local wireless network: this console's place in it
        return htonl(kLinkNet | link_node());
    uint32_t ip = 0;
#ifdef __3DS__
    ip = (uint32_t)gethostid();
    if (ip == 0xFFFFFFFFu)   // none given (Azahar gives this): asked of a socket, below
        ip = 0;
#endif
    if (!ip) {
        const int fd = ::socket(AF_INET, SOCK_DGRAM, 0);
        if (fd >= 0) {
            sockaddr_in to{};
            to.sin_family = AF_INET;
            to.sin_port = htons(9);
            to.sin_addr.s_addr = htonl(0x0a000001);   // 10.0.0.1: no packet is sent
            sockaddr_in me{};
            socklen_t n = sizeof me;
            if (::connect(fd, (sockaddr *)&to, sizeof to) == 0 && ::getsockname(fd, (sockaddr *)&me, &n) == 0)
                ip = me.sin_addr.s_addr;
            ::close(fd);
        }
    }
    return ip ? ip : 0x0100007Fu;
}

// The network brought up, once: at the first socket, or when the game asks this machine's name (its
// TCP/IP menu, to show the host's address; the lookup at the game's start asks no name and brings nothing up).
bool ensure_up()
{
    if (!g_net_is_up) {
        g_net_is_up = !g_net_up || g_net_up();
        logf("net: %s", g_net_is_up ? "the network is up" : "the network could not be brought up");
    }
    return g_net_is_up;
}

// ---- the hello (rt::net_set_hello) --------------------------------------------------------------
// What a host says of itself to a console about to join, beside the game's own connection: one line,
// given by the embedder (this port, its version, the rows that are the game's rules). It is served at
// the game's port plus one, over the host's sockets or the local wireless streams, and asked for by a
// joining console before its first connect; a host that is not this port (the PC's game) answers
// nothing there, and the joiner then knows to send it nothing but the game's own packets.
std::atomic_flag g_hello_lock = ATOMIC_FLAG_INIT;
std::string g_hello_mine;                 // under g_hello_lock
std::string g_hello_peer;                 // under g_hello_lock
std::atomic<bool> g_hello_known{false};   // a host was asked (whatever it said)
uint32_t g_hello_of = 0;                  // which: its address, or its node
uint64_t g_hello_at = 0;                  // and when: the game connects twice to join, and asks once
constexpr uint64_t kHelloKeepMs = 120000;
bool hello_have(uint32_t of)
{
    const bool have = g_hello_known.load(std::memory_order_relaxed) && g_hello_of == of && now_ms() - g_hello_at < kHelloKeepMs;
    g_hello_of = of;
    g_hello_at = now_ms();
    return have;
}
int g_hello_fd = -1;                      // the host's listener, over the host's sockets
uint16_t g_hello_port = 0;                // where it is served (0: not hosting)
uint64_t g_hello_asked_ms = 0;
constexpr uint32_t kHelloWaitMs = 1500, kHelloEveryMs = 100;

std::string hello_mine()
{
    while (g_hello_lock.test_and_set(std::memory_order_acquire)) {}
    const std::string s = g_hello_mine;
    g_hello_lock.clear(std::memory_order_release);
    return s + "\n";
}
void hello_set_peer(const std::string &line)
{
    while (g_hello_lock.test_and_set(std::memory_order_acquire)) {}
    g_hello_peer = line;
    g_hello_lock.clear(std::memory_order_release);
    g_hello_known.store(true, std::memory_order_relaxed);
    trace("hello: the host says \"%s\"", line.c_str());
}
void hello_open(uint16_t game_port)
{
    g_hello_port = (uint16_t)(game_port + 1);
    if (g_links)
        return;   // served over the streams (links_pump)
    g_hello_fd = ::socket(AF_INET, SOCK_STREAM, 0);
    if (g_hello_fd < 0)
        return;
    const int one = 1;
    ::setsockopt(g_hello_fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    sockaddr_in a{};
    a.sin_family = AF_INET;
    a.sin_port = htons(g_hello_port);
    a.sin_addr.s_addr = htonl(INADDR_ANY);
    if (::bind(g_hello_fd, (sockaddr *)&a, sizeof a) != 0 || ::listen(g_hello_fd, 4) != 0 || !set_nonblocking(g_hello_fd)) {
        trace("hello: no listener at port %u (errno %d)", (unsigned)g_hello_port, errno);
        ::close(g_hello_fd);
        g_hello_fd = -1;
    }
}
void hello_close()
{
    if (g_hello_fd >= 0)
        ::close(g_hello_fd);
    if (g_links && g_hello_port)
        g_links->listen(g_hello_port, false);
    g_hello_fd = -1;
    g_hello_port = 0;
}
// The host's side: whoever asked is told and the connection closed.
void hello_serve()
{
    if (!g_hello_port)
        return;
    if (g_links) {
        g_links->listen(g_hello_port, true);
        for (int id; (id = g_links->accept(g_hello_port)) >= 0;) {
            const std::string line = hello_mine();
            g_links->send(id, (const uint8_t *)line.data(), line.size());
            g_links->close(id);
            trace("hello: told node %u", (unsigned)g_links->node(id));
        }
        return;
    }
    const uint64_t now = now_ms();
    if (g_hello_fd < 0 || now - g_hello_asked_ms < kHelloEveryMs)   // (each ask of the console's sockets is a call to a service)
        return;
    g_hello_asked_ms = now;
    const int fd = ::accept(g_hello_fd, nullptr, nullptr);
    if (fd < 0)
        return;
    const std::string line = hello_mine();
#ifdef MSG_NOSIGNAL
    ::send(fd, line.data(), line.size(), MSG_NOSIGNAL);
#else
    ::send(fd, line.data(), line.size(), 0);
#endif
    ::close(fd);
    trace("hello: told a console that asked");
}

// The streams' datagrams taken and sent, what arrived moved to its socket, new streams queued at their
// listener: at every socket call and at every pass of one that waits.
void links_pump()
{
    hello_serve();
    if (!g_links)
        return;
    g_links->pump(now_ms());
    for (uint16_t gone = 0; g_carrier && g_carrier->node_left(&gone);) {
        trace("link: node %u left the network", (unsigned)gone);
        g_links->node_gone(gone);
    }
    for (auto &kv : g_socks) {
        Sock &k = kv.second;
        if (k.listening) {
            g_links->listen(k.port, true);
            for (int id; (id = g_links->accept(k.port)) >= 0;) {
                const uint32_t end = g_next_sock;
                g_next_sock += 4;
                Sock &server = g_socks[end];   // (the map's other elements do not move)
                server.inside = server.live = true;
                server.link = id;
                k.waiting.push_back(end);
                trace("link: node %u connected to port %u -> %x", (unsigned)g_links->node(id), (unsigned)k.port, (unsigned)end);
            }
        }
        note_socks();
        if (k.link < 0)
            continue;
        uint8_t tmp[2048];
        for (size_t n; (n = g_links->recv(k.link, tmp, sizeof tmp, false)) > 0;)
            k.rx.insert(k.rx.end(), tmp, tmp + n);
        const link::State st = g_links->state(k.link);
        if (st != link::State::Open && st != link::State::Connecting && !k.peer_gone) {
            k.peer_gone = true;
            trace("link: %x's other end %s", (unsigned)kv.first, st == link::State::Closed ? "closed it" : "is lost");
        }
    }
}

// No socket of the game's is live any more: a local wireless network joined is left.
void last_closed()
{
    if (!live_socks() && g_links && g_carrier)
        g_carrier->idle();
}

uint32_t net_socket(Cpu &c)
{
    if (c.arg(0) != 2 /*AF_INET*/ || c.arg(1) != 1 /*SOCK_STREAM*/)
        return fail(c, WSAENETDOWN);
    if (g_net_refused.load(std::memory_order_relaxed)) {
        g_net_refusal_met.store(true, std::memory_order_relaxed);
        return fail(c, WSAENETDOWN);
    }
    link_sync();
    if (g_links) {   // on a local wireless network no socket is the host's: there may be no access point
        const uint32_t s = new_sock(-1);
        trace("socket -> %x (local wireless)", (unsigned)s);
        return s;
    }
    if (!ensure_up())
        return fail(c, WSAENETDOWN);
    const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0)
        return fail(c, wsa_of(errno));
    const uint32_t s = new_sock(fd);
    trace("socket -> %x", (unsigned)s);
    return s;
}

uint32_t net_close(Cpu &c)
{
    Sock *k = sock_of(c, c.arg(0));
    if (!k)
        return kSocketError;
    if (k->link >= 0) {
        if (g_links)
            g_links->close(k->link);
    } else if (k->inside) {
        const auto other = g_socks.find(k->peer);
        if (other != g_socks.end() && other->second.peer == c.arg(0))
            other->second.peer_gone = true;
    } else {
        ::close(k->fd);
    }
    if (k->listening && g_hello_port == k->port + 1)
        hello_close();
    if (k->listening && g_links) {
        g_links->listen(k->port, false);
        if (k->fd < 0 && g_carrier)
            g_carrier->host(false);
    }
    for (uint32_t w : k->waiting)   // a listener closed with ends not accepted: their clients see the end
        if (const auto e = g_socks.find(w); e != g_socks.end()) {
            if (e->second.link >= 0 && g_links)
                g_links->close(e->second.link);
            if (const auto cl = g_socks.find(e->second.peer); cl != g_socks.end())
                cl->second.peer_gone = true;
            g_socks.erase(e);
        }
    trace("closesocket %x", (unsigned)c.arg(0));
    g_socks.erase(c.arg(0));
    note_socks();
    last_closed();
    return 0;
}

uint32_t net_bind(Cpu &c)
{
    Sock *k = sock_of(c, c.arg(0));
    sockaddr_in a;
    if (!k)
        return kSocketError;
    if (!read_addr(c, c.arg(1), c.arg(2), a))
        return fail(c, WSAEFAULT);
    const int one = 1;
    if (k->fd >= 0)
        ::setsockopt(k->fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);   // a game hosted again after one ended
    const int r = k->fd < 0 ? 0 : ::bind(k->fd, (sockaddr *)&a, sizeof a);
    trace("bind %x port %u -> %d", (unsigned)c.arg(0), (unsigned)ntohs(a.sin_port), r);
    if (r == 0)
        k->port = ntohs(a.sin_port);
    return r == 0 ? 0 : fail(c, wsa_of(errno));
}

uint32_t net_listen(Cpu &c)
{
    Sock *k = sock_of(c, c.arg(0));
    if (!k)
        return kSocketError;
    if (k->fd < 0 && g_carrier && !g_carrier->host(true)) {
        trace("link: listen %x: the local wireless network could not be made", (unsigned)c.arg(0));
        return fail(c, 10050 /*WSAENETDOWN*/);
    }
    const int r = k->fd < 0 ? 0 : ::listen(k->fd, (int)c.arg(1) > 8 ? 8 : (int)c.arg(1));
    trace("listen %x -> %d", (unsigned)c.arg(0), r);
    k->listening = k->live = r == 0;
    note_socks();
    if (r == 0 && !g_hello_port)
        hello_open(k->port);
    return r == 0 ? 0 : fail(c, wsa_of(errno));
}

uint32_t net_accept(Cpu &c)
{
    const uint32_t s = c.arg(0), addr = c.arg(1), len = c.arg(2);
    for (;;) {
        Sock *k = sock_of(c, s);   // looked up at each try: another thread may close it while this one sleeps
        if (!k)
            return kSocketError;
        sockaddr_in a{};
        socklen_t n = sizeof a;
        links_pump();
        if (!k->waiting.empty()) {   // this process's own client, or a console nearby
            const uint32_t ns = k->waiting.front();
            k->waiting.pop_front();
            const int lk = g_socks[ns].link;
            a.sin_family = AF_INET;
            a.sin_addr.s_addr = htonl(lk >= 0 && g_links ? kLinkNet | g_links->node(lk) : 0x7f000001);
            write_addr(c, addr, len, a);
            trace("accept %x -> %x (inside)", (unsigned)s, (unsigned)ns);
            return ns;
        }
        g_stats.host_calls++;
        errno = EWOULDBLOCK;
        const int fd = k->fd < 0 ? -1 : ::accept(k->fd, (sockaddr *)&a, &n);
        if (fd >= 0) {
            const uint32_t ns = new_sock(fd);
            g_socks[ns].live = true;
            note_socks();
            write_addr(c, addr, len, a);
            trace("accept %x -> %x", (unsigned)s, (unsigned)ns);
            return ns;
        }
        if (errno != EWOULDBLOCK && errno != EAGAIN)
            return fail(c, wsa_of(errno));
        if (k->nonblock) {
            g_stats.accept_none++;
            nothing_there(c);
            return fail(c, WSAEWOULDBLOCK);
        }
        wait_guest(c, kPollMs);
    }
}

bool listening_at(uint16_t port)
{
    for (const auto &l : g_socks)
        if (l.second.listening && l.second.port == port)
            return true;
    return false;
}

uint32_t net_connect_try(Cpu &c);
void last_closed();

// The joiner's side, before its first connect to a host: the host's line, or none within kHelloWaitMs.
void hello_ask(Cpu &c, sockaddr_in to)
{
    if (hello_have(to.sin_addr.s_addr))
        return;
    std::string line;
    to.sin_port = htons((uint16_t)(ntohs(to.sin_port) + 1));
    const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
    if (fd >= 0 && set_nonblocking(fd)) {
        const uint64_t from = now_ms();
        bool up = ::connect(fd, (sockaddr *)&to, sizeof to) == 0, dead = !up && errno != EINPROGRESS && errno != EWOULDBLOCK;
        for (uint32_t slept = 0; !dead && waited_ms(from, slept) < kHelloWaitMs; slept += 10) {
            if (!up) {
                if (readable(fd, POLLOUT)) {
                    int err = 0;
                    socklen_t n = sizeof err;
                    ::getsockopt(fd, SOL_SOCKET, SO_ERROR, &err, &n);
                    up = !err;
                    dead = err != 0;
                    continue;
                }
            } else if (readable(fd, POLLIN)) {
                char buf[256];
                const ssize_t n = ::recv(fd, buf, sizeof buf, 0);
                if (n <= 0)
                    break;
                line.append(buf, (size_t)n);
                if (line.find('\n') != std::string::npos || line.size() > 4096)
                    break;
            }
            if (d2rt::cpu_is_aot(c)) {
                wait_guest(c, 10);
            } else {   // Box86 (the lane's test): a shim can't be left midway, so the host waits on the socket itself
                pollfd p{fd, (short)(up ? POLLIN : POLLOUT), 0};
                ::poll(&p, 1, 10);
            }
        }
    }
    if (fd >= 0)
        ::close(fd);
    hello_set_peer(line.substr(0, line.find('\n')));
}
void hello_ask_link(Cpu &c, uint16_t node, uint16_t game_port)
{
    if (!g_links || hello_have(kLinkNet | node))
        return;
    std::string line;
    const int id = g_links->connect(node, (uint16_t)(game_port + 1));
    const uint64_t from = now_ms();
    for (uint32_t slept = 0; g_links && waited_ms(from, slept) < kHelloWaitMs; slept += 10) {
        g_links->pump(now_ms());
        uint8_t buf[256];
        const size_t n = g_links->recv(id, buf, sizeof buf, false);
        line.append((const char *)buf, n);
        const link::State st = g_links->state(id);
        if (line.find('\n') != std::string::npos || (st != link::State::Open && st != link::State::Connecting && !n))
            break;
        wait_guest(c, 10);
    }
    if (g_links)
        g_links->close(id);
    hello_set_peer(line.substr(0, line.find('\n')));
}

uint32_t net_connect(Cpu &c)
{
    const uint32_t s = c.arg(0);
    if (Sock *k = sock_of(c, s)) {
        k->live = true;
        note_socks();
    }
    const uint32_t r = net_connect_try(c);
    const auto it = g_socks.find(s);
    if (r != 0 && it != g_socks.end() && !(it->second.nonblock && it->second.fd >= 0))   // (a connect not waited for is still on its way)
        it->second.live = false;
    note_socks();
    last_closed();
    return r;
}

uint32_t net_connect_try(Cpu &c)
{
    const uint32_t s = c.arg(0);
    Sock *k = sock_of(c, s);
    sockaddr_in a;
    if (!k)
        return kSocketError;
    if (!read_addr(c, c.arg(1), c.arg(2), a))
        return fail(c, WSAEFAULT);
    const uint32_t ip = ntohl(a.sin_addr.s_addr);
    trace("connect %x to %u.%u.%u.%u:%u", (unsigned)s, ip >> 24, ip >> 16 & 255, ip >> 8 & 255, ip & 255, (unsigned)ntohs(a.sin_port));
    // To a console nearby: a stream over the local wireless carrier.
    if (g_links && (ip & 0xFFFF0000u) == kLinkNet && !(k->fd < 0 && listening_at(ntohs(a.sin_port)) && (uint16_t)ip == link_node())) {
        int joined;
        while ((joined = g_carrier->join()) == 2) {   // the player is choosing among the games nearby
            wait_guest(c, 50);
            if (!sock_of(c, s))
                return kSocketError;
            if (!g_carrier || !g_links)
                return fail(c, WSAEHOSTUNREACH);
        }
        k = sock_of(c, s);
        if (!joined) {
            trace("link: connect %x: no game nearby", (unsigned)s);
            return fail(c, WSAEHOSTUNREACH);
        }
        hello_ask_link(c, (uint16_t)ip, ntohs(a.sin_port));
        k = sock_of(c, s);
        if (!k)
            return kSocketError;
        if (k->fd >= 0)
            ::close(k->fd);
        k->fd = -1;
        k->inside = true;
        k->link = g_links->connect((uint16_t)ip, ntohs(a.sin_port));
        for (;;) {
            links_pump();
            k = sock_of(c, s);
            if (!k)
                return kSocketError;
            const link::State st = g_links ? g_links->state(k->link) : link::State::Refused;
            if (st == link::State::Open) {
                trace("link: connect %x -> node %u", (unsigned)s, (unsigned)(uint16_t)ip);
                return 0;
            }
            if (st != link::State::Connecting) {
                trace("link: connect %x: node %u did not answer", (unsigned)s, (unsigned)(uint16_t)ip);
                return fail(c, WSAECONNREFUSED);
            }
            wait_guest(c, kSelectMs);
        }
    }
    // To a port this process listens on, at this machine's address: the two ends are made here.
    if (ip >> 24 == 127 || a.sin_addr.s_addr == own_address())
        for (auto &l : g_socks)
            if (l.second.listening && l.second.port == ntohs(a.sin_port)) {
                const uint32_t end = g_next_sock;
                g_next_sock += 4;
                Sock &server = g_socks[end];   // (k stays good: a map's elements do not move)
                server.inside = server.live = true;
                server.peer = s;
                ::close(k->fd);
                k->fd = -1;
                k->inside = true;
                k->peer = end;
                l.second.waiting.push_back(end);
                trace("connect %x -> inside this process (%x)", (unsigned)s, (unsigned)end);
                return 0;
            }
    if (k->fd < 0)
        return fail(c, WSAENETUNREACH);
    hello_ask(c, a);
    k = sock_of(c, s);
    if (!k)
        return kSocketError;
    if (::connect(k->fd, (sockaddr *)&a, sizeof a) == 0)
        return 0;
    if (errno != EINPROGRESS && errno != EWOULDBLOCK)
        return fail(c, wsa_of(errno));
    if (k->nonblock)
        return fail(c, WSAEWOULDBLOCK);
    const uint64_t connect_from = now_ms();
    for (uint32_t waited = 0, slept = 0; waited < kConnectMs; slept += kPollMs, waited = waited_ms(connect_from, slept)) {
        wait_guest(c, kPollMs);
        k = sock_of(c, s);
        if (!k)
            return kSocketError;
        if (!readable(k->fd, POLLOUT))
            continue;
        int err = 0;
        socklen_t n = sizeof err;
        ::getsockopt(k->fd, SOL_SOCKET, SO_ERROR, &err, &n);
        trace("connect %x -> %d", (unsigned)s, err);
        return err ? fail(c, wsa_of(err)) : 0;
    }
    return fail(c, WSAETIMEDOUT);
}

uint32_t net_recv(Cpu &c)
{
    const uint32_t s = c.arg(0), buf = c.arg(1), len = c.arg(2);
    uint8_t tmp[2048];
    const uint32_t want = len < sizeof tmp ? len : (uint32_t)sizeof tmp;
    g_stats.recv++;
    stats_beat();
    const uint64_t recv_from = now_ms();
    for (uint32_t waited = 0, slept = 0;; slept += kPollMs, waited = waited_ms(recv_from, slept)) {
        links_pump();
        Sock *k = sock_of(c, s);
        if (!k)
            return kSocketError;
        if (k->inside) {
            if (!k->rx.empty()) {
                uint32_t n = 0;
                for (; n < want && n < k->rx.size(); n++)
                    tmp[n] = k->rx[n];
                if (!(c.arg(3) & 2))
                    k->rx.erase(k->rx.begin(), k->rx.begin() + n);
                c.write(buf, tmp, n);
                return n;
            }
            if (k->peer_gone)
                return 0;
            if (k->nonblock) {
                g_stats.recv_none++;
                nothing_there(c);
                return fail(c, WSAEWOULDBLOCK);
            }
            if (k->rcv_ms && waited >= k->rcv_ms)
                return fail(c, WSAETIMEDOUT);
            wait_guest(c, kPollMs);
            continue;
        }
        // Asked of poll first: a recv of nothing gives 0 on the console's sockets (seen in Azahar), which
        // is how a closed connection reads, so a 0 is believed only when poll said there was something.
        errno = EWOULDBLOCK;
        g_stats.host_calls++;
        const ssize_t n = readable(k->fd, POLLIN) ? ::recv(k->fd, tmp, want, (c.arg(3) & 2) ? MSG_PEEK : 0) : -1;
        if (n >= 0) {
            if (n)
                c.write(buf, tmp, (uint32_t)n);
            else {
                pollfd p{k->fd, POLLIN | POLLOUT, 0};
                const int pr = ::poll(&p, 1, 0);
                trace("recv %x: the other side closed (poll %d revents %x, asked %u, flags %x)", (unsigned)s, pr, (unsigned)p.revents,
                      (unsigned)want, (unsigned)c.arg(3));
            }
            return (uint32_t)n;
        }
        if (errno != EWOULDBLOCK && errno != EAGAIN) {
            trace("recv %x: errno %d", (unsigned)s, errno);
            return fail(c, wsa_of(errno));
        }
        if (k->nonblock) {
            g_stats.recv_none++;
            nothing_there(c);
            return fail(c, WSAEWOULDBLOCK);
        }
        if (k->rcv_ms && waited >= k->rcv_ms) {
            trace("recv %x: timed out after %u ms", (unsigned)s, (unsigned)k->rcv_ms);
            return fail(c, WSAETIMEDOUT);
        }
        wait_guest(c, kPollMs);
    }
}

uint32_t net_send(Cpu &c)
{
    const uint32_t s = c.arg(0), buf = c.arg(1), len = c.arg(2);
    uint32_t done = 0;
    g_stats.send++;
    while (done < len) {
        Sock *k = sock_of(c, s);
        if (!k)
            return kSocketError;
        uint8_t tmp[2048];
        const uint32_t part = len - done < sizeof tmp ? len - done : (uint32_t)sizeof tmp;
        c.read(buf + done, tmp, part);
        if (k->link >= 0) {
            links_pump();
            if (!g_links || k->peer_gone || g_links->state(k->link) != link::State::Open)
                return fail(c, WSAECONNRESET);
            const size_t took = g_links->send(k->link, tmp, part);
            done += (uint32_t)took;
            if (took)
                continue;
            if (k->nonblock)   // the stream holds all it may until the other end acknowledges some
                return done ? done : fail(c, WSAEWOULDBLOCK);
            wait_guest(c, kSelectMs);
            continue;
        }
        if (k->inside) {
            const auto other = g_socks.find(k->peer);
            if (k->peer_gone || other == g_socks.end())
                return fail(c, WSAECONNRESET);
            other->second.rx.insert(other->second.rx.end(), tmp, tmp + part);
            done += part;
            continue;
        }
#ifdef MSG_NOSIGNAL
        const ssize_t n = ::send(k->fd, tmp, part, MSG_NOSIGNAL);
#else
        const ssize_t n = ::send(k->fd, tmp, part, 0);
#endif
        if (n > 0) {
            done += (uint32_t)n;
            continue;
        }
        if (errno != EWOULDBLOCK && errno != EAGAIN) {
            trace("send %x: errno %d", (unsigned)s, errno);
            return fail(c, wsa_of(errno));
        }
        if (k->nonblock)
            return done ? done : fail(c, WSAEWOULDBLOCK);
        wait_guest(c, kPollMs);
    }
    return done;
}

// Winsock's fd_set in guest memory: a count, then that many sockets (64 at most).
struct GuestSet {
    uint32_t va = 0, count = 0, socks[64] = {};
};
GuestSet read_set(Cpu &c, uint32_t va)
{
    GuestSet g;
    g.va = va;
    if (va) {
        g.count = c.read_u32(va);
        if (g.count > 64)
            g.count = 64;
        for (uint32_t i = 0; i < g.count; i++)
            g.socks[i] = c.read_u32(va + 4 + 4 * i);
    }
    return g;
}

uint32_t net_select(Cpu &c)
{
    const GuestSet in[3] = {read_set(c, c.arg(1)), read_set(c, c.arg(2)), read_set(c, c.arg(3))};
    const uint32_t tv = c.arg(4);
    const uint64_t limit_ms = tv ? (uint64_t)c.read_u32(tv) * 1000 + c.read_u32(tv + 4) / 1000 : ~0ull;
    g_stats.select++;
    if (!limit_ms)
        g_stats.select_now++;
    stats_beat();
    // The host is asked once a pass, about every socket of the three sets together: asked socket by
    // socket, a hosted game's server thread made 7,200 calls a second and held the core for seven
    // seconds of every ten.
    const uint64_t from_ms = now_ms(), from_us = now_us();
    g_stats.select_asked_ms += limit_ms > 100000 ? 100000 : (uint32_t)limit_ms;
    for (uint64_t waited = 0, slept = 0;; slept += kSelectMs, waited = waited_ms(from_ms, (uint32_t)slept)) {
        g_stats.select_pass++;
        links_pump();
        uint32_t ready[3][64], n[3] = {0, 0, 0}, total = 0;
        pollfd fds[64];
        uint32_t whose[64];
        nfds_t count = 0;
        for (int w = 0; w < 3; w++)
            for (uint32_t i = 0; i < in[w].count; i++) {
                const auto it = g_socks.find(in[w].socks[i]);
                if (it == g_socks.end()) {
                    trace("select: %x is no socket", (unsigned)in[w].socks[i]);
                    return fail(c, WSAENOTSOCK);
                }
                const Sock &k = it->second;
                if (k.inside || !k.waiting.empty()) {   // an end inside this process, or a listener with one waiting
                    const bool is_ready = w == 0 ? !k.rx.empty() || k.peer_gone || !k.waiting.empty() : w == 1 ? k.inside : false;
                    if (is_ready && n[w] < 64)
                        ready[w][n[w]++] = in[w].socks[i];
                    continue;
                }
                if (k.fd < 0)   // a local wireless listener with nobody waiting, or a socket not connected
                    continue;
                nfds_t at = 0;
                while (at < count && whose[at] != in[w].socks[i])
                    at++;
                if (at == count) {
                    if (count == 64)
                        continue;
                    fds[count] = pollfd{k.fd, 0, 0};
                    whose[count++] = in[w].socks[i];
                }
                fds[at].events |= w == 0 ? POLLIN : POLLOUT;   // a failed connect shows as an error on the write side
            }
        if (count) {
            g_stats.host_calls++;
            if (::poll(fds, count, 0) < 0)
                count = 0;
        }
        for (int w = 0; w < 3; w++)
            for (uint32_t i = 0; i < in[w].count; i++) {
                nfds_t at = 0;
                while (at < count && whose[at] != in[w].socks[i])
                    at++;
                if (at == count || n[w] == 64)
                    continue;
                const short r = fds[at].revents;
                // A failed connect is an "exception" to Winsock, a refused or closed one readable.
                const bool is_ready = w == 0 ? (r & (POLLIN | POLLHUP)) != 0 :
                                      w == 1 ? (r & POLLOUT) && !(r & (POLLERR | POLLHUP)) : (r & POLLERR) != 0;
                if (is_ready)
                    ready[w][n[w]++] = in[w].socks[i];
            }
        total = n[0] + n[1] + n[2];
        if (!total && !limit_ms)
            nothing_there(c);
        if (total || waited >= limit_ms) {
            if (n[2])
                trace("select: %u in error (the first %x)", (unsigned)n[2], (unsigned)ready[2][0]);
            for (int w = 0; w < 3; w++)
                if (in[w].va) {
                    c.write_u32(in[w].va, n[w]);
                    for (uint32_t i = 0; i < n[w]; i++)
                        c.write_u32(in[w].va + 4 + 4 * i, ready[w][i]);
                }
            g_stats.select_ms += (uint32_t)(now_ms() - from_ms);
            g_stats.select_host_ms += (uint32_t)((now_us() - from_us) / 1000);
            return total;
        }
        wait_guest(c, kSelectMs);
    }
}

uint32_t net_fd_isset(Cpu &c)
{
    const GuestSet g = read_set(c, c.arg(1));
    for (uint32_t i = 0; i < g.count; i++)
        if (g.socks[i] == c.arg(0))
            return 1;
    return 0;
}

uint32_t net_ioctl(Cpu &c)
{
    Sock *k = sock_of(c, c.arg(0));
    if (!k)
        return kSocketError;
    const uint32_t cmd = c.arg(1), argp = c.arg(2);
    if (cmd == 0x8004667Eu) {   // FIONBIO
        k->nonblock = c.read_u32(argp) != 0;
        trace("ioctlsocket %x FIONBIO %d", (unsigned)c.arg(0), k->nonblock);
        return 0;
    }
    if (cmd == 0x4004667Fu && k->inside) {
        c.write_u32(argp, (uint32_t)k->rx.size());
        return 0;
    }
    if (cmd == 0x4004667Fu) {   // FIONREAD
#ifdef FIONREAD
        int n = 0;
        if (::ioctl(k->fd, FIONREAD, &n) != 0)
            return fail(c, wsa_of(errno));
#else   // libctru's ioctl has none: what a look without taking shows, up to the buffer here
        uint8_t look[2048];
        ssize_t n = readable(k->fd, POLLIN) ? ::recv(k->fd, look, sizeof look, MSG_PEEK) : 0;
        if (n < 0)
            n = 0;
#endif
        trace("ioctlsocket %x FIONREAD -> %d", (unsigned)c.arg(0), (int)n);
        c.write_u32(argp, (uint32_t)n);
        return 0;
    }
    return fail(c, WSAEINVAL);
}

uint32_t net_setsockopt(Cpu &c)
{
    Sock *k = sock_of(c, c.arg(0));
    if (!k)
        return kSocketError;
    const uint32_t level = c.arg(1), name = c.arg(2), val = c.arg(3), len = c.arg(4);
    const int v = val && len >= 4 ? (int)c.read_u32(val) : val && len ? (int)(c.read_u32(val) & 0xff) : 0;
    (void)level;
    trace("setsockopt %x level %x name %x = %d", (unsigned)c.arg(0), (unsigned)level, (unsigned)name, v);
    if (k->inside) {
        if (level == 0xffff && name == 0x1006)
            k->rcv_ms = (uint32_t)v;
        return 0;
    }
    if (level == 0xffff) {   // SOL_SOCKET, Winsock's numbers
        switch (name) {
        case 0x0004: ::setsockopt(k->fd, SOL_SOCKET, SO_REUSEADDR, &v, sizeof v); break;
#ifdef SO_KEEPALIVE
        case 0x0008: ::setsockopt(k->fd, SOL_SOCKET, SO_KEEPALIVE, &v, sizeof v); break;
#endif
        case 0x1001: ::setsockopt(k->fd, SOL_SOCKET, SO_SNDBUF, &v, sizeof v); break;
        case 0x1002: ::setsockopt(k->fd, SOL_SOCKET, SO_RCVBUF, &v, sizeof v); break;
        case 0x1006: k->rcv_ms = (uint32_t)v; break;   // SO_RCVTIMEO: milliseconds, kept by the blocking recv here
        default: break;                                // linger, send timeout and the rest: taken, nothing done
        }
    } else if (level == 6 && name == 1) {   // IPPROTO_TCP, TCP_NODELAY
        ::setsockopt(k->fd, IPPROTO_TCP, TCP_NODELAY, &v, sizeof v);
    }
    return 0;
}

uint32_t net_name(Cpu &c, bool peer)
{
    Sock *k = sock_of(c, c.arg(0));
    if (!k)
        return kSocketError;
    sockaddr_in a{};
    socklen_t n = sizeof a;
    if (k->inside) {
        a.sin_family = AF_INET;
        a.sin_addr.s_addr = peer && k->link >= 0 && g_links ? htonl(kLinkNet | g_links->node(k->link)) : own_address();
        write_addr(c, c.arg(1), c.arg(2), a);
        return 0;
    }
    if ((peer ? ::getpeername(k->fd, (sockaddr *)&a, &n) : ::getsockname(k->fd, (sockaddr *)&a, &n)) != 0) {
        trace("%s %x: errno %d", peer ? "getpeername" : "getsockname", (unsigned)c.arg(0), errno);
        return fail(c, wsa_of(errno));
    }
    write_addr(c, c.arg(1), c.arg(2), a);
    return 0;
}

uint32_t loopback_hostent(Cpu &c)
{
    link_sync();
    if (g_hostent) {
        if (g_net_on.load(std::memory_order_relaxed))
            c.write_u32(g_hostent + 16, g_net_is_up || g_links ? own_address() : 0x0100007Fu);   // the address may come with the network
        return g_hostent;
    }
    // hostent {h_name, h_aliases, h_addrtype:16, h_length:16, h_addr_list}, then
    // the lists and the address.
    const uint32_t base = wx86_scratch_alloc(48);
    const uint32_t name = wx86_scratch_put_cstr(c, "localhost");
    const uint32_t addr = base + 16, list = base + 20, aliases = base + 28;
    c.write_u32(base + 0, name);
    c.write_u32(base + 4, aliases);
    c.write_u32(base + 8, 2 | (4u << 16));   // AF_INET, 4-byte addresses
    c.write_u32(base + 12, list);
    c.write_u32(addr, g_net_on.load(std::memory_order_relaxed) && (g_net_is_up || g_links) ? own_address() : 0x0100007Fu);   // network order
    c.write_u32(list, addr);
    c.write_u32(list + 4, 0);
    c.write_u32(aliases, 0);
    g_hostent = base;
    return base;
}

}  // namespace

void net_enable(bool on, bool trace_calls, std::function<bool()> bring_up)
{
    g_net_on.store(on, std::memory_order_relaxed);
    g_net_trace.store(trace_calls, std::memory_order_relaxed);
    if (bring_up)
        g_net_up = std::move(bring_up);
    logf("net: the game's sockets are %s", on ? "the host's" : "off");
}
bool net_enabled() { return g_net_on.load(std::memory_order_relaxed); }

namespace {
void link_sync()
{
    if (live_socks())
        return;
    const bool want = g_carrier && g_link_wanted.load(std::memory_order_relaxed);
    if (want == (g_links != nullptr))
        return;
    for (auto &kv : g_socks)   // (dead ones the game left open)
        kv.second.link = -1;
    delete g_links;
    g_links = want ? new link::Links(*g_carrier) : nullptr;
    logf("net: the game's sockets are %s", want ? "streams over local wireless" : "the host's");
}
}  // namespace

uint32_t net_sockets_open() { return g_socks_open.load(std::memory_order_relaxed); }
int net_role() { return g_net_role.load(std::memory_order_relaxed); }
void net_set_hello(const std::string &line)
{
    while (g_hello_lock.test_and_set(std::memory_order_acquire)) {}
    g_hello_mine = line;
    g_hello_lock.clear(std::memory_order_release);
}
bool net_peer_hello(std::string *line)
{
    if (!g_hello_known.load(std::memory_order_relaxed))
        return false;
    while (g_hello_lock.test_and_set(std::memory_order_acquire)) {}
    *line = g_hello_peer;
    g_hello_lock.clear(std::memory_order_release);
    return true;
}
void net_refuse(bool on) { g_net_refused.store(on, std::memory_order_relaxed); }
bool net_take_refusal() { return g_net_refusal_met.exchange(false, std::memory_order_relaxed); }
void net_link_wanted(bool on) { g_link_wanted.store(on, std::memory_order_relaxed); }

void net_set_link(link::Carrier *carrier)
{
    for (auto &kv : g_socks)   // the old network's streams are gone with it
        if (kv.second.link >= 0)
            kv.second.peer_gone = true, kv.second.link = -1;
    delete g_links;
    g_links = nullptr;
    g_carrier = carrier;
}

void install_net(Bridge &br)
{
    g_hostent = g_ntoa_buf = 0;
    struct Fn {
        uint32_t ordinal;
        const char *name;
        uint32_t argc;
        std::function<uint32_t(Cpu &)> fn;
    };
    const Fn fns[] = {
        {115, "WSAStartup", 2, [](Cpu &c) {
             const uint32_t d = c.arg(1);   // WSADATA: wVersion, wHighVersion, szDescription[257]...
             if (d) {
                 static const uint8_t zero[400] = {};
                 c.write(d, zero, sizeof zero);
                 c.write_u32(d, 0x02020202u);
                 c.write(d + 4, "3ds-d2 offline", 15);
             }
             return 0u;
         }},
        {116, "WSACleanup", 0, [](Cpu &) { return 0u; }},
        {111, "WSAGetLastError", 0, [](Cpu &c) { return c.read_u32(current_teb() + kTebLastError); }},
        {112, "WSASetLastError", 1, [](Cpu &c) {
             set_last_error(c, c.arg(0));
             return 0u;
         }},
        {57, "gethostname", 2, [](Cpu &c) -> uint32_t {
             if (c.arg(1) < 10)
                 return fail(c, 10014 /*WSAEFAULT*/);
             if (g_net_on.load(std::memory_order_relaxed)) {
                 link_sync();
                 if (!g_links)
                     ensure_up();
             }
             c.write(c.arg(0), "localhost", 10);
             return 0;
         }},
        {52, "gethostbyname", 1, [](Cpu &c) {
             // This machine's name gives its address; a dotted address gives itself. No name is looked up
             // (the game's TCP/IP games are joined by address).
             const uint32_t h = loopback_hostent(c);
             unsigned a, b, d, e;
             const std::string s = read_cstr(c, c.arg(0), 64);
             if (g_net_on.load(std::memory_order_relaxed) && std::sscanf(s.c_str(), "%u.%u.%u.%u", &a, &b, &d, &e) == 4 && a < 256 &&
                 b < 256 && d < 256 && e < 256)
                 c.write_u32(h + 16, a | (b << 8) | (d << 16) | (e << 24));
             return h;
         }},
        {51, "gethostbyaddr", 3, [](Cpu &c) { return loopback_hostent(c); }},
        {8, "htonl", 1, [](Cpu &c) { return bswap32(c.arg(0)); }},
        {14, "ntohl", 1, [](Cpu &c) { return bswap32(c.arg(0)); }},
        {9, "htons", 1, [](Cpu &c) { return bswap16(c.arg(0)); }},
        {15, "ntohs", 1, [](Cpu &c) { return bswap16(c.arg(0)); }},
        {11, "inet_addr", 1, [](Cpu &c) -> uint32_t {
             unsigned a, b, d, e;
             const std::string s = read_cstr(c, c.arg(0), 32);
             if (std::sscanf(s.c_str(), "%u.%u.%u.%u", &a, &b, &d, &e) != 4 || a > 255 || b > 255 || d > 255 || e > 255)
                 return 0xFFFFFFFFu;   // INADDR_NONE
             return a | (b << 8) | (d << 16) | (e << 24);
         }},
        {12, "inet_ntoa", 1, [](Cpu &c) {
             if (!g_ntoa_buf)
                 g_ntoa_buf = wx86_scratch_alloc(16);
             const uint32_t v = c.arg(0);
             char s[16];
             std::snprintf(s, sizeof s, "%u.%u.%u.%u", v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF, v >> 24);
             c.write(g_ntoa_buf, s, (uint32_t)std::strlen(s) + 1);
             return g_ntoa_buf;
         }},
        {23, "socket", 3, [](Cpu &c) { return g_net_on.load(std::memory_order_relaxed) ? net_socket(c) : fail(c, WSAENETDOWN); }},
        {3, "closesocket", 1, [](Cpu &c) { return g_net_on.load(std::memory_order_relaxed) ? net_close(c) : fail(c, WSAENOTSOCK); }},
        {1, "accept", 3, [](Cpu &c) { return g_net_on.load(std::memory_order_relaxed) ? net_accept(c) : fail(c, WSAENOTSOCK); }},
        {2, "bind", 3, [](Cpu &c) { return g_net_on.load(std::memory_order_relaxed) ? net_bind(c) : fail(c, WSAENOTSOCK); }},
        {4, "connect", 3, [](Cpu &c) { return g_net_on.load(std::memory_order_relaxed) ? net_connect(c) : fail(c, WSAENOTSOCK); }},
        {5, "getpeername", 3, [](Cpu &c) { return g_net_on.load(std::memory_order_relaxed) ? net_name(c, true) : fail(c, WSAENOTSOCK); }},
        {6, "getsockname", 3, [](Cpu &c) { return g_net_on.load(std::memory_order_relaxed) ? net_name(c, false) : fail(c, WSAENOTSOCK); }},
        {7, "getsockopt", 5, [](Cpu &c) { return fail(c, WSAENOTSOCK); }},
        {10, "ioctlsocket", 3, [](Cpu &c) { return g_net_on.load(std::memory_order_relaxed) ? net_ioctl(c) : fail(c, WSAENOTSOCK); }},
        {13, "listen", 2, [](Cpu &c) { return g_net_on.load(std::memory_order_relaxed) ? net_listen(c) : fail(c, WSAENOTSOCK); }},
        {16, "recv", 4, [](Cpu &c) { return g_net_on.load(std::memory_order_relaxed) ? net_recv(c) : fail(c, WSAENOTSOCK); }},
        {17, "recvfrom", 6, [](Cpu &c) { return fail(c, WSAENOTSOCK); }},
        {18, "select", 5, [](Cpu &c) { return g_net_on.load(std::memory_order_relaxed) ? net_select(c) : fail(c, WSAEINVAL); }},
        {19, "send", 4, [](Cpu &c) { return g_net_on.load(std::memory_order_relaxed) ? net_send(c) : fail(c, WSAENOTSOCK); }},
        {20, "sendto", 6, [](Cpu &c) { return fail(c, WSAENOTSOCK); }},
        {21, "setsockopt", 5, [](Cpu &c) { return g_net_on.load(std::memory_order_relaxed) ? net_setsockopt(c) : fail(c, WSAENOTSOCK); }},
        {22, "shutdown", 2, [](Cpu &c) { return fail(c, WSAENOTSOCK); }},
        {151, "__WSAFDIsSet", 2, [](Cpu &c) { return g_net_on.load(std::memory_order_relaxed) ? net_fd_isset(c) : 0u; }},
    };
    for (const char *dll : {"WS2_32.dll", "WSOCK32.dll"})
        for (const Fn &f : fns) {
            Shim s;
            s.argc = f.argc;
            s.stdcall_cleanup = true;
            s.tag = std::string(dll) + "!" + f.name;
            s.fn = f.fn;
            br.register_shim(dll, f.name, s);
            br.register_shim_ordinal(dll, f.ordinal, s);
        }

    // ---- DSOUND: no device yet ----
    Shim create;
    create.argc = 3;
    create.tag = "DSOUND.dll!DirectSoundCreate";
    create.fn = [](Cpu &c) {
        if (c.arg(1))
            c.write_u32(c.arg(1), 0);
        return 0x88780078u;   // DSERR_NODRIVER
    };
    br.register_shim("DSOUND.dll", "DirectSoundCreate", create);
    br.register_shim_ordinal("DSOUND.dll", 1, create);
    Shim enumerate;
    enumerate.argc = 2;
    enumerate.tag = "DSOUND.dll!DirectSoundEnumerateA";
    enumerate.fn = [](Cpu &) { return 0u; };   // DS_OK, no devices listed
    br.register_shim("DSOUND.dll", "DirectSoundEnumerateA", enumerate);
    br.register_shim_ordinal("DSOUND.dll", 2, enumerate);
}

}  // namespace rt
