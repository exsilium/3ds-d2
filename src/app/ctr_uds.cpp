// The console's local wireless (UDS) as the carrier of the game's connections (issue #178): play
// between consoles with no access point. rt_net_link makes streams of its datagrams and the socket
// shims give them to the game (rt::net_set_link).
//
// The console that hosts makes a network when the game begins to listen and is node 1 in it; one that
// joins scans for such a network when the game connects, enters the first found and is given its node.
// Every call is made on the game's host thread (from the shims), so nothing here is locked.
#include "runtime/rt_host.h"
#include "runtime/rt_net_link.h"

#include <3ds.h>
#include <cstdarg>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <malloc.h>

namespace uds {
namespace {

constexpr u32 kCommId = 0x3D5D2178;       // this port's networks, told from every other title's
constexpr u8 kNetKind = 1;                // and this protocol's from a later, different one
constexpr u8 kChannel = 1;                // UDS's data channel for the streams
const char kPass[] = "3ds-d2 local game"; // the networks' passphrase (it keeps other titles out, no more)
constexpr size_t kSharedMem = 0x4000;
constexpr size_t kScanBuf = 0x4000;

void say(const char *fmt, ...) __attribute__((format(printf, 1, 2)));
void say(const char *fmt, ...)
{
    char line[200];
    va_list ap;
    va_start(ap, fmt);
    std::vsnprintf(line, sizeof line, fmt, ap);
    va_end(ap);
    rt::logf("wireless: %s", line);
}

struct Radio : rt::link::Carrier {
    bool up = false;        // udsInit done
    bool in_network = false;
    bool hosting = false;
    u16 me = 0;
    udsBindContext bind{};
    u32 not_sent = 0;

    bool bring_up()
    {
        if (up)
            return true;
        const Result r = udsInit(kSharedMem, nullptr);
        if (R_FAILED(r)) {
            say("the service did not start (%08lx): is the wireless switch on?", (unsigned long)r);
            return false;
        }
        up = true;
        return true;
    }
    void leave()
    {
        if (!in_network)
            return;
        udsUnbind(&bind);
        if (hosting)
            udsDestroyNetwork();
        else
            udsDisconnectNetwork();
        say("%s", hosting ? "the network is given up" : "left the network");
        in_network = hosting = false;
        me = 0;
    }
    void read_node()
    {
        udsConnectionStatus st{};
        if (R_SUCCEEDED(udsGetConnectionStatus(&st)))
            me = st.cur_NetworkNodeID;
    }

    uint16_t node() override { return me; }

    bool host(bool on) override
    {
        if (!on) {
            if (hosting)
                leave();
            return true;
        }
        if (in_network && hosting)
            return true;
        leave();
        if (!bring_up())
            return false;
        udsNetworkStruct net;
        udsGenerateDefaultNetworkStruct(&net, kCommId, kNetKind, UDS_MAXNODES);
        const Result r = udsCreateNetwork(&net, kPass, sizeof kPass, &bind, kChannel, UDS_DEFAULT_RECVBUFSIZE);
        if (R_FAILED(r)) {
            say("the network could not be made (%08lx)", (unsigned long)r);
            return false;
        }
        in_network = hosting = true;
        read_node();
        u8 channel = 0;
        udsGetChannel(&channel);
        say("hosting a network on channel %u, this console is node %u", (unsigned)channel, (unsigned)me);
        return true;
    }

    bool join() override
    {
        if (in_network)
            return true;
        if (!bring_up())
            return false;
        void *buf = std::malloc(kScanBuf);
        if (!buf)
            return false;
        bool joined = false;
        for (int pass = 0; pass < 3 && !joined; pass++) {   // a beacon is easily missed in one scan
            udsNetworkScanInfo *found = nullptr;
            size_t count = 0;
            std::memset(buf, 0, kScanBuf);
            const Result r = udsScanBeacons(buf, kScanBuf, &found, &count, kCommId, kNetKind, nullptr, false);
            if (R_FAILED(r)) {
                say("the scan failed (%08lx)", (unsigned long)r);
                continue;
            }
            say("scan %d: %u game%s nearby", pass + 1, (unsigned)count, count == 1 ? "" : "s");
            for (size_t i = 0; i < count && !joined; i++) {
                char name[11] = "";
                udsGetNodeInfoUsername(&found[i].nodes[0], name);
                Result cr = -1;
                for (int attempt = 0; attempt < 5 && R_FAILED(cr); attempt++)
                    cr = udsConnectNetwork(&found[i].network, kPass, sizeof kPass, &bind, UDS_BROADCAST_NETWORKNODEID,
                                           UDSCONTYPE_Client, kChannel, UDS_DEFAULT_RECVBUFSIZE);
                if (R_FAILED(cr)) {
                    say("%s's game could not be entered (%08lx)", name, (unsigned long)cr);
                    continue;
                }
                in_network = joined = true;
                hosting = false;
                read_node();
                say("in %s's game (%u of %u consoles), this console is node %u", name, (unsigned)found[i].network.total_nodes + 1,
                    (unsigned)found[i].network.max_nodes, (unsigned)me);
            }
            std::free(found);
        }
        std::free(buf);
        if (!joined)
            say("no game nearby");
        return joined;
    }

    void idle() override { leave(); }

    bool send(uint16_t to, const uint8_t *p, size_t n) override
    {
        if (!in_network)
            return true;   // nowhere to send: as lost
        const Result r = udsSendTo(to, kChannel, UDS_SENDFLAG_Default, p, n);
        if (R_SUCCEEDED(r))
            return true;
        if (UDS_CHECK_SENDTO_FATALERROR(r)) {
            if (!(not_sent++ & 0xff))
                say("a datagram to node %u was not sent (%08lx)", (unsigned)to, (unsigned long)r);
            return true;   // as lost; the stream sends again
        }
        return false;      // the radio's buffer is full: later
    }

    size_t recv(uint16_t *from, uint8_t *buf, size_t cap) override
    {
        if (!in_network)
            return 0;
        size_t got = 0;
        u16 src = 0;
        if (R_FAILED(udsPullPacket(&bind, buf, cap, &got, &src)) || !got)
            return 0;
        *from = src;
        return got;
    }
};

Radio g_radio;

}  // namespace

// The game's sockets over local wireless from now on (before the game runs).
void enable()
{
    rt::net_set_link(&g_radio);
}

// At the game's end, before anything else needs the radio (the report's upload).
void shutdown()
{
    g_radio.leave();
    if (g_radio.up)
        udsExit();
    g_radio.up = false;
}

}  // namespace uds
