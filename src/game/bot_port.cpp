// The bot port: bot_port.h.
#include "game/bot_port.h"

#include <algorithm>
#include <atomic>
#include <deque>
#include <cerrno>
#include <chrono>
#include <cstddef>
#include <cstdio>
#include <cstring>
#include <vector>

#include <arpa/inet.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>

#include "game/native_sites.h"
#include "runtime/cpu.h"
#include "runtime/rt_host.h"

namespace game {

namespace {

constexpr uint32_t kVersion = 6, kScratch = 256u << 10, kMostRequest = 1u << 20, kMostRead = 1u << 20;
constexpr int kSilentMs = 30000;

int g_listen = -1, g_client = -1;
bool g_held = false;          // the controller has the word: the pump serves it and nothing else
bool g_waiting = false;       // a wait is owed its answer
uint64_t g_wait_until = 0;
uint32_t g_scratch = 0;
BotPortStats g_stats;
std::vector<uint8_t> g_in, g_out;

// The other way (bot_port.h, "free"): a thread of the port's own answers the controller, and only
// what needs the game's own thread waits for the pump, one job at a time.
BotPortThreadStart g_start = nullptr;
std::atomic<int> g_mode{0};          // 0: the game held; 1: free
std::atomic<int> g_job{0};           // 0 none, 1 asked of the pump, 2 answered
std::atomic<bool> g_free_ended{false};
bool g_want_free = false;
uint64_t g_hold_until = 0;           // host us: the pump stays with the port till then (op 11)
uint8_t g_job_op = 0;
std::vector<uint8_t> g_job_in, g_job_out;
d2rt::Cpu *g_cpu = nullptr;
uint64_t g_held_us = 0, g_said_ms = 0;
BotPortStats g_window;
// The packets the client received, the last of them (bot_packets' site): kept while a controller is
// there, on the game's own thread, and handed over by op 13 on the same.
std::deque<std::vector<uint8_t>> g_packets;
constexpr size_t kMostPackets = 512, kMostPacket = 1024;
// The picture last shown (bot_port_frame).
struct Shown {
    const uint8_t *pixels = nullptr;
    uint32_t width = 0, height = 0;
    int32_t stride = 0;
    uint8_t rgb[768] = {};
} g_shown;
// What each reader of the controller's (a script's thread there) was last sent of each piece: the
// piece's address with the reader in its low byte, and the sum of the bytes sent. Kept here, the
// controller need not send its sums (op 17): for a thousand pieces twelve kilobytes a time less,
// several times a second, on a line that carries a megabyte a second at its best. A slot is one
// piece's or another's (no chains): one that was written over is sent again, which is always right.
struct SeenSlot {
    uint32_t key, sum;
};
constexpr uint32_t kSeenSlots = 16384;   // 128 KiB, had only while a controller asks this way
std::vector<SeenSlot> g_seen;
// ... and by quarters (op 20): a piece's four quarters each with its sum, so that of a piece that
// has changed only the quarters that have are sent. A unit's 244 bytes change a counter and a
// place at a time. 164 KiB while a controller asks this way.
struct SeenParts {
    uint32_t key, sum[4];
};
constexpr uint32_t kPartSlots = 8192;
std::vector<SeenParts> g_parts;
inline uint32_t seen_at(uint32_t key) { return ((key >> 8) * 2654435761u ^ (key & 0xff) * 40503u) & (kSeenSlots - 1); }
// A piece's slot: its own if it has one among the eight from its place on, else an empty one there,
// else the first of them (whose piece is then sent whole the next time). With one slot a piece and
// no looking further, two pieces of the same place took it from each other at every reading, and
// each came down whole every time: at a third full that was most of what came down.
template <typename Slot> Slot *seen_slot(Slot *table, uint32_t slots, uint32_t key)
{
    const uint32_t at = seen_at(key) & (slots - 1);
    Slot *empty = nullptr;
    for (uint32_t i = 0; i < 8; i++) {
        Slot *s = &table[(at + i) & (slots - 1)];
        if (s->key == key)
            return s;
        if (!empty && s->key == 0xffffffffu)
            empty = s;
    }
    return empty ? empty : &table[at];
}

// The game's log for a controller (op 15): a console's log is on its card, and a run from another
// machine has the game's own figures only if they come over the port. The log's beginning (the
// session's line, the build, the memory's layout: what a dashboard files a session under) is kept
// from the start, whether or not anything listens; the lines after it only while a controller is
// there, the last 128 KiB of them (a controller asks every few seconds).
char g_log_head[16 << 10];
size_t g_log_head_n = 0;
bool g_log_head_full = false;   // (a line that did not fit ends it: none after it is put in out of order)
std::vector<char> g_log_new;
// Guarded by a flag that nobody waits on in the kernel. The writer of a line (the game's thread,
// any thread) tries it once and, if the port's thread has it, leaves the line out of the copy (the
// log itself has it) and counts it; the port's thread, which is the lower one, has it only for a
// swap of two vectors, and sleeps between its tries. A flag spun on by the writer can stand for
// ever on the console (a thread spinning for what a lower one holds never gets it), and the
// kernel's own lock was one of the suspects of a kernel panic there, five minutes into the first
// run against a console.
std::atomic_flag g_log_flag = ATOMIC_FLAG_INIT;
std::atomic<uint32_t> g_log_missed{0};
bool log_try() { return !g_log_flag.test_and_set(std::memory_order_acquire); }
void log_lock()
{
    while (!log_try())
        ::usleep(200);
}
void log_unlock() { g_log_flag.clear(std::memory_order_release); }
constexpr size_t kLogNew = 128 << 10;

// In the free way the picture is asked for while the game draws its next one into the same
// memory: read there it is a frame half drawn (the floor and no walls or characters, the globes in
// part: a run's pictures in Azahar). It is copied at a present, where it is whole, when one was
// asked for, and sent from the copy, which is then let go (the console's heap).
std::atomic<int> g_copy_state{0};   // 0 none, 1 asked for, 2 there
// A picture held for the controller to fetch in parts (ops 18 and 19): over a line that carries a
// megabyte a second a picture sent whole stands in the way of everything else for as long as it
// takes, and one fetched a few kilobytes at a time between the bot's own askings does not. Taken
// at a present (whole), at a half or a quarter of its size, and kept until the next is asked for
// or the last part of it is.
std::atomic<int> g_hold_state{0};   // 0 none, 1 asked for, 2 there
uint32_t g_hold_scale = 1;
std::vector<uint8_t> g_holdbuf;
uint32_t g_hold_w = 0, g_hold_h = 0;
uint8_t g_hold_rgb[768];
void hold_take(const Shown &f, uint32_t scale)
{
    const bool there = f.pixels && f.width && f.height && f.width <= 1024 && f.height <= 1024;
    g_hold_w = there ? f.width / scale : 0;
    g_hold_h = there ? f.height / scale : 0;
    g_holdbuf.resize((size_t)g_hold_w * g_hold_h);
    for (uint32_t y = 0; y < g_hold_h; y++) {
        const uint8_t *from = f.pixels + (ptrdiff_t)(y * scale) * f.stride;
        uint8_t *to = &g_holdbuf[(size_t)y * g_hold_w];
        for (uint32_t x = 0; x < g_hold_w; x++)
            to[x] = from[x * scale];
    }
    std::memcpy(g_hold_rgb, f.rgb, 768);
}
std::vector<uint8_t> g_copy;
Shown g_copied;

uint64_t host_us()
{
    return (uint64_t)std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now().time_since_epoch())
        .count();
}
uint64_t host_ms()
{
    return (uint64_t)std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch())
        .count();
}

void drop(const char *why)
{
    if (g_client >= 0) {
        ::close(g_client);
        rt::logf("bot port: the controller is gone (%s)", why);
    }
    g_client = -1;
    std::vector<SeenSlot>().swap(g_seen);
    std::vector<SeenParts>().swap(g_parts);
    std::vector<uint8_t>().swap(g_holdbuf);
    g_hold_state.store(0);
    g_shown = Shown{};
    g_packets.clear();
    g_held = g_waiting = false;
}

bool send_all(const uint8_t *p, size_t n)
{
    while (n) {
        const ssize_t k = ::send(g_client, p, n, 0);
        if (k <= 0) {
            if (k < 0 && (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK)) {
                ::usleep(100);
                continue;
            }
            return false;
        }
        p += k, n -= (size_t)k;
    }
    return true;
}

// What has come and not been taken yet: a request's length and body are one read of the socket
// where they came together.
std::vector<uint8_t> g_have;
size_t g_have_at = 0;

// n bytes, waiting up to kSilentMs of host time for them.
bool recv_all(uint8_t *p, size_t n)
{
    const uint64_t since = host_ms();
    const uint64_t spin_since = host_us();
    (void)spin_since;
    while (n) {
        if (g_have_at < g_have.size()) {
            const size_t k = std::min(n, g_have.size() - g_have_at);
            std::memcpy(p, g_have.data() + g_have_at, k);
            g_have_at += k, p += k, n -= k;
            continue;
        }
        g_have.resize(16 << 10);
        g_have_at = 0;
#ifdef __3DS__
        // The console's socket calls that wait cost a frame each in Azahar (a round trip of four of
        // them took 57 ms): the socket does not wait, and an empty one is asked again shortly.
        const ssize_t k = ::recv(g_client, g_have.data(), g_have.size(), 0);
        if (k < 0 && (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR)) {
            g_have.clear();
            if (host_ms() - since > (uint64_t)kSilentMs)
                return false;
            // The controller's next asking is a fraction of a millisecond away while a script runs:
            // asked for again at once for 3 ms (a sleep, however short, costs a millisecond or two in
            // Azahar, and a round trip took 1.8 ms whatever it carried), and only then with a sleep.
            if (host_us() - spin_since > 3000)
                ::usleep(200);
            continue;
        }
#else
        pollfd pf{g_client, POLLIN, 0};
        const int r = ::poll(&pf, 1, kSilentMs);
        if (r == 0 || (r < 0 && errno != EINTR)) {
            g_have.clear();
            return false;
        }
        if (r < 0) {
            g_have.clear();
            continue;
        }
        const ssize_t k = ::recv(g_client, g_have.data(), g_have.size(), 0);
        if (k < 0 && (errno == EINTR || errno == EAGAIN)) {
            g_have.clear();
            continue;
        }
#endif
        if (k <= 0) {
            g_have.clear();
            return false;
        }
        g_have.resize((size_t)k);
    }
    return true;
}

struct Reader {
    const uint8_t *p, *end;
    bool ok = true;
    uint32_t u32()
    {
        if (end - p < 4)
            return ok = false, 0;
        uint32_t v;
        std::memcpy(&v, p, 4);
        p += 4;
        return v;
    }
};

void put32(std::vector<uint8_t> &o, uint32_t v)
{
    const size_t at = o.size();
    o.resize(at + 4);
    std::memcpy(&o[at], &v, 4);
}
void put64(std::vector<uint8_t> &o, uint64_t v)
{
    put32(o, (uint32_t)v);
    put32(o, (uint32_t)(v >> 32));
}

uint32_t call_game(d2rt::Cpu &c, uint32_t va, uint32_t mask, const uint32_t regs[6], const std::vector<uint32_t> &args,
                   uint32_t &edx)
{
    // guest_call keeps the caller's registers; the ones a fastcall or a register-argument function
    // of the game's wants are put in first, and the pump's own are back afterwards.
    static const int kReg[6] = {d2rt::R_EAX, d2rt::R_ECX, d2rt::R_EDX, d2rt::R_EBX, d2rt::R_ESI, d2rt::R_EDI};
    uint32_t before[6];
    for (int i = 0; i < 6; i++) {
        before[i] = c.reg(kReg[i]);
        if (mask >> i & 1)
            c.set_reg(kReg[i], regs[i]);
    }
    const uint32_t eax = rt::guest_call_regs(c, va, args.data(), (uint32_t)args.size(), &edx);
    for (int i = 0; i < 6; i++)
        c.set_reg(kReg[i], before[i]);
    g_stats.calls++;
    g_window.calls++;
    return eax;
}

// One request (op and words in [p, end)) answered into `o` as status and words. False: the
// connection's framing is lost. `hold` is cleared by a wait or a release.
bool serve(d2rt::Cpu &c, uint8_t op, Reader r, std::vector<uint8_t> &o, bool top)
{
    const size_t status_at = o.size();
    o.push_back(0);
    const auto fail = [&](uint8_t code) {
        o.resize(status_at + 1);
        o[status_at] = code;
        return true;
    };
    g_stats.requests++;
    g_window.requests++;
    switch (op) {
    case 1: {
        if (!g_scratch)
            g_scratch = rt::va_alloc(kScratch, 0x00b07);
        put32(o, kVersion);
        put64(o, rt::now_ms());
        put32(o, g_scratch);
        put32(o, g_scratch ? kScratch : 0);
        put32(o, rt::exe_base());
        return true;
    }
    case 2: {
        const uint32_t va = r.u32(), n = r.u32();
        if (!r.ok || n > kMostRead)
            return fail(2);
        const size_t at = o.size();
        o.resize(at + n);
        if (n && !c.read(va, &o[at], n))
            return fail(1);
        return true;
    }
    case 3: {
        const uint32_t va = r.u32();
        if (!r.ok)
            return fail(2);
        const uint32_t n = (uint32_t)(r.end - r.p);
        if (n && !c.write(va, r.p, n))
            return fail(1);
        return true;
    }
    case 4: {
        const uint32_t va = r.u32(), mask = r.u32();
        uint32_t regs[6] = {};
        for (int i = 0; i < 6; i++)
            if (mask >> i & 1)
                regs[i] = r.u32();
        const uint32_t nargs = r.u32();
        if (!r.ok || nargs > 32 || !c.mapped(va))
            return fail(2);
        std::vector<uint32_t> args(nargs);
        for (auto &a : args)
            a = r.u32();
        if (!r.ok)
            return fail(2);
        uint32_t edx = 0;
        const uint32_t eax = call_game(c, va, mask, regs, args, edx);
        put32(o, eax);
        put32(o, edx);
        return true;
    }
    case 5: {
        const uint32_t ms = r.u32();
        if (!r.ok || !top)
            return fail(2);
        g_wait_until = rt::now_ms() + ms;
        g_waiting = true;
        g_held = false;
        o.resize(status_at);   // answered when the clock has moved
        return true;
    }
    case 6:
        if (!top)
            return fail(2);
        g_held = false;
        return true;
    case 7: {
        uint32_t count = r.u32();
        if (!r.ok || !top)
            return fail(2);
        put32(o, count);
        while (count--) {
            const uint32_t len = r.u32();
            if (!r.ok || len < 1 || len > (uint32_t)(r.end - r.p))
                return fail(2);
            const size_t len_at = o.size();
            put32(o, 0);
            serve(c, r.p[0], Reader{r.p + 1, r.p + len}, o, false);
            const uint32_t n = (uint32_t)(o.size() - len_at - 4);
            std::memcpy(&o[len_at], &n, 4);
            r.p += len;
        }
        return true;
    }
    case 15: {   // the game's log: 0 its beginning, 1 the lines since the last asking
        const uint32_t what = r.u32();
        if (!r.ok || what > 1)
            return fail(2);
        if (what == 0) {
            log_lock();
            const size_t n = g_log_head_n;   // (only ever grows, and what is below n is written)
            log_unlock();
            o.insert(o.end(), g_log_head, g_log_head + n);
            return true;
        }
        static std::vector<char> taken;
        taken.clear();
        log_lock();
        taken.swap(g_log_new);   // (the flag is held for this and no longer)
        log_unlock();
        o.insert(o.end(), taken.begin(), taken.end());
        if (const uint32_t missed = g_log_missed.exchange(0)) {
            char said[64];
            const int k = std::snprintf(said, sizeof said, "[rt] bot port: %u lines of the log not in this copy\n", (unsigned)missed);
            o.insert(o.end(), said, said + k);
        }
        return true;
    }
    case 18: {   // a picture taken and held: 1 whole, 2 a half, 4 a quarter of its size each way
        const uint32_t scale = r.u32();
        if (!r.ok || (scale != 1 && scale != 2 && scale != 4))
            return fail(2);
        g_hold_scale = scale;
        if (g_mode.load() == 1) {   // beside the running game: at its next present, where the picture is whole
            g_hold_state.store(1);
            const uint64_t since = host_ms();
            while (g_hold_state.load() != 2 && host_ms() - since < 1000)
                ::usleep(1000);
        }
        if (g_hold_state.load() != 2) {   // the game waits (or presents nothing: a menu): as it stands
            g_hold_state.store(0);
            hold_take(g_shown, scale);
            g_hold_state.store(2);
        }
        put32(o, g_hold_w);
        put32(o, g_hold_h);
        o.insert(o.end(), g_hold_rgb, g_hold_rgb + 768);
        return true;
    }
    case 19: {   // a part of the picture held: from, how many bytes (none: it is let go)
        const uint32_t from = r.u32(), n = r.u32();
        if (!r.ok || n > (64u << 10))
            return fail(2);
        if (!n) {
            std::vector<uint8_t>().swap(g_holdbuf);
            g_hold_state.store(0);
            return true;
        }
        if (g_hold_state.load() != 2 || from > g_holdbuf.size() || n > g_holdbuf.size() - from)
            return fail(2);
        o.insert(o.end(), g_holdbuf.begin() + from, g_holdbuf.begin() + from + n);
        return true;
    }
    case 13: {
        put32(o, (uint32_t)g_packets.size());
        for (const auto &p : g_packets) {
            const uint16_t n = (uint16_t)p.size();
            o.push_back((uint8_t)n);
            o.push_back((uint8_t)(n >> 8));
            o.insert(o.end(), p.begin(), p.end());
        }
        g_packets.clear();
        return true;
    }
    case 11: {   // hold: in the free way, the game waits (for so many ms at the most) while what belongs together is done
        const uint32_t ms = r.u32();
        if (!r.ok)
            return fail(2);
        g_hold_until = host_us() + (uint64_t)std::min<uint32_t>(ms, 250) * 1000;
        return true;
    }
    case 12:
        g_hold_until = 0;
        return true;
    case 10: {
        const uint32_t mode = r.u32();
        if (!r.ok || mode > 1 || !top || (mode == 1 && !g_start))
            return fail(2);
        g_want_free = mode == 1;
        return true;
    }
    case 8: {
        const uint32_t kind = r.u32(), a = r.u32(), b = r.u32();
        if (!r.ok)
            return fail(2);
        switch (kind) {
        case 0: rt::input_key((uint8_t)a, true); break;
        case 1: rt::input_key((uint8_t)a, false); break;
        case 2: rt::input_char(a); break;
        case 3: rt::input_mouse_move((int)a, (int)b); break;
        case 4: rt::input_button(a != 0, b != 0); break;
        default: return fail(2);
        }
        return true;
    }
    default:
        return fail(3);
    }
}

// An answer goes in one send (a length sent alone waits for the other side's acknowledgement
// before the body goes): the body is built after four bytes kept for its length.
bool answer(std::vector<uint8_t> &framed)
{
    const uint32_t n = (uint32_t)framed.size() - 4;
    std::memcpy(framed.data(), &n, 4);
    return send_all(framed.data(), framed.size());
}

// What goes out in many small parts is gathered and sent 16 KiB at a time: on the console each
// send is a call of the socket service's, and a read of 600 pieces was 1,200 of them.
struct Out {
    uint8_t buf[16 << 10];
    size_t n = 0;
    bool ok = true;
    void put(const void *p, size_t k)
    {
        const uint8_t *b = (const uint8_t *)p;
        while (ok && k) {
            if (n == sizeof buf)
                flush();
            if (!n && k >= sizeof buf) {   // a large part: from where it is
                ok = send_all(b, k);
                return;
            }
            const size_t part = std::min(k, sizeof buf - n);
            std::memcpy(buf + n, b, part);
            n += part, b += part, k -= part;
        }
    }
    bool flush()
    {
        if (ok && n)
            ok = send_all(buf, n);
        n = 0;
        return ok;
    }
};

// A piece's sum, as the lab makes it of what it has (tools/lab/src/d2bs/mem.ts, sumOf): FNV-1a over
// its bytes.
uint32_t sum_of(const uint8_t *p, uint32_t n)
{
    uint32_t h = 2166136261u;
    for (uint32_t i = 0; i < n; i++)
        h = (h ^ p[i]) * 16777619u;
    return h;
}

// Op 9 (and 16, with a sum for each piece: one whose bytes still have that sum is answered "the
// same", status 2, with no bytes: what a script reads again and again has mostly not changed,
// and over Wi-Fi the bytes are what costs). The answer's length is known before a byte is sent,
// and the pieces go out from the game's own memory.
// Op 17: runs of pieces by the reader's number; a piece whose bytes are what that reader was last
// sent is answered "the same". With no runs: that reader's slots are forgotten (a new script's
// thread has taken the number).
// Op 20: as op 17, by quarters of a piece. A piece some of whose quarters are what the reader was
// last sent is answered 3, a byte saying which quarters follow, and those.
// (`before`: bytes that go first in the answer, after its status: op 21's clock.)
bool read_parts(d2rt::Cpu &c, Reader r, const uint8_t *before = nullptr, uint32_t before_n = 0)
{
    g_stats.requests++;
    g_window.requests++;
    const uint32_t piece = r.u32(), reader = r.u32(), runs = r.u32();
    const auto refuse = [] {
        const uint8_t bytes[5] = {1, 0, 0, 0, 2};
        return send_all(bytes, 5);
    };
    if (!r.ok || !piece || (piece & 0xff) || piece > 4096 || reader > 0xff || runs > 1024 || (size_t)(r.end - r.p) != (size_t)runs * 6)
        return refuse();
    if (g_parts.empty())
        g_parts.assign(kPartSlots, SeenParts{0xffffffffu, {0, 0, 0, 0}});
    if (!runs) {
        for (SeenParts &slot : g_parts)
            if ((slot.key & 0xff) == reader)
                slot.key = 0xffffffffu;
        const uint8_t ok[5] = {1, 0, 0, 0, 0};
        return send_all(ok, 5);
    }
    const uint32_t part = piece / 4;
    struct Piece {
        const uint8_t *at;
        uint8_t status, mask;
    };
    static std::vector<Piece> pieces;
    pieces.clear();
    uint32_t total = 1 + before_n;
    for (uint32_t i = 0; i < runs; i++) {
        uint32_t va = r.u32();
        uint16_t n;
        std::memcpy(&n, r.p, 2);
        r.p += 2;
        if ((va & 0xff) || pieces.size() + n > 1024)
            return refuse();
        for (uint32_t k = 0; k < n; k++, va += piece) {
            Piece p{(const uint8_t *)c.hostptr(va, piece), 1, 0};
            if (p.at) {
                const uint32_t key = va | reader;
                SeenParts &slot = *seen_slot(g_parts.data(), kPartSlots, key);
                const bool had = slot.key == key;
                for (uint32_t q = 0; q < 4; q++) {
                    const uint32_t sum = sum_of(p.at + q * part, part);
                    if (!had || slot.sum[q] != sum)
                        p.mask |= (uint8_t)(1u << q);
                    slot.sum[q] = sum;
                }
                slot.key = key;
                p.status = !had || p.mask == 0x0f ? 0 : p.mask ? 3 : 2;
                if (p.status == 0)
                    total += piece;
                else if (p.status == 3)
                    total += 1 + part * (uint32_t)__builtin_popcount(p.mask);
            }
            total += 1;
            pieces.push_back(p);
        }
    }
    static Out out;
    out.n = 0, out.ok = true;
    uint8_t head[5];
    std::memcpy(head, &total, 4);
    head[4] = 0;
    out.put(head, 5);
    if (before_n)
        out.put(before, before_n);
    for (const Piece &p : pieces) {
        out.put(&p.status, 1);
        if (p.status == 0)
            out.put(p.at, piece);
        else if (p.status == 3) {
            out.put(&p.mask, 1);
            for (uint32_t q = 0; q < 4; q++)
                if (p.mask & (1u << q))
                    out.put(p.at + q * part, part);
        }
    }
    return out.flush();
}

bool read_runs(d2rt::Cpu &c, Reader r)
{
    g_stats.requests++;
    g_window.requests++;
    const uint32_t piece = r.u32(), reader = r.u32(), runs = r.u32();
    const auto refuse = [] {
        const uint8_t bytes[5] = {1, 0, 0, 0, 2};
        return send_all(bytes, 5);
    };
    if (!r.ok || !piece || (piece & 0xff) || piece > 4096 || reader > 0xff || runs > 1024 || (size_t)(r.end - r.p) != (size_t)runs * 6)
        return refuse();
    if (g_seen.empty())
        g_seen.assign(kSeenSlots, SeenSlot{0xffffffffu, 0});
    if (!runs) {
        for (SeenSlot &slot : g_seen)
            if ((slot.key & 0xff) == reader)
                slot = SeenSlot{0xffffffffu, 0};
        const uint8_t ok[5] = {1, 0, 0, 0, 0};
        return send_all(ok, 5);
    }
    struct Piece {
        const uint8_t *at;
        uint8_t status;
    };
    static std::vector<Piece> pieces;
    pieces.clear();
    uint32_t total = 1;
    for (uint32_t i = 0; i < runs; i++) {
        uint32_t va = r.u32();
        uint16_t n;
        std::memcpy(&n, r.p, 2);
        r.p += 2;
        if ((va & 0xff) || pieces.size() + n > 1024)
            return refuse();
        for (uint32_t k = 0; k < n; k++, va += piece) {
            Piece p{(const uint8_t *)c.hostptr(va, piece), 1};
            if (p.at) {
                const uint32_t sum = sum_of(p.at, piece), key = va | reader;
                SeenSlot &slot = *seen_slot(g_seen.data(), kSeenSlots, key);
                p.status = slot.key == key && slot.sum == sum ? 2 : 0;
                slot = SeenSlot{key, sum};
            }
            total += 1 + (p.status == 0 ? piece : 0);
            pieces.push_back(p);
        }
    }
    static Out out;
    out.n = 0, out.ok = true;
    uint8_t head[5];
    std::memcpy(head, &total, 4);
    head[4] = 0;
    out.put(head, 5);
    for (const Piece &p : pieces) {
        out.put(&p.status, 1);
        if (p.status == 0)
            out.put(p.at, piece);
    }
    return out.flush();
}

bool read_many(d2rt::Cpu &c, Reader r, bool sums)
{
    g_stats.requests++;
    g_window.requests++;
    const uint32_t count = r.u32(), each = sums ? 12 : 8;
    if (!r.ok || count > 1024 || (size_t)(r.end - r.p) != (size_t)count * each) {
        const uint8_t refuse[5] = {1, 0, 0, 0, 2};
        return send_all(refuse, 5);
    }
    struct Piece {
        uint32_t va, n;
        const uint8_t *at;
        uint8_t status;
    };
    static std::vector<Piece> pieces;
    pieces.clear();
    uint32_t total = 1;
    for (uint32_t i = 0; i < count; i++) {
        Piece p{r.u32(), r.u32(), nullptr, 1};
        const uint32_t sum = sums ? r.u32() : 0;
        const bool have = sums && (p.n & 0x80000000u);   // the lab has bytes of this piece: its sum is theirs
        p.n &= 0x7fffffffu;
        p.at = p.n && p.n <= kMostRead ? (const uint8_t *)c.hostptr(p.va, p.n) : nullptr;
        p.status = !p.at ? 1 : have && sum_of(p.at, p.n) == sum ? 2 : 0;
        total += 1 + (p.status == 0 ? p.n : 0);
        pieces.push_back(p);
    }
    static Out out;
    out.n = 0, out.ok = true;
    uint8_t head[5];
    std::memcpy(head, &total, 4);
    head[4] = 0;
    out.put(head, 5);
    for (const Piece &p : pieces) {
        out.put(&p.status, 1);
        if (p.status == 0)
            out.put(p.at, p.n);
    }
    return out.flush();
}

// Op 14: the picture's rows go out from where the game keeps them.
// With a word after the op, 2: every second pixel of every second row (a quarter of the bytes: over
// Wi-Fi a whole picture is a third of a second of the line). Version 3.
bool send_frame(Reader r)
{
    const uint32_t asked = r.p < r.end ? r.u32() : 1;
    const uint32_t step = asked == 2 ? 2 : 1;
    g_stats.requests++;
    g_window.requests++;
    Shown f = g_shown;   // (a present meanwhile changes the next asking's, not this one's)
    bool copied = false;
    if (g_mode.load() == 1 && f.pixels) {
        g_copy_state.store(1);
        const uint64_t since = host_ms();
        while (g_copy_state.load() != 2 && host_ms() - since < 1000)   // (a present comes 25 times a second)
            ::usleep(1000);
        if (g_copy_state.load() == 2) {
            f = g_copied;
            copied = true;
        } else {
            g_copy_state.store(0);   // no present in a second (a menu, a load): the picture as it stands
        }
    }
    const bool there = f.pixels && f.width && f.height && f.width <= 1024 && f.height <= 1024;
    const uint32_t fw = there ? f.width : 0, fh = there ? f.height : 0;
    const uint32_t w = fw / step, h = fh / step;
    uint8_t head[4 + 1 + 8];
    const uint32_t total = 1 + 8 + 768 + w * h;
    std::memcpy(head, &total, 4);
    head[4] = 0;
    std::memcpy(head + 5, &w, 4);
    std::memcpy(head + 9, &h, 4);
    if (!send_all(head, sizeof head) || !send_all(f.rgb, 768))
        return false;
    bool ok = true;
    if (step == 2) {
        static Out out;
        out.n = 0, out.ok = true;
        static uint8_t row[512];
        for (uint32_t y = 0; y < h; y++) {
            const uint8_t *from = f.pixels + (ptrdiff_t)(y * 2) * f.stride;
            for (uint32_t x = 0; x < w; x++)
                row[x] = from[x * 2];
            out.put(row, w);
        }
        ok = out.flush();
    } else if (f.stride == (int32_t)w)
        ok = !w || send_all(f.pixels, (size_t)w * h);
    else
        for (uint32_t y = 0; ok && y < h; y++)
            ok = send_all(f.pixels + (ptrdiff_t)y * f.stride, w);
    if (copied) {
        std::vector<uint8_t>().swap(g_copy);
        g_copy_state.store(0);
    }
    return ok;
}

// The port's own thread, while the mode is free: reads, and waits on the game's clock, are its own
// to answer; the rest is a job for the pump.
void free_main()
{
    static std::vector<uint8_t> in, out;
    while (g_mode.load() == 1 && g_client >= 0 && g_cpu) {
        uint8_t head[5];
        if (!recv_all(head, 5))
            break;
        uint32_t len;
        std::memcpy(&len, head, 4);
        if (len < 1 || len > kMostRequest)
            break;
        in.resize(len - 1);
        if (len > 1 && !recv_all(in.data(), len - 1))
            break;
        const uint8_t op = head[4];
        if (op == 17 || op == 20) {
            const Reader rr{in.data(), in.data() + in.size()};
            if (!(op == 20 ? read_parts(*g_cpu, rr) : read_runs(*g_cpu, rr)))
                break;
            continue;
        }
        if (op == 21) {   // a wait on the game's clock, then op 20's reading: a script's sleep and its look after it, one round trip
            Reader r{in.data(), in.data() + in.size()};
            const uint64_t until = rt::now_ms() + r.u32();
            while (rt::now_ms() < until && g_mode.load() == 1)
                ::usleep(500);
            const uint64_t now = rt::now_ms();
            uint8_t clock[8];
            std::memcpy(clock, &now, 8);
            if (!r.ok || !read_parts(*g_cpu, r, clock, 8))
                break;
            continue;
        }
        if (op == 9 || op == 16) {
            if (!read_many(*g_cpu, Reader{in.data(), in.data() + in.size()}, op == 16))
                break;
            continue;
        }
        if (op == 14) {
            if (!send_frame(Reader{in.data(), in.data() + in.size()}))
                break;
            continue;
        }
        out.assign(4, 0);
        if (op == 1 || op == 2 || op == 15 || op == 18 || op == 19) {
            serve(*g_cpu, op, Reader{in.data(), in.data() + in.size()}, out, false);
        } else if (op == 5) {
            Reader r{in.data(), in.data() + in.size()};
            const uint64_t until = rt::now_ms() + r.u32();
            while (rt::now_ms() < until && g_mode.load() == 1)
                ::usleep(500);
            out.push_back(0);
            put64(out, rt::now_ms());
        } else {
            g_job_op = op;
            g_job_in = in;
            g_job.store(1);
            const uint64_t since = host_ms();
            while (g_job.load() != 2 && host_ms() - since < (uint64_t)kSilentMs)
                ::usleep(100);
            if (g_job.load() != 2)
                break;
            out = g_job_out;
            g_job.store(0);
        }
        if (!answer(out))
            break;
        if (out.capacity() > (256u << 10))
            std::vector<uint8_t>().swap(out);
    }
    g_free_ended.store(true);
}

}  // namespace

void bot_port_set_thread_start(BotPortThreadStart start) { g_start = start; }

bool bot_port_listen(uint16_t port)
{
    if (!port || g_listen >= 0)
        return g_listen >= 0;
    const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0)
        return false;
    int one = 1;
    ::setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    sockaddr_in a{};
    a.sin_family = AF_INET;
    a.sin_addr.s_addr = htonl(INADDR_ANY);
    a.sin_port = htons(port);
    if (::bind(fd, (sockaddr *)&a, sizeof a) < 0 || ::listen(fd, 1) < 0) {
        rt::logf("bot port: no listening on %u (errno %d)", port, errno);
        ::close(fd);
        return false;
    }
    ::fcntl(fd, F_SETFL, ::fcntl(fd, F_GETFL, 0) | O_NONBLOCK);
    g_listen = fd;
    rt::logf("bot port: listening on %u (a development setting: anyone who connects plays)", port);
    return true;
}

bool install_bot_packets(d2rt::Cpu &c)
{
    const uint32_t native = rt::native_entry("BotPacket", 0, [](d2rt::Cpu &c) -> uint32_t {
        if (g_client >= 0) {   // (nothing kept, and next to nothing done, with no controller)
            const uint32_t at = c.reg(d2rt::R_ECX), n = c.reg(d2rt::R_EDX);
            if (n && n <= kMostPacket) {
                std::vector<uint8_t> p(n);
                if (c.read(at, p.data(), n)) {
                    if (g_packets.size() >= kMostPackets)
                        g_packets.pop_front();
                    g_packets.push_back(std::move(p));
                }
            }
        }
        return c.reg(d2rt::R_EAX);   // (the game's eax, as it was)
    });
    if (!native || !apply_sites(c, "bot_packets", {{"BotPacket", native}})) {
        rt::logf("bot port: the client's receive is not the game's bytes: no packets for the controller");
        return false;
    }
    return true;
}

void bot_port_log(const char *line)
{
    const size_t n = std::strlen(line);
    if (!log_try()) {
        g_log_missed.fetch_add(1, std::memory_order_relaxed);
        return;
    }
    if (!g_log_head_full && g_log_head_n + n + 1 <= sizeof g_log_head) {
        std::memcpy(g_log_head + g_log_head_n, line, n);
        g_log_head[g_log_head_n + n] = '\n';
        g_log_head_n += n + 1;
    } else {
        g_log_head_full = true;
        if (g_client < 0) {
            if (g_log_new.capacity())
                std::vector<char>().swap(g_log_new);
        } else {
            if (g_log_new.size() + n + 1 > kLogNew)   // nobody asked for long: the older half goes
                g_log_new.erase(g_log_new.begin(), g_log_new.begin() + g_log_new.size() / 2);
            g_log_new.insert(g_log_new.end(), line, line + n);
            g_log_new.push_back('\n');
        }
    }
    log_unlock();
}

void bot_port_frame(const uint8_t *pixels, uint32_t width, uint32_t height, int32_t stride, const uint32_t *palette)
{
    if (g_client < 0 || !pixels)
        return;
    g_shown.pixels = pixels;
    g_shown.width = width;
    g_shown.height = height;
    g_shown.stride = stride;
    if (palette)
        for (int i = 0; i < 256; i++) {
            g_shown.rgb[3 * i] = (uint8_t)(palette[i] >> 16);
            g_shown.rgb[3 * i + 1] = (uint8_t)(palette[i] >> 8);
            g_shown.rgb[3 * i + 2] = (uint8_t)palette[i];
        }
    if (g_hold_state.load() == 1) {   // asked for, to be held: this frame, at the size asked
        hold_take(g_shown, g_hold_scale);
        g_hold_state.store(2);
    }
    if (g_copy_state.load() == 1 && width && height && width <= 1024 && height <= 1024) {   // asked for: this frame, whole
        g_copy.resize((size_t)width * height);
        for (uint32_t y = 0; y < height; y++)
            std::memcpy(&g_copy[(size_t)y * width], pixels + (ptrdiff_t)y * stride, width);
        g_copied = g_shown;
        g_copied.pixels = g_copy.data();
        g_copied.stride = (int32_t)width;
        g_copy_state.store(2);
    }
}

void bot_port_stop()
{
    if (g_listen < 0)
        return;
    g_mode.store(0);   // (the port's own thread, if it has the socket, ends at its next look)
    g_job.store(0);
    drop("turned off");
    ::close(g_listen);
    g_listen = -1;
    rt::logf("bot port: off");
}
bool bot_port_listening() { return g_listen >= 0; }

void bot_port_pump(d2rt::Cpu &c)
{
    if (g_listen < 0)
        return;
    g_cpu = &c;
    if (!g_scratch)
        g_scratch = rt::va_alloc(kScratch, 0x00b07);   // (here: the port's own thread may not ask for it)
    if (g_mode.load() == 1) {
        if (g_free_ended.load()) {
            g_mode.store(0);
            g_job.store(0);
            drop("silent, or closed");
            return;
        }
        // The jobs the port's thread has for the game's own: one, and the game held for 6 ms after
        // each for the next. What a script does to the game comes as a few writes and calls that
        // belong together (a click is the target written, then the game's click called): with the game
        // running between them the first is undone before the second (kolbot could not talk to an
        // NPC nor take a waypoint), and a script's reads between two of them take 2 ms each.
        const uint64_t since = host_us();
        uint64_t linger = 0;
        bool served = false;
        for (;;) {
            if (g_job.load() == 1) {
                g_job_out.assign(4, 0);
                // (A batch is a job of the pump's like a call: its parts are done here, at one pump.
                // Version 2: before it, a batch in the free way was refused.)
                serve(c, g_job_op, Reader{g_job_in.data(), g_job_in.data() + g_job_in.size()}, g_job_out, g_job_op == 7);
                g_job.store(2);
                served = true;
                linger = host_us() + 6000;
                continue;
            }
            if (host_us() >= linger && host_us() >= g_hold_until)
                break;
        }
        const uint64_t held = served ? host_us() - since : 0;
        if (held && rt::real_clock())
            rt::hold_guest_clock(held);
        g_held_us += held;
        const uint64_t t = rt::now_ms();
        if (t - g_said_ms >= 10000) {
            rt::logf("bot port: %u requests, %u calls of the game, held %u ms of the last %u (free: reads beside the game)",
                     g_window.requests, g_window.calls, (unsigned)(g_held_us / 1000), (unsigned)(t - g_said_ms));
            g_said_ms = t;
            g_held_us = 0;
            g_window = BotPortStats{};
        }
        return;
    }
    if (g_client < 0) {
        const int fd = ::accept(g_listen, nullptr, nullptr);
        if (fd < 0)
            return;
        int one = 1;
        ::setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);
#ifdef __3DS__
        ::fcntl(fd, F_SETFL, ::fcntl(fd, F_GETFL, 0) | O_NONBLOCK);
#else
        ::fcntl(fd, F_SETFL, ::fcntl(fd, F_GETFL, 0) & ~O_NONBLOCK);
#endif
        g_have.clear();
        g_have_at = 0;
        g_client = fd;
        g_held = true;
        g_waiting = false;
        g_stats.connected = true;
        rt::logf("bot port: a controller connected; the game is held between its waits");
    }
    if (g_waiting) {
        const uint64_t now = rt::now_ms();
        if (now < g_wait_until)
            return;
        g_waiting = false;
        g_held = true;
        g_out.assign(4, 0);
        g_out.push_back(0);
        put64(g_out, now);
        if (!answer(g_out))
            return drop("its wait's answer could not be sent");
    }
    if (!g_held) {   // released: a request is taken when one is there
        if (g_have_at >= g_have.size()) {
            pollfd pf{g_client, POLLIN, 0};
            if (::poll(&pf, 1, 0) <= 0)
                return;
        }
        g_held = true;
    }
    const uint64_t since = host_us();
    while (g_held && g_client >= 0) {
        uint8_t head[5];
        if (!recv_all(head, 5)) {
            drop("silent, or closed");
            break;
        }
        uint32_t len;
        std::memcpy(&len, head, 4);
        if (len < 1 || len > kMostRequest) {
            drop("a request's length");
            break;
        }
        g_in.resize(len - 1);
        if (len > 1 && !recv_all(g_in.data(), len - 1)) {
            drop("a request cut short");
            break;
        }
        if (head[4] == 14) {   // the picture: sent row by row
            if (!send_frame(Reader{g_in.data(), g_in.data() + g_in.size()})) {
                drop("a picture could not be sent");
                break;
            }
            continue;
        }
        if (head[4] == 17 || head[4] == 20) {
            const Reader rr{g_in.data(), g_in.data() + g_in.size()};
            if (!(head[4] == 20 ? read_parts(c, rr) : read_runs(c, rr))) {
                drop("a read of runs could not be answered");
                break;
            }
            continue;
        }
        if (head[4] == 9 || head[4] == 16) {   // read many: sent piece by piece
            if (!read_many(c, Reader{g_in.data(), g_in.data() + g_in.size()}, head[4] == 16)) {
                drop("a read of many could not be answered");
                break;
            }
            continue;
        }
        g_out.assign(4, 0);
        serve(c, head[4], Reader{g_in.data(), g_in.data() + g_in.size()}, g_out, true);
        if (g_out.size() > 4 && !answer(g_out)) {
            drop("an answer could not be sent");
            break;
        }
        if (g_out.capacity() > (256u << 10)) {   // a large answer's memory is not kept (the console's heap)
            std::vector<uint8_t>().swap(g_out);
            std::vector<uint8_t>().swap(g_in);
        }
        if (g_want_free) {   // answered: from here the port's own thread has the socket
            g_want_free = false;
            g_held = false;
            g_waiting = false;
            g_free_ended.store(false);
            g_job.store(0);
            g_mode.store(1);
            if (!g_start(free_main)) {
                g_mode.store(0);
                drop("no thread for the port");
            } else {
                rt::logf("bot port: free: the port's own thread answers reads beside the game");
            }
            break;
        }
    }
    // The time the game was held did not pass for it: out of its clock, and said in the log so that a
    // session's frame times can be read without it.
    const uint64_t held = host_us() - since;
    if (rt::real_clock())
        rt::hold_guest_clock(held);
    g_stats.held_ms += (uint32_t)(held / 1000);
    g_held_us += held;
    const uint64_t t = rt::now_ms();
    if (t - g_said_ms >= 10000) {
        rt::logf("bot port: %u requests, %u calls of the game, held %u ms of the last %u", g_window.requests, g_window.calls,
                 (unsigned)(g_held_us / 1000), (unsigned)(t - g_said_ms));
        g_said_ms = t;
        g_held_us = 0;
        g_window = BotPortStats{};
    }
}

BotPortStats bot_port_take_stats()
{
    BotPortStats s = g_stats;
    s.connected = g_client >= 0;
    g_stats = BotPortStats{};
    return s;
}

}  // namespace game
