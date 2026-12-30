// The game's sockets on the red build (issue #206; docs/red-parity.md rows I1 to I4,
// docs/red-network.md): the port's own (src/runtime/rt_net_core.cpp, the AOT build's too), reached
// from the game's Winsock layer, whose every call on the 3DS is handed here as it comes
// (tools/redivivus/patches/0010-network-seams.patch, Win32Posix/SocketsBsd.cpp).
//
// What is this core's own is only the passing on: a Winsock address read from and written to the
// layer's memory, the layer's select entries turned into the core's three sets and back, and the
// wait inside a call, which here is a sleep: the game's other threads are the system's own and
// run meanwhile. rt_host.h's network functions are answered by the core, as the AOT build's glue
// answers them (src/runtime/rt_shims_net.cpp).
#include "runtime/rt_host.h"
#include "runtime/rt_net_core.h"

#include <3ds.h>

#include <cstdio>
#include <cstring>

extern "C" {
struct RedNetResult {
    unsigned value, error;
};
struct RedNetPoll {   // (Win32PosixBsd::PollEntry)
    int fd;
    uint8_t want, ready;
};
}

namespace {

namespace net = rt::net;

constexpr uint32_t kFault = 10014;   // WSAEFAULT
constexpr uint32_t kInval = 10022;   // WSAEINVAL

RedNetResult done(const net::Result &r) { return {r.value, r.error}; }

// A Winsock sockaddr_in: the family in 16 bits, the port and the address in network order.
bool read_addr(const void *win, int len, sockaddr_in *out)
{
    if (!win || len < 8)
        return false;
    const uint8_t *p = static_cast<const uint8_t *>(win);
    uint16_t family;
    std::memcpy(&family, p, 2);
    *out = sockaddr_in{};
    out->sin_family = family == 2 ? AF_INET : family;
    std::memcpy(&out->sin_port, p + 2, 2);
    std::memcpy(&out->sin_addr.s_addr, p + 4, 4);
    return true;
}

void write_addr(void *win, int *len, const sockaddr_in &a)
{
    if (!win || !len || *len < 8)
        return;
    uint8_t out[16] = {};
    const uint16_t family = 2;   // AF_INET, as Winsock numbers it
    std::memcpy(out, &family, 2);
    std::memcpy(out + 2, &a.sin_port, 2);
    std::memcpy(out + 4, &a.sin_addr.s_addr, 4);
    const int n = *len < 16 ? *len : 16;
    std::memcpy(win, out, (size_t)n);
    *len = n;
}

bool g_installed;

void install()
{
    if (g_installed)
        return;
    g_installed = true;
    net::Host h;
    h.wait = [](uint32_t ms) { svcSleepThread((s64)ms * 1000000); };
    h.waits_inside = [] { return true; };
    h.now_ms = [] { return rt::now_ms(); };
    h.now_us = [] { return rt::now_us(); };
    h.log = [](const char *line) { rt::logf("%s", line); };
    net::install(std::move(h));
}

}   // namespace

// rt_host.h's, for the app: the core's.
namespace rt {
void net_enable(bool on, bool trace_calls, std::function<bool()> bring_up)
{
    install();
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
}   // namespace rt

extern "C" {

RedNetResult RedNetSocket(int af, int type)
{
    if (!net::enabled())
        return {net::kSocketError, 10050};   // WSAENETDOWN
    return done(net::ws_socket((uint32_t)af, (uint32_t)type));
}

RedNetResult RedNetClose(int s) { return done(net::ws_close((uint32_t)s)); }

RedNetResult RedNetConnect(int s, const void *win, int len)
{
    sockaddr_in a;
    return done(net::ws_connect((uint32_t)s, read_addr(win, len, &a) ? &a : nullptr));
}

RedNetResult RedNetBind(int s, const void *win, int len)
{
    sockaddr_in a;
    if (!read_addr(win, len, &a))
        return {net::kSocketError, kFault};
    return done(net::ws_bind((uint32_t)s, &a));
}

RedNetResult RedNetListen(int s, int backlog) { return done(net::ws_listen((uint32_t)s, backlog)); }

RedNetResult RedNetAccept(int s, void *win, int *len)
{
    sockaddr_in a{};
    const net::Result r = net::ws_accept((uint32_t)s, &a);
    if (!r.error)
        write_addr(win, len, a);
    return done(r);
}

RedNetResult RedNetSend(int s, const char *buf, int len)
{
    if (len < 0 || (!buf && len))
        return {net::kSocketError, kFault};
    return done(net::ws_send((uint32_t)s, reinterpret_cast<const uint8_t *>(buf), (uint32_t)len));
}

RedNetResult RedNetRecv(int s, char *buf, int len, int flags)
{
    if (len < 0 || (!buf && len))
        return {net::kSocketError, kFault};
    return done(net::ws_recv((uint32_t)s, reinterpret_cast<uint8_t *>(buf), (uint32_t)len, (uint32_t)flags));
}

RedNetResult RedNetSetOption(int s, int level, int name, int value)
{
    return done(net::ws_setsockopt((uint32_t)s, (uint32_t)level, (uint32_t)name, value));
}

RedNetResult RedNetIoctl(int s, uint32_t cmd, uint32_t *arg)
{
    if (!arg)
        return {net::kSocketError, kFault};
    return done(net::ws_ioctl((uint32_t)s, cmd, arg));
}

RedNetResult RedNetName(int s, int peer, void *win, int *len)
{
    sockaddr_in a{};
    const net::Result r = net::ws_name((uint32_t)s, peer != 0, &a);
    if (!r.error)
        write_addr(win, len, a);
    return done(r);
}

// The layer's select: an entry a socket, with the sets it was in. The core's is Winsock's own
// three sets, and its result the count of sockets in them.
RedNetResult RedNetSelect(void *entries, int count, int timeout_ms)
{
    RedNetPoll *e = static_cast<RedNetPoll *>(entries);
    if (!e || count <= 0)
        return {net::kSocketError, kInval};
    net::Set in[3], out[3];
    for (int i = 0; i < count; i++) {
        e[i].ready = 0;
        for (int w = 0; w < 3; w++)
            if ((e[i].want & (1 << w)) && in[w].count < 64)
                in[w].socks[in[w].count++] = (uint32_t)e[i].fd;
    }
    const net::Result r = net::ws_select(in, timeout_ms < 0 ? ~0ull : (uint64_t)timeout_ms, out);
    if (r.error)
        return done(r);
    for (int w = 0; w < 3; w++)
        for (uint32_t k = 0; k < out[w].count; k++)
            for (int i = 0; i < count; i++)
                if ((uint32_t)e[i].fd == out[w].socks[k])
                    e[i].ready |= (uint8_t)(1 << w);
    return done(r);
}

// This machine's name asked for (no name given), or a name's address: this machine's own, or a
// dotted address itself. In network order.
uint32_t RedNetHostAddress(const char *name)
{
    net::link_sync();
    if (!name) {
        if (net::enabled())
            net::name_asked();
        return 0;
    }
    unsigned a, b, c, d;
    if (net::enabled() && std::sscanf(name, "%u.%u.%u.%u", &a, &b, &c, &d) == 4 && a < 256 && b < 256 && c < 256 && d < 256)
        return a | (b << 8) | (c << 16) | (d << 24);
    return net::enabled() ? net::name_address() : 0x0100007Fu;
}

}   // extern "C"
