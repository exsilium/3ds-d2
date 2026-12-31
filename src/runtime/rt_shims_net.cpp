// WS2_32 / WSOCK32. Off (the default): Winsock starts, the host has a name
// and a loopback address, and every socket call fails with "network down";
// the game probes its TCP/IP support at startup and carries on without it
// (single player and the local menus need no network). On (rt::net_enable,
// issue #178): the game's sockets are the host's, over POSIX calls that
// both the Linux lane and libctru's soc:U have. The game uses TCP alone.
//
// The sockets themselves, and all the port adds to them, are rt_net_core's
// (issue #206: one code for whichever core runs the game). What is here is
// the compiled Game.exe's side: each call's arguments read from the guest,
// its results written into the guest's memory, the guest's last error, and
// the wait a call the guest means to block takes between its tries
// (wait_guest): the other guest threads run meanwhile, on either scheduler.
//
// Imported by ordinal, so each function is registered under its ordinal and
// its name.
//
// DSOUND lives here too for now: DirectSoundCreate reports "no driver" and
// the game runs silent until an ndsp-backed sink exists.
#include "runtime/rt_cpu_aot.h"
#include "runtime/rt_host.h"
#include "runtime/rt_layout.h"
#include "runtime/rt_net_core.h"
#include "runtime/rt_net_link.h"

#include "runtime/bridge.h"
#include "runtime/cpu.h"
#include "runtime/guest_scratch.h"

#include <cstdio>
#include <cstring>
#include <functional>
#include <netinet/in.h>
#include <string>
#include <vector>

using namespace d2rt;

namespace rt {
namespace {

constexpr uint32_t kSocketError = net::kSocketError;   // SOCKET_ERROR / INVALID_SOCKET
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

// What the core answered, given to the guest: its value, and its error as the thread's last where it failed.
uint32_t result(Cpu &c, const net::Result &r)
{
    if (r.error)
        set_last_error(c, r.error);
    return r.value;
}

// The calling thread off the core for `ms`, inside the call. A sleep asked of the scheduler from a shim
// only marks the thread: it leaves the core when the shim returns. So under the compiled code's CPU,
// whose threads have host stacks of their own, the thread is switched away from here and the call goes
// on when the scheduler runs it again. (Without that the loops of the core's calls never waited: a select
// asked for 100 ms made its 25 tries at once, 7,200 calls a second into the host's sockets, and the server's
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

// The guest CPU of the call the core is answering now, for the wait the core asks for inside it. Another
// thread's call may come while this one waits: it is put back when the wait ends.
Cpu *g_cpu = nullptr;
// The core given this side's wait, clock and log (once; before its first call or line).
void core_host()
{
    static bool given = false;
    if (given)
        return;
    given = true;
    net::Host h;
    h.wait = [](uint32_t ms) {
        Cpu *c = g_cpu;
        wait_guest(*c, ms);
        g_cpu = c;
    };
    h.waits_inside = [] { return d2rt::cpu_is_aot(*g_cpu); };
    h.now_ms = [] { return now_ms(); };
    h.now_us = [] { return now_us(); };
    h.log = [](const char *line) { logf("%s", line); };
    net::install(std::move(h));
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

uint32_t net_socket(Cpu &c)
{
    g_cpu = &c;
    return result(c, net::ws_socket(c.arg(0), c.arg(1)));
}

uint32_t net_close(Cpu &c)
{
    g_cpu = &c;
    return result(c, net::ws_close(c.arg(0)));
}

uint32_t net_bind(Cpu &c)
{
    g_cpu = &c;
    sockaddr_in a;
    const bool read = read_addr(c, c.arg(1), c.arg(2), a);
    return result(c, net::ws_bind(c.arg(0), read ? &a : nullptr));
}

uint32_t net_listen(Cpu &c)
{
    g_cpu = &c;
    return result(c, net::ws_listen(c.arg(0), (int)c.arg(1)));
}

uint32_t net_accept(Cpu &c)
{
    g_cpu = &c;
    const uint32_t s = c.arg(0), addr = c.arg(1), len = c.arg(2);
    sockaddr_in a{};
    const net::Result r = net::ws_accept(s, &a);
    if (!r.error)
        write_addr(c, addr, len, a);
    return result(c, r);
}

uint32_t net_connect(Cpu &c)
{
    g_cpu = &c;
    const uint32_t s = c.arg(0);
    sockaddr_in a;
    const bool read = read_addr(c, c.arg(1), c.arg(2), a);
    return result(c, net::ws_connect(s, read ? &a : nullptr));
}

uint32_t net_recv(Cpu &c)
{
    g_cpu = &c;
    const uint32_t s = c.arg(0), buf = c.arg(1), len = c.arg(2), flags = c.arg(3);
    uint8_t tmp[2048];
    const uint32_t want = len < sizeof tmp ? len : (uint32_t)sizeof tmp;
    const net::Result r = net::ws_recv(s, tmp, want, flags);
    if (!r.error && r.value)
        c.write(buf, tmp, r.value);
    return result(c, r);
}

uint32_t net_send(Cpu &c)
{
    g_cpu = &c;
    const uint32_t s = c.arg(0), buf = c.arg(1), len = c.arg(2);
    uint8_t tmp[2048];
    std::vector<uint8_t> big;   // (the game's packets fit tmp)
    uint8_t *bytes = tmp;
    if (len > sizeof tmp) {
        big.resize(len);
        bytes = big.data();
    }
    c.read(buf, bytes, len);
    return result(c, net::ws_send(s, bytes, len));
}

// Winsock's fd_set in guest memory: a count, then that many sockets (64 at most).
struct GuestSet {
    uint32_t va = 0;
    net::Set set;
};
GuestSet read_set(Cpu &c, uint32_t va)
{
    GuestSet g;
    g.va = va;
    if (va) {
        g.set.count = c.read_u32(va);
        if (g.set.count > 64)
            g.set.count = 64;
        for (uint32_t i = 0; i < g.set.count; i++)
            g.set.socks[i] = c.read_u32(va + 4 + 4 * i);
    }
    return g;
}

uint32_t net_select(Cpu &c)
{
    g_cpu = &c;
    const GuestSet in[3] = {read_set(c, c.arg(1)), read_set(c, c.arg(2)), read_set(c, c.arg(3))};
    const uint32_t tv = c.arg(4);
    const uint64_t limit_ms = tv ? (uint64_t)c.read_u32(tv) * 1000 + c.read_u32(tv + 4) / 1000 : ~0ull;
    const net::Set asked[3] = {in[0].set, in[1].set, in[2].set};
    net::Set ready[3];
    const net::Result r = net::ws_select(asked, limit_ms, ready);
    if (!r.error)
        for (int w = 0; w < 3; w++)
            if (in[w].va) {
                c.write_u32(in[w].va, ready[w].count);
                for (uint32_t i = 0; i < ready[w].count; i++)
                    c.write_u32(in[w].va + 4 + 4 * i, ready[w].socks[i]);
            }
    return result(c, r);
}

uint32_t net_fd_isset(Cpu &c)
{
    const GuestSet g = read_set(c, c.arg(1));
    for (uint32_t i = 0; i < g.set.count; i++)
        if (g.set.socks[i] == c.arg(0))
            return 1;
    return 0;
}

uint32_t net_ioctl(Cpu &c)
{
    g_cpu = &c;
    const uint32_t cmd = c.arg(1), argp = c.arg(2);
    uint32_t arg = cmd == 0x8004667Eu /*FIONBIO*/ ? c.read_u32(argp) : 0;
    const net::Result r = net::ws_ioctl(c.arg(0), cmd, &arg);
    if (!r.error && cmd == 0x4004667Fu /*FIONREAD*/)
        c.write_u32(argp, arg);
    return result(c, r);
}

uint32_t net_setsockopt(Cpu &c)
{
    g_cpu = &c;
    const uint32_t level = c.arg(1), name = c.arg(2), val = c.arg(3), len = c.arg(4);
    const int v = val && len >= 4 ? (int)c.read_u32(val) : val && len ? (int)(c.read_u32(val) & 0xff) : 0;
    return result(c, net::ws_setsockopt(c.arg(0), level, name, v));
}

uint32_t net_name(Cpu &c, bool peer)
{
    g_cpu = &c;
    sockaddr_in a{};
    const net::Result r = net::ws_name(c.arg(0), peer, &a);
    if (!r.error)
        write_addr(c, c.arg(1), c.arg(2), a);
    return result(c, r);
}

uint32_t loopback_hostent(Cpu &c)
{
    net::link_sync();
    if (g_hostent) {
        if (net::enabled())
            c.write_u32(g_hostent + 16, net::name_address());   // the address may come with the network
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
    c.write_u32(addr, net::enabled() ? net::name_address() : 0x0100007Fu);   // network order
    c.write_u32(list, addr);
    c.write_u32(list + 4, 0);
    c.write_u32(aliases, 0);
    g_hostent = base;
    return base;
}

}  // namespace

// rt_host.h's, for the embedder: the core's.
void net_enable(bool on, bool trace_calls, std::function<bool()> bring_up)
{
    core_host();
    net::enable(on, trace_calls, std::move(bring_up));
}
bool net_enabled() { return net::enabled(); }
uint32_t net_sockets_open() { return net::sockets_open(); }
int net_role() { return net::role(); }
void net_set_hello(const std::string &line) { net::set_hello(line); }
bool net_peer_hello(std::string *line) { return net::peer_hello(line); }
void net_refuse(bool on) { net::refuse(on); }
bool net_take_refusal() { return net::take_refusal(); }
void net_link_wanted(bool on) { net::link_wanted(on); }
void net_set_link(link::Carrier *carrier) { net::set_link(carrier); }

void install_net(Bridge &br)
{
    core_host();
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
             if (net::enabled())
                 net::name_asked();
             c.write(c.arg(0), "localhost", 10);
             return 0;
         }},
        {52, "gethostbyname", 1, [](Cpu &c) {
             // This machine's name gives its address; a dotted address gives itself. No name is looked up
             // (the game's TCP/IP games are joined by address).
             const uint32_t h = loopback_hostent(c);
             unsigned a, b, d, e;
             const std::string s = read_cstr(c, c.arg(0), 64);
             if (net::enabled() && std::sscanf(s.c_str(), "%u.%u.%u.%u", &a, &b, &d, &e) == 4 && a < 256 &&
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
        {23, "socket", 3, [](Cpu &c) { return net::enabled() ? net_socket(c) : fail(c, WSAENETDOWN); }},
        {3, "closesocket", 1, [](Cpu &c) { return net::enabled() ? net_close(c) : fail(c, WSAENOTSOCK); }},
        {1, "accept", 3, [](Cpu &c) { return net::enabled() ? net_accept(c) : fail(c, WSAENOTSOCK); }},
        {2, "bind", 3, [](Cpu &c) { return net::enabled() ? net_bind(c) : fail(c, WSAENOTSOCK); }},
        {4, "connect", 3, [](Cpu &c) { return net::enabled() ? net_connect(c) : fail(c, WSAENOTSOCK); }},
        {5, "getpeername", 3, [](Cpu &c) { return net::enabled() ? net_name(c, true) : fail(c, WSAENOTSOCK); }},
        {6, "getsockname", 3, [](Cpu &c) { return net::enabled() ? net_name(c, false) : fail(c, WSAENOTSOCK); }},
        {7, "getsockopt", 5, [](Cpu &c) { return fail(c, WSAENOTSOCK); }},
        {10, "ioctlsocket", 3, [](Cpu &c) { return net::enabled() ? net_ioctl(c) : fail(c, WSAENOTSOCK); }},
        {13, "listen", 2, [](Cpu &c) { return net::enabled() ? net_listen(c) : fail(c, WSAENOTSOCK); }},
        {16, "recv", 4, [](Cpu &c) { return net::enabled() ? net_recv(c) : fail(c, WSAENOTSOCK); }},
        {17, "recvfrom", 6, [](Cpu &c) { return fail(c, WSAENOTSOCK); }},
        {18, "select", 5, [](Cpu &c) { return net::enabled() ? net_select(c) : fail(c, WSAEINVAL); }},
        {19, "send", 4, [](Cpu &c) { return net::enabled() ? net_send(c) : fail(c, WSAENOTSOCK); }},
        {20, "sendto", 6, [](Cpu &c) { return fail(c, WSAENOTSOCK); }},
        {21, "setsockopt", 5, [](Cpu &c) { return net::enabled() ? net_setsockopt(c) : fail(c, WSAENOTSOCK); }},
        {22, "shutdown", 2, [](Cpu &c) { return fail(c, WSAENOTSOCK); }},
        {151, "__WSAFDIsSet", 2, [](Cpu &c) { return net::enabled() ? net_fd_isset(c) : 0u; }},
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
