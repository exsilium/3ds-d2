// rt_net_link.cpp over a bad carrier: see the Makefile.
#include "runtime/rt_net_link.h"

#include <cstdio>
#include <cstdlib>
#include <deque>
#include <vector>

using namespace rt::link;

namespace {

uint32_t g_rand = 12345;
uint32_t rnd(uint32_t n)
{
    g_rand = g_rand * 1664525u + 1013904223u;
    return (g_rand >> 8) % n;
}

// Two nodes (1 and 2) and the air between: each datagram lost, doubled, held back or refused by the
// sender's radio with the given chances in a thousand.
struct Air {
    struct Datagram {
        uint64_t at;
        uint16_t from;
        std::vector<uint8_t> bytes;
    };
    std::deque<Datagram> to[3];
    uint64_t now = 0;
    uint32_t lose = 0, twice = 0, late = 0, busy = 0;
    bool cut = false;   // nothing gets through any more
};

struct Radio : Carrier {
    Air &air;
    uint16_t me;
    Radio(Air &a, uint16_t m) : air(a), me(m) {}
    bool send(uint16_t node, const uint8_t *p, size_t n) override
    {
        if (rnd(1000) < air.busy)
            return false;
        if (air.cut || rnd(1000) < air.lose || node < 1 || node > 2)
            return true;
        const int copies = rnd(1000) < air.twice ? 2 : 1;
        for (int k = 0; k < copies; k++)
            air.to[node].push_back({air.now + (rnd(1000) < air.late ? 5 + rnd(40) : 0), me, std::vector<uint8_t>(p, p + n)});
        return true;
    }
    size_t recv(uint16_t *node, uint8_t *buf, size_t cap) override
    {
        std::deque<Air::Datagram> &q = air.to[me];
        for (size_t i = 0; i < q.size(); i++)
            if (q[i].at <= air.now) {
                const size_t n = q[i].bytes.size() < cap ? q[i].bytes.size() : cap;
                std::copy(q[i].bytes.begin(), q[i].bytes.begin() + n, buf);
                *node = q[i].from;
                q.erase(q.begin() + i);
                return n;
            }
        return 0;
    }
};

int g_failed = 0;
void check(bool ok, const char *what)
{
    std::printf("%s %s\n", ok ? "ok  " : "FAIL", what);
    g_failed += !ok;
}

struct Pair {
    Air air;
    Radio ra{air, 1}, rb{air, 2};
    Links a{ra}, b{rb};
    void step(uint32_t ms = 2)
    {
        air.now += ms;
        a.pump(air.now);
        b.pump(air.now);
    }
    template <class F> bool until(F done, uint32_t ms)
    {
        for (uint32_t t = 0; t < ms; t += 2) {
            if (done())
                return true;
            step();
        }
        return done();
    }
};

uint8_t byte_at(uint32_t i, uint32_t salt) { return (uint8_t)((i * 2654435761u + salt) >> 13); }

// `total` bytes each way over one stream, in pieces as the game sends them; true when both arrived whole.
bool both_ways(Pair &p, int ca, int cb, uint32_t total, uint32_t limit_ms)
{
    uint32_t sent_a = 0, sent_b = 0, got_a = 0, got_b = 0;
    bool good = true;
    uint8_t buf[3000];
    const bool done = p.until(
        [&] {
            for (int side = 0; side < 2; side++) {
                Links &l = side ? p.b : p.a;
                const int c = side ? cb : ca;
                uint32_t &sent = side ? sent_b : sent_a, &got = side ? got_b : got_a;
                if (sent < total) {
                    const uint32_t n = std::min<uint32_t>(1 + rnd(2500), total - sent);
                    for (uint32_t i = 0; i < n; i++)
                        buf[i] = byte_at(sent + i, side);
                    sent += (uint32_t)l.send(c, buf, n);
                }
                const size_t n = l.recv(c, buf, sizeof buf, false);
                for (size_t i = 0; i < n; i++)
                    good = good && buf[i] == byte_at(got + (uint32_t)i, !side);
                got += (uint32_t)n;
            }
            return got_a == total && got_b == total;
        },
        limit_ms);
    return done && good;
}

}  // namespace

int main()
{
    {   // a clean carrier, on a clock that has run for a day before the first connect
        Pair p;
        p.air.now = 86400000;
        p.b.listen(4000, true);
        const int ca = p.a.connect(2, 4000);
        check(p.a.state(ca) == State::Connecting, "a connect starts as Connecting");
        int cb = -1;
        check(p.until([&] { return (cb = cb < 0 ? p.b.accept(4000) : cb) >= 0 && p.a.state(ca) == State::Open; }, 1000),
              "connected and accepted");
        check(p.b.accept(4000) < 0, "accepted once");
        check(both_ways(p, ca, cb, 300000, 20000), "300,000 bytes each way, whole and in order");
        check(p.a.counts().resent == 0 && p.b.counts().resent == 0, "nothing sent twice on a clean carrier");
        p.a.close(ca);
        check(p.a.state(ca) == State::None, "a closed stream is gone for its owner");
        check(p.until([&] { return p.b.state(cb) == State::Closed; }, 1000), "the other end sees it closed");
    }
    {   // a bad one: 15% lost, 5% doubled, 20% late by 5 to 45 ms, the radio busy 5% of the time
        Pair p;
        p.air.lose = 150, p.air.twice = 50, p.air.late = 200, p.air.busy = 50;
        p.b.listen(4000, true);
        const int ca = p.a.connect(2, 4000);
        int cb = -1;
        check(p.until([&] { return (cb = cb < 0 ? p.b.accept(4000) : cb) >= 0 && p.a.state(ca) == State::Open; }, 5000),
              "bad carrier: connected");
        check(both_ways(p, ca, cb, 200000, 600000), "bad carrier: 200,000 bytes each way, whole and in order");
        std::printf("     a: %llu datagrams sent, %llu of them again, %llu arrived out of order at b\n",
                    (unsigned long long)p.a.counts().sent, (unsigned long long)p.a.counts().resent,
                    (unsigned long long)p.b.counts().out_of_order);
        // The last bytes before a close still arrive.
        uint8_t tail[5000];
        for (uint32_t i = 0; i < sizeof tail; i++)
            tail[i] = byte_at(i, 77);
        check(p.a.send(ca, tail, sizeof tail) == sizeof tail, "bad carrier: 5,000 bytes taken before a close");
        p.a.close(ca);
        uint32_t got = 0;
        bool good = true;
        uint8_t buf[512];
        check(p.until(
                  [&] {
                      const size_t n = p.b.recv(cb, buf, sizeof buf, false);
                      for (size_t i = 0; i < n; i++)
                          good = good && buf[i] == byte_at(got + (uint32_t)i, 77);
                      got += (uint32_t)n;
                      return got == sizeof tail && p.b.state(cb) == State::Closed;
                  },
                  20000) && good,
              "bad carrier: they arrive, then the stream is Closed");
    }
    {   // nobody listening, nobody there, several at once, a node that goes silent
        Pair p;
        const int refused = p.a.connect(2, 4001);
        check(p.until([&] { return p.a.state(refused) == State::Refused; }, 1000), "a port nobody listens on: Refused at once");
        p.a.close(refused);
        const int nobody = p.a.connect(7, 4000);
        check(!p.until([&] { return p.a.state(nobody) != State::Connecting; }, Links::kConnectMs - 500),
              "nobody at that node: still Connecting before the limit");
        check(p.until([&] { return p.a.state(nobody) == State::Refused; }, 1500), "then Refused");
        p.a.close(nobody);

        p.b.listen(4000, true);
        int ca[3], cb[3] = {-1, -1, -1};
        for (int &c : ca)
            c = p.a.connect(2, 4000);
        check(p.until(
                  [&] {
                      for (int &c : cb)
                          if (c < 0)
                              c = p.b.accept(4000);
                      return cb[2] >= 0 && p.a.state(ca[0]) == State::Open && p.a.state(ca[1]) == State::Open &&
                             p.a.state(ca[2]) == State::Open;
                  },
                  2000),
              "three streams at once");
        bool each = true;
        for (int k = 0; k < 3; k++) {
            const uint8_t mark = (uint8_t)(0x40 + k);
            p.a.send(ca[k], &mark, 1);
        }
        p.until([&] { return p.b.readable(cb[0]) && p.b.readable(cb[1]) && p.b.readable(cb[2]); }, 1000);
        uint8_t seen[3] = {0, 0, 0};
        for (int k = 0; k < 3; k++) {
            uint8_t m = 0;
            p.b.recv(cb[k], &m, 1, false);
            if (m >= 0x40 && m < 0x43)
                seen[m - 0x40]++;
        }
        each = seen[0] == 1 && seen[1] == 1 && seen[2] == 1;
        check(each, "each one's byte arrives on its own stream");

        p.air.cut = true;
        check(!p.until([&] { return p.a.state(ca[0]) != State::Open; }, Links::kLostMs - 1000), "a silent node: still Open before the limit");
        check(p.until([&] { return p.a.state(ca[0]) == State::Lost && p.b.state(cb[0]) == State::Lost; }, 3000), "then Lost, on both sides");
        p.b.node_gone(1);
        check(p.b.state(cb[1]) == State::Lost, "a node said to be gone: its streams are Lost");
    }
    std::printf("%s\n", g_failed ? "link: FAILED" : "link: all passed");
    return g_failed ? 1 : 0;
}
