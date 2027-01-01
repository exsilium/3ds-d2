// See rt_read_core.h.
#include "runtime/rt_read_core.h"
#include <algorithm>
#include <atomic>
#include <cctype>
#include <cstring>
#include <fcntl.h>
#include <unistd.h>
#include <utility>

namespace rt {
FileStats g_file_stats;

// ---- the prefetch store (issue #89) ------------------------------------------------
//
// Byte ranges of game files read ahead on the I/O worker, while it has
// nothing else to do (io_background), for reads the game will make soon:
// a tile's compressed sectors, say, 2-10 KiB scattered through its DT1. A
// read that falls inside a stored range is served from it (ReadCache's
// try_read and read), before the cache's blocks and the card. The ranges
// live in an arena the platform gives (set_prefetch_arena: on the console a
// static 1 MiB, out of the heap), written as a ring: a new range replaces
// the oldest ones where it lands. A range read again (Storm's sector table,
// before each read of an MPQ file) is read ahead again once it has gone.
// The files are the read-only game files a ReadCache was opened on, by
// name; the worker reads them through descriptors of its own.
// (The AOT build's is 3.5 MiB of linear memory: 2,048 ranges, where 512 held
// the 1 MiB.)
constexpr uint32_t kPfRanges = 2048, kPfFiles = 32;
uint8_t *g_pf_arena = nullptr;
uint32_t g_pf_arena_size = 0, g_pf_head = 0;   // the ring's next write (the worker's)
struct PfFile {
    std::string path, base;   // the host path, and its file name in lower case
    int fd = -1;              // the worker's
};
PfFile g_pf_files[kPfFiles];
std::atomic<int> g_pf_count{0};
struct PfRange {
    int id = -1;
    uint64_t pos = 0;
    uint32_t at = 0, len = 0;   // its bytes: g_pf_arena + at
};
PfRange g_pf[kPfRanges];
std::atomic_flag g_pf_lock = ATOMIC_FLAG_INIT;
struct PfGuard {
    PfGuard()
    {
        while (g_pf_lock.test_and_set(std::memory_order_acquire)) {
        }
    }
    ~PfGuard() { g_pf_lock.clear(std::memory_order_release); }
};

std::string lower_name(const std::string &path)
{
    const size_t s = path.find_last_of("/\\");
    std::string n = s == std::string::npos ? path : path.substr(s + 1);
    for (char &ch : n)
        ch = (char)std::tolower((unsigned char)ch);
    return n;
}

// The game thread, as a cached file opens: its id (kept for its name).
int pf_register(const std::string &path)
{
    const std::string base = lower_name(path);
    const int n = g_pf_count.load(std::memory_order_acquire);
    for (int i = 0; i < n; i++)
        if (g_pf_files[i].base == base)
            return i;
    if (n >= (int)kPfFiles)
        return -1;
    g_pf_files[n].path = path;
    g_pf_files[n].base = base;
    g_pf_count.store(n + 1, std::memory_order_release);
    return n;
}

// [pos, pos+n) into dst if a stored range holds all of it.
bool pf_serve(int id, uint64_t pos, uint8_t *dst, uint32_t n)
{
    if (id < 0 || !g_file_stats.prefetch_held)
        return false;
    PfGuard g;
    for (PfRange &r : g_pf)
        if (r.id == id && r.len && pos >= r.pos && pos + n <= r.pos + r.len) {
            std::memcpy(dst, g_pf_arena + r.at + (pos - r.pos), n);
            g_file_stats.prefetch_hits++;
            return true;
        }
    return false;
}

bool pf_covered(int id, uint64_t pos, uint32_t n)
{
    PfGuard g;
    for (const PfRange &r : g_pf)
        if (r.id == id && r.len && pos >= r.pos && pos + n <= r.pos + r.len)
            return true;
    return false;
}

// The worker's: room for len bytes at the ring's head (from the start
// again when the end is too near), the ranges there let go first, so that
// the game thread never serves bytes being written; null without an arena
// or a free slot. pf_commit then lists the range.
uint8_t *pf_claim(uint32_t len, uint32_t &at)
{
    if (!g_pf_arena || len > g_pf_arena_size)
        return nullptr;
    if (g_pf_head + len > g_pf_arena_size)
        g_pf_head = 0;
    at = g_pf_head;
    PfGuard g;
    bool slot = false;
    for (PfRange &r : g_pf) {
        if (r.len && r.at < at + len && at < r.at + r.len) {
            g_file_stats.prefetch_held -= r.len;
            r.len = 0;
            r.id = -1;
        }
        slot = slot || !r.len;
    }
    return slot ? g_pf_arena + at : nullptr;
}

void pf_commit(int id, uint64_t pos, uint32_t at, uint32_t len)
{
    PfGuard g;
    for (PfRange &r : g_pf)
        if (!r.len) {
            r.id = id;
            r.pos = pos;
            r.at = at;
            r.len = len;
            g_file_stats.prefetch_held += len;
            g_pf_head = at + len;
            return;
        }
}

// The sprites' store (issue #153, set_sprite_keep): the bytes read from the
// card inside a region keep_region named (a sprite file's extent in its
// archive), kept for the next read of the same bytes. The game's sprite
// cache holds decoded frames and lets them go in a crowd; the draw then
// fetches the direction again, and on the console that was the card again
// (one file 41 times in a fight: 3DS-D2-1J, event 7f538e2f), since a read of
// a block or more passes the read cache by. A ring, like the prefetch's: a
// new range replaces the oldest where it lands.
constexpr uint32_t kKeepRanges = 384, kKeepRegions = 128;
uint8_t *g_keep_arena = nullptr;
uint32_t g_keep_size = 0, g_keep_head = 0, g_keep_region_next = 0;
struct KeepRegion {
    int id = -1;
    uint64_t pos = 0;
    uint32_t len = 0;
};
KeepRegion g_keep_regions[kKeepRegions];
PfRange g_keep[kKeepRanges];
std::atomic_flag g_keep_lock = ATOMIC_FLAG_INIT;
std::atomic<uint32_t> g_keep_hits{0}, g_keep_hit_bytes{0}, g_keep_puts{0}, g_keep_put_bytes{0}, g_keep_held{0};
struct KeepGuard {
    KeepGuard()
    {
        while (g_keep_lock.test_and_set(std::memory_order_acquire)) {
        }
    }
    ~KeepGuard() { g_keep_lock.clear(std::memory_order_release); }
};

bool keep_serve(int id, uint64_t pos, uint8_t *dst, uint32_t n)
{
    if (id < 0 || !g_keep_held.load(std::memory_order_relaxed))
        return false;
    KeepGuard g;
    for (const PfRange &r : g_keep)
        if (r.id == id && r.len && pos >= r.pos && pos + n <= r.pos + r.len) {
            std::memcpy(dst, g_keep_arena + r.at + (pos - r.pos), n);
            g_keep_hits++;
            g_keep_hit_bytes += n;
            return true;
        }
    return false;
}

// Whether [pos, pos+n) is all inside a named region.
bool keep_wanted(int id, uint64_t pos, uint32_t n)
{
    if (id < 0 || !g_keep_arena)
        return false;
    KeepGuard g;
    for (const KeepRegion &r : g_keep_regions)
        if (r.id == id && pos >= r.pos && pos + n <= r.pos + r.len)
            return true;
    return false;
}

void keep_put(int id, uint64_t pos, const uint8_t *src, uint32_t n)
{
    if (!n || n > g_keep_size / 4)
        return;
    KeepGuard g;
    if (g_keep_head + n > g_keep_size)
        g_keep_head = 0;
    const uint32_t at = g_keep_head;
    PfRange *slot = nullptr;
    for (PfRange &r : g_keep) {
        if (r.len && r.at < at + n && at < r.at + r.len) {
            g_keep_held -= r.len;
            r.len = 0;
            r.id = -1;
        }
        if (!r.len && !slot)
            slot = &r;
    }
    if (!slot)
        return;
    std::memcpy(g_keep_arena + at, src, n);
    slot->id = id;
    slot->pos = pos;
    slot->at = at;
    slot->len = n;
    g_keep_head = at + n;
    g_keep_held += n;
    g_keep_puts++;
    g_keep_put_bytes += n;
}

// The card's read time, modelled (issue #166, set_sd_model): a read that
// began at t0 waits here until the model's time for its size has passed.
std::atomic<uint32_t> g_sd_fixed_us{0}, g_sd_kib_us{0}, g_sd_spread{0};
std::atomic<uint32_t> g_sd_seed{0x2545F491};
void sd_model_wait(uint64_t t0, uint32_t n)
{
    const uint32_t fixed = g_sd_fixed_us.load(std::memory_order_relaxed);
    if (!fixed)
        return;
    uint64_t want = fixed + (uint64_t)g_sd_kib_us.load(std::memory_order_relaxed) * n / 1024;
    if (const uint32_t spread = g_sd_spread.load(std::memory_order_relaxed)) {
        // Evenly within +-spread per cent.
        const uint32_t r = g_sd_seed.load(std::memory_order_relaxed) * 1664525u + 1013904223u;
        g_sd_seed.store(r, std::memory_order_relaxed);
        want = want * (100 - spread + (r >> 8) % (2 * spread + 1)) / 100;
    }
    const uint64_t took = read_clock_us() - t0;
    if (took < want)
        ::usleep((useconds_t)(want - took));
}

bool pf_disk(int id, uint64_t pos, void *dst, uint32_t n, uint32_t &got)
{
    got = 0;
    if (id < 0 || id >= g_pf_count.load(std::memory_order_acquire))
        return false;
    PfFile &f = g_pf_files[id];
    if (f.fd < 0)
        f.fd = ::open(f.path.c_str(), O_RDONLY);
    if (f.fd < 0 || ::lseek(f.fd, (off_t)pos, SEEK_SET) != (off_t)pos)
        return false;
    const uint64_t t0 = read_clock_us();
    while (got < n) {
        const ssize_t r = ::read(f.fd, (uint8_t *)dst + got, n - got);
        if (r <= 0)
            break;
        got += (uint32_t)r;
    }
    sd_model_wait(t0, got);
    g_file_stats.prefetch_reads++;
    g_file_stats.prefetch_bytes += got;
    g_file_stats.prefetch_us += read_clock_us() - t0;
    return got > 0;
}

// Background tasks for the I/O worker's idle time: one producer (the game
// thread), the worker the consumer.
constexpr uint32_t kBgTasks = 512;
std::function<void()> g_bg[kBgTasks];
std::atomic<uint32_t> g_bg_head{0}, g_bg_tail{0};

bool run_background()
{
    const uint32_t t = g_bg_tail.load(std::memory_order_relaxed);
    if (t == g_bg_head.load(std::memory_order_acquire))
        return false;
    std::function<void()> task = std::move(g_bg[t % kBgTasks]);
    g_bg[t % kBgTasks] = nullptr;
    g_bg_tail.store(t + 1, std::memory_order_release);
    if (task)
        task();
    return true;
}

// See rt_host.h.
int prefetch_file(const char *name)
{
    const std::string base = lower_name(name);
    const int n = g_pf_count.load(std::memory_order_acquire);
    for (int i = 0; i < n; i++)
        if (g_pf_files[i].base == base)
            return i;
    return -1;
}

bool queue_background(std::function<void()> task)
{
    const uint32_t h = g_bg_head.load(std::memory_order_relaxed);
    if (h - g_bg_tail.load(std::memory_order_acquire) >= kBgTasks)
        return false;
    g_bg[h % kBgTasks] = std::move(task);
    g_bg_head.store(h + 1, std::memory_order_release);
    return true;
}

bool prefetch_raw(int id, uint64_t pos, void *dst, uint32_t n)
{
    uint32_t got;
    return pf_disk(id, pos, dst, n, got) && got == n;
}

void set_sd_model(uint32_t fixed_us, uint32_t kib_us, uint32_t spread_pct)
{
    g_sd_kib_us = kib_us;
    g_sd_spread = spread_pct < 100 ? spread_pct : 99;
    g_sd_fixed_us = fixed_us;
}

void set_sprite_keep(void *arena, uint32_t size)
{
    g_keep_arena = static_cast<uint8_t *>(arena);
    g_keep_size = arena ? size : 0;
}

void keep_region(int id, uint64_t pos, uint32_t len)
{
    if (id < 0 || !len || !g_keep_arena)
        return;
    KeepGuard g;
    for (const KeepRegion &r : g_keep_regions)
        if (r.id == id && r.pos == pos && r.len == len)
            return;
    g_keep_regions[g_keep_region_next++ % kKeepRegions] = KeepRegion{id, pos, len};
}

KeepStats keep_stats()
{
    KeepStats k;
    k.hits = g_keep_hits.exchange(0);
    k.hit_bytes = g_keep_hit_bytes.exchange(0);
    k.puts = g_keep_puts.exchange(0);
    k.put_bytes = g_keep_put_bytes.exchange(0);
    k.held = g_keep_held.load();
    k.size = g_keep_size;
    return k;
}

void set_prefetch_arena(void *arena, uint32_t size)
{
    g_pf_arena = static_cast<uint8_t *>(arena);
    g_pf_arena_size = size;
}

bool prefetch_range(int id, uint64_t pos, uint32_t n)
{
    if (id < 0 || !n || n > g_pf_arena_size / 4 || pf_covered(id, pos, n))
        return false;
    uint32_t at, got;
    uint8_t *dst = pf_claim(n, at);
    if (!dst || !pf_disk(id, pos, dst, n, got) || got != n)
        return false;
    pf_commit(id, pos, at, n);
    return true;
}

const FileStats &file_stats() { return g_file_stats; }
}  // namespace rt
