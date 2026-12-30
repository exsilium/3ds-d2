// The game's sockets as the port keeps them (rt_net_core.h): the host's, over POSIX calls that both the
// Linux lane and libctru's soc:U have (issue #178). The game uses TCP alone.
//
// A host socket is never blocking. A call the game means to block (accept,
// recv, send, connect, select) asks without waiting and has the embedding core
// take the calling thread off its core a few milliseconds between tries (Host's
// wait): the game's other threads run meanwhile, and the game's 25 frames a
// second do not notice the 2 ms.
#include "runtime/rt_net_core.h"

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

namespace rt {
namespace net {
namespace {

constexpr uint32_t WSAENOTSOCK = 10038, WSAENETDOWN = 10050, WSAEINVAL = 10022;

// ---- what the embedding core gives (install) ------------------------------------------------------
Host g_host;
uint64_t now_ms() { return g_host.now_ms ? g_host.now_ms() : 0; }
uint64_t now_us() { return g_host.now_us ? g_host.now_us() : 0; }
void logf(const char *fmt, ...) __attribute__((format(printf, 1, 2)));
void logf(const char *fmt, ...)
{
    if (!g_host.log)
        return;
    char buf[512];
    va_list ap;
    va_start(ap, fmt);
    std::vsnprintf(buf, sizeof buf, fmt, ap);
    va_end(ap);
    g_host.log(buf);
}
// The calling thread off its core for `ms`, inside the call.
void wait(uint32_t ms)
{
    if (g_host.wait)
        g_host.wait(ms);
}

Result fail(uint32_t err)
{
    return Result(kSocketError, err);   // WSAGetLastError reads the thread's last error, as on Windows: the embedding core sets it
}

// ---- the host's sockets (enable) --------------------------------------------------------------
constexpr uint32_t WSAEWOULDBLOCK = 10035, WSAETIMEDOUT = 10060, WSAECONNREFUSED = 10061, WSAECONNRESET = 10054,
                   WSAEADDRINUSE = 10048, WSAEINPROGRESS = 10036, WSAEISCONN = 10056, WSAENOTCONN = 10057,
                   WSAECONNABORTED = 10053, WSAEHOSTUNREACH = 10065, WSAENETUNREACH = 10051, WSAEMFILE = 10024,
                   WSAEFAULT = 10014;
constexpr uint32_t kPollMs = 2;          // a blocked call's sleep between tries
constexpr uint32_t kSelectMs = 4;        // and a waiting select's: the game's server steps every 40 ms
constexpr uint32_t kConnectMs = 10000;   // a blocking connect gives up after this long
constexpr uint32_t kPart = 2048;         // the most bytes sent in one piece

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
    // An end whose other end is a console nearby (set_link, local wireless): a stream of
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

void nothing_there()
{
    wait(1);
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

// The socket of the game's handle; none: the call fails with WSAENOTSOCK.
Sock *sock_of(uint32_t s)
{
    const auto it = g_socks.find(s);
    if (it == g_socks.end())
        return nullptr;
    return &it->second;
}

bool set_nonblocking(int fd)
{
    const int flags = ::fcntl(fd, F_GETFL, 0);
    return flags >= 0 && ::fcntl(fd, F_SETFL, flags | O_NONBLOCK) == 0;
}
// How many sockets the game has open, for the embedder (sockets_open): a network game is on
// while it has any, and the console is then not to sleep or leave for the HOME menu.
std::atomic<uint32_t> g_socks_open{0};
uint32_t live_socks()
{
    uint32_t n = 0;
    for (const auto &kv : g_socks)
        n += kv.second.live;
    return n;
}
// And what this console is in it (role): 1 the host (it listens), 2 joined to another's.
std::atomic<int> g_net_role{0};
// The embedder's word against network games (refuse): while set, the game gets no socket.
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

bool readable(int fd, short what)
{
    pollfd p{fd, what, 0};
    return ::poll(&p, 1, 0) > 0 && (p.revents & (what | POLLERR | POLLHUP));
}

// This machine's address on its network, in network order (0: none found): what the game shows a host to
// give the others. A UDP socket "connected" to an address outside sends nothing and names the interface.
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

// ---- the hello (set_hello) ----------------------------------------------------------------------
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

}  // namespace

Result ws_socket(uint32_t af, uint32_t type)
{
    if (af != 2 /*AF_INET*/ || type != 1 /*SOCK_STREAM*/)
        return fail(WSAENETDOWN);
    if (g_net_refused.load(std::memory_order_relaxed)) {
        g_net_refusal_met.store(true, std::memory_order_relaxed);
        return fail(WSAENETDOWN);
    }
    link_sync();
    if (g_links) {   // on a local wireless network no socket is the host's: there may be no access point
        const uint32_t s = new_sock(-1);
        trace("socket -> %x (local wireless)", (unsigned)s);
        return s;
    }
    if (!ensure_up())
        return fail(WSAENETDOWN);
    const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0)
        return fail(wsa_of(errno));
    const uint32_t s = new_sock(fd);
    trace("socket -> %x", (unsigned)s);
    return s;
}

Result ws_close(uint32_t s)
{
    Sock *k = sock_of(s);
    if (!k)
        return fail(WSAENOTSOCK);
    if (k->link >= 0) {
        if (g_links)
            g_links->close(k->link);
    } else if (k->inside) {
        const auto other = g_socks.find(k->peer);
        if (other != g_socks.end() && other->second.peer == s)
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
    trace("closesocket %x", (unsigned)s);
    g_socks.erase(s);
    note_socks();
    last_closed();
    return 0;
}

Result ws_bind(uint32_t s, const sockaddr_in *to)
{
    Sock *k = sock_of(s);
    if (!k)
        return fail(WSAENOTSOCK);
    if (!to)
        return fail(WSAEFAULT);
    sockaddr_in a = *to;
    const int one = 1;
    if (k->fd >= 0)
        ::setsockopt(k->fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);   // a game hosted again after one ended
    const int r = k->fd < 0 ? 0 : ::bind(k->fd, (sockaddr *)&a, sizeof a);
    trace("bind %x port %u -> %d", (unsigned)s, (unsigned)ntohs(a.sin_port), r);
    if (r == 0)
        k->port = ntohs(a.sin_port);
    return r == 0 ? 0 : fail(wsa_of(errno));
}

Result ws_listen(uint32_t s, int backlog)
{
    Sock *k = sock_of(s);
    if (!k)
        return fail(WSAENOTSOCK);
    if (k->fd < 0 && g_carrier && !g_carrier->host(true)) {
        trace("link: listen %x: the local wireless network could not be made", (unsigned)s);
        return fail(10050 /*WSAENETDOWN*/);
    }
    const int r = k->fd < 0 ? 0 : ::listen(k->fd, backlog > 8 ? 8 : backlog);
    trace("listen %x -> %d", (unsigned)s, r);
    k->listening = k->live = r == 0;
    note_socks();
    if (r == 0 && !g_hello_port)
        hello_open(k->port);
    return r == 0 ? 0 : fail(wsa_of(errno));
}

Result ws_accept(uint32_t s, sockaddr_in *from)
{
    for (;;) {
        Sock *k = sock_of(s);   // looked up at each try: another thread may close it while this one sleeps
        if (!k)
            return fail(WSAENOTSOCK);
        sockaddr_in a{};
        socklen_t n = sizeof a;
        links_pump();
        if (!k->waiting.empty()) {   // this process's own client, or a console nearby
            const uint32_t ns = k->waiting.front();
            k->waiting.pop_front();
            const int lk = g_socks[ns].link;
            a.sin_family = AF_INET;
            a.sin_addr.s_addr = htonl(lk >= 0 && g_links ? kLinkNet | g_links->node(lk) : 0x7f000001);
            *from = a;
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
            *from = a;
            trace("accept %x -> %x", (unsigned)s, (unsigned)ns);
            return ns;
        }
        if (errno != EWOULDBLOCK && errno != EAGAIN)
            return fail(wsa_of(errno));
        if (k->nonblock) {
            g_stats.accept_none++;
            nothing_there();
            return fail(WSAEWOULDBLOCK);
        }
        wait(kPollMs);
    }
}

namespace {

bool listening_at(uint16_t port)
{
    for (const auto &l : g_socks)
        if (l.second.listening && l.second.port == port)
            return true;
    return false;
}

// The joiner's side, before its first connect to a host: the host's line, or none within kHelloWaitMs.
void hello_ask(sockaddr_in to)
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
            if (g_host.waits_inside && g_host.waits_inside()) {
                wait(10);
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
void hello_ask_link(uint16_t node, uint16_t game_port)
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
        wait(10);
    }
    if (g_links)
        g_links->close(id);
    hello_set_peer(line.substr(0, line.find('\n')));
}

Result connect_try(uint32_t s, const sockaddr_in *to)
{
    Sock *k = sock_of(s);
    if (!k)
        return fail(WSAENOTSOCK);
    if (!to)
        return fail(WSAEFAULT);
    sockaddr_in a = *to;
    const uint32_t ip = ntohl(a.sin_addr.s_addr);
    trace("connect %x to %u.%u.%u.%u:%u", (unsigned)s, ip >> 24, ip >> 16 & 255, ip >> 8 & 255, ip & 255, (unsigned)ntohs(a.sin_port));
    // To a console nearby: a stream over the local wireless carrier.
    if (g_links && (ip & 0xFFFF0000u) == kLinkNet && !(k->fd < 0 && listening_at(ntohs(a.sin_port)) && (uint16_t)ip == link_node())) {
        int joined;
        while ((joined = g_carrier->join()) == 2) {   // the player is choosing among the games nearby
            wait(50);
            if (!sock_of(s))
                return fail(WSAENOTSOCK);
            if (!g_carrier || !g_links)
                return fail(WSAEHOSTUNREACH);
        }
        k = sock_of(s);
        if (!joined) {
            trace("link: connect %x: no game nearby", (unsigned)s);
            return fail(WSAEHOSTUNREACH);
        }
        hello_ask_link((uint16_t)ip, ntohs(a.sin_port));
        k = sock_of(s);
        if (!k)
            return fail(WSAENOTSOCK);
        if (k->fd >= 0)
            ::close(k->fd);
        k->fd = -1;
        k->inside = true;
        k->link = g_links->connect((uint16_t)ip, ntohs(a.sin_port));
        for (;;) {
            links_pump();
            k = sock_of(s);
            if (!k)
                return fail(WSAENOTSOCK);
            const link::State st = g_links ? g_links->state(k->link) : link::State::Refused;
            if (st == link::State::Open) {
                trace("link: connect %x -> node %u", (unsigned)s, (unsigned)(uint16_t)ip);
                return 0;
            }
            if (st != link::State::Connecting) {
                trace("link: connect %x: node %u did not answer", (unsigned)s, (unsigned)(uint16_t)ip);
                return fail(WSAECONNREFUSED);
            }
            wait(kSelectMs);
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
        return fail(WSAENETUNREACH);
    hello_ask(a);
    k = sock_of(s);
    if (!k)
        return fail(WSAENOTSOCK);
    if (::connect(k->fd, (sockaddr *)&a, sizeof a) == 0)
        return 0;
    if (errno != EINPROGRESS && errno != EWOULDBLOCK)
        return fail(wsa_of(errno));
    if (k->nonblock)
        return fail(WSAEWOULDBLOCK);
    const uint64_t connect_from = now_ms();
    for (uint32_t waited = 0, slept = 0; waited < kConnectMs; slept += kPollMs, waited = waited_ms(connect_from, slept)) {
        wait(kPollMs);
        k = sock_of(s);
        if (!k)
            return fail(WSAENOTSOCK);
        if (!readable(k->fd, POLLOUT))
            continue;
        int err = 0;
        socklen_t n = sizeof err;
        ::getsockopt(k->fd, SOL_SOCKET, SO_ERROR, &err, &n);
        trace("connect %x -> %d", (unsigned)s, err);
        return err ? fail(wsa_of(err)) : 0;
    }
    return fail(WSAETIMEDOUT);
}

}  // namespace

Result ws_connect(uint32_t s, const sockaddr_in *to)
{
    if (Sock *k = sock_of(s)) {
        k->live = true;
        note_socks();
    }
    const Result r = connect_try(s, to);
    const auto it = g_socks.find(s);
    if (r.value != 0 && it != g_socks.end() && !(it->second.nonblock && it->second.fd >= 0))   // (a connect not waited for is still on its way)
        it->second.live = false;
    note_socks();
    last_closed();
    return r;
}

Result ws_recv(uint32_t s, uint8_t *buf, uint32_t len, uint32_t flags)
{
    const uint32_t want = len;
    g_stats.recv++;
    stats_beat();
    const uint64_t recv_from = now_ms();
    for (uint32_t waited = 0, slept = 0;; slept += kPollMs, waited = waited_ms(recv_from, slept)) {
        links_pump();
        Sock *k = sock_of(s);
        if (!k)
            return fail(WSAENOTSOCK);
        if (k->inside) {
            if (!k->rx.empty()) {
                uint32_t n = 0;
                for (; n < want && n < k->rx.size(); n++)
                    buf[n] = k->rx[n];
                if (!(flags & 2))
                    k->rx.erase(k->rx.begin(), k->rx.begin() + n);
                return n;
            }
            if (k->peer_gone)
                return 0;
            if (k->nonblock) {
                g_stats.recv_none++;
                nothing_there();
                return fail(WSAEWOULDBLOCK);
            }
            if (k->rcv_ms && waited >= k->rcv_ms)
                return fail(WSAETIMEDOUT);
            wait(kPollMs);
            continue;
        }
        // Asked of poll first: a recv of nothing gives 0 on the console's sockets (seen in Azahar), which
        // is how a closed connection reads, so a 0 is believed only when poll said there was something.
        errno = EWOULDBLOCK;
        g_stats.host_calls++;
        const ssize_t n = readable(k->fd, POLLIN) ? ::recv(k->fd, buf, want, (flags & 2) ? MSG_PEEK : 0) : -1;
        if (n >= 0) {
            if (!n) {
                pollfd p{k->fd, POLLIN | POLLOUT, 0};
                const int pr = ::poll(&p, 1, 0);
                trace("recv %x: the other side closed (poll %d revents %x, asked %u, flags %x)", (unsigned)s, pr, (unsigned)p.revents,
                      (unsigned)want, (unsigned)flags);
            }
            return (uint32_t)n;
        }
        if (errno != EWOULDBLOCK && errno != EAGAIN) {
            trace("recv %x: errno %d", (unsigned)s, errno);
            return fail(wsa_of(errno));
        }
        if (k->nonblock) {
            g_stats.recv_none++;
            nothing_there();
            return fail(WSAEWOULDBLOCK);
        }
        if (k->rcv_ms && waited >= k->rcv_ms) {
            trace("recv %x: timed out after %u ms", (unsigned)s, (unsigned)k->rcv_ms);
            return fail(WSAETIMEDOUT);
        }
        wait(kPollMs);
    }
}

Result ws_send(uint32_t s, const uint8_t *buf, uint32_t len)
{
    uint32_t done = 0;
    g_stats.send++;
    while (done < len) {
        Sock *k = sock_of(s);
        if (!k)
            return fail(WSAENOTSOCK);
        const uint8_t *tmp = buf + done;
        const uint32_t part = len - done < kPart ? len - done : kPart;
        if (k->link >= 0) {
            links_pump();
            if (!g_links || k->peer_gone || g_links->state(k->link) != link::State::Open)
                return fail(WSAECONNRESET);
            const size_t took = g_links->send(k->link, tmp, part);
            done += (uint32_t)took;
            if (took)
                continue;
            if (k->nonblock)   // the stream holds all it may until the other end acknowledges some
                return done ? done : fail(WSAEWOULDBLOCK);
            wait(kSelectMs);
            continue;
        }
        if (k->inside) {
            const auto other = g_socks.find(k->peer);
            if (k->peer_gone || other == g_socks.end())
                return fail(WSAECONNRESET);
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
            return fail(wsa_of(errno));
        }
        if (k->nonblock)
            return done ? done : fail(WSAEWOULDBLOCK);
        wait(kPollMs);
    }
    return done;
}

Result ws_select(const Set in[3], uint64_t limit_ms, Set out[3])
{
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
                    return fail(WSAENOTSOCK);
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
            nothing_there();
        if (total || waited >= limit_ms) {
            if (n[2])
                trace("select: %u in error (the first %x)", (unsigned)n[2], (unsigned)ready[2][0]);
            for (int w = 0; w < 3; w++) {
                out[w].count = n[w];
                for (uint32_t i = 0; i < n[w]; i++)
                    out[w].socks[i] = ready[w][i];
            }
            g_stats.select_ms += (uint32_t)(now_ms() - from_ms);
            g_stats.select_host_ms += (uint32_t)((now_us() - from_us) / 1000);
            return total;
        }
        wait(kSelectMs);
    }
}

Result ws_ioctl(uint32_t s, uint32_t cmd, uint32_t *arg)
{
    Sock *k = sock_of(s);
    if (!k)
        return fail(WSAENOTSOCK);
    if (cmd == 0x8004667Eu) {   // FIONBIO
        k->nonblock = *arg != 0;
        trace("ioctlsocket %x FIONBIO %d", (unsigned)s, k->nonblock);
        return 0;
    }
    if (cmd == 0x4004667Fu && k->inside) {
        *arg = (uint32_t)k->rx.size();
        return 0;
    }
    if (cmd == 0x4004667Fu) {   // FIONREAD
#ifdef FIONREAD
        int n = 0;
        if (::ioctl(k->fd, FIONREAD, &n) != 0)
            return fail(wsa_of(errno));
#else   // libctru's ioctl has none: what a look without taking shows, up to the buffer here
        uint8_t look[2048];
        ssize_t n = readable(k->fd, POLLIN) ? ::recv(k->fd, look, sizeof look, MSG_PEEK) : 0;
        if (n < 0)
            n = 0;
#endif
        trace("ioctlsocket %x FIONREAD -> %d", (unsigned)s, (int)n);
        *arg = (uint32_t)n;
        return 0;
    }
    return fail(WSAEINVAL);
}

Result ws_setsockopt(uint32_t s, uint32_t level, uint32_t name, int v)
{
    Sock *k = sock_of(s);
    if (!k)
        return fail(WSAENOTSOCK);
    trace("setsockopt %x level %x name %x = %d", (unsigned)s, (unsigned)level, (unsigned)name, v);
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

Result ws_name(uint32_t s, bool peer, sockaddr_in *out)
{
    Sock *k = sock_of(s);
    if (!k)
        return fail(WSAENOTSOCK);
    sockaddr_in a{};
    socklen_t n = sizeof a;
    if (k->inside) {
        a.sin_family = AF_INET;
        a.sin_addr.s_addr = peer && k->link >= 0 && g_links ? htonl(kLinkNet | g_links->node(k->link)) : own_address();
        *out = a;
        return 0;
    }
    if ((peer ? ::getpeername(k->fd, (sockaddr *)&a, &n) : ::getsockname(k->fd, (sockaddr *)&a, &n)) != 0) {
        trace("%s %x: errno %d", peer ? "getpeername" : "getsockname", (unsigned)s, errno);
        return fail(wsa_of(errno));
    }
    *out = a;
    return 0;
}

void name_asked()
{
    link_sync();
    if (!g_links)
        ensure_up();
}

uint32_t name_address()
{
    return g_net_is_up || g_links ? own_address() : 0x0100007Fu;   // the address may come with the network
}

void install(Host host)
{
    g_host = std::move(host);
}

void enable(bool on, bool trace_calls, std::function<bool()> bring_up)
{
    g_net_on.store(on, std::memory_order_relaxed);
    g_net_trace.store(trace_calls, std::memory_order_relaxed);
    if (bring_up)
        g_net_up = std::move(bring_up);
    logf("net: the game's sockets are %s", on ? "the host's" : "off");
}
bool enabled() { return g_net_on.load(std::memory_order_relaxed); }

// Local wireless on or off as it is wanted (link_wanted), taken up while the game has no socket:
// at the TCP/IP menu's first question, not in the middle of a game.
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

uint32_t sockets_open() { return g_socks_open.load(std::memory_order_relaxed); }
int role() { return g_net_role.load(std::memory_order_relaxed); }
void set_hello(const std::string &line)
{
    while (g_hello_lock.test_and_set(std::memory_order_acquire)) {}
    g_hello_mine = line;
    g_hello_lock.clear(std::memory_order_release);
}
bool peer_hello(std::string *line)
{
    if (!g_hello_known.load(std::memory_order_relaxed))
        return false;
    while (g_hello_lock.test_and_set(std::memory_order_acquire)) {}
    *line = g_hello_peer;
    g_hello_lock.clear(std::memory_order_release);
    return true;
}
void refuse(bool on) { g_net_refused.store(on, std::memory_order_relaxed); }
bool take_refusal() { return g_net_refusal_met.exchange(false, std::memory_order_relaxed); }
void link_wanted(bool on) { g_link_wanted.store(on, std::memory_order_relaxed); }

void set_link(link::Carrier *carrier)
{
    for (auto &kv : g_socks)   // the old network's streams are gone with it
        if (kv.second.link >= 0)
            kv.second.peer_gone = true, kv.second.link = -1;
    delete g_links;
    g_links = nullptr;
    g_carrier = carrier;
}

}  // namespace net
}  // namespace rt
