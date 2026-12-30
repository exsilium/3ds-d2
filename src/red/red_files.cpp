// Win32Posix owns the file handles and their positions. The port owns
// archive ranges and the idle worker's queue (runtime/rt_read_core.cpp).
#include "red/red_native.h"
#include "red/red_reads.h"
#include "runtime/rt_read_core.h"
#include "game/frame_reads.h"
#include "game/draw_miss.h"
#include "game/sprites_ahead.h"
#include "game/tiles_ahead.h"
#include "game/sprite_headers.h"
#include "app/ctr_settings.h"
#include "app/ctr_report.h"
#include <3ds.h>
#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstring>
#include <cstdlib>
#include <strings.h>
#include <unistd.h>
#include <dirent.h>
#include <sys/stat.h>

namespace {
Thread worker;
LightEvent wake;
std::atomic<bool> stop{false};
std::atomic<uintptr_t> frame_tls{0};
uint64_t frame_read_us;
LightLock archives;

// Use a separate file because the red build can read a different archive
// set. If the card cannot be identified, keep headers only for this run.
uint64_t archive_signature()
{
    const std::string root = "sdmc:/3ds/3ds-d2/game/";
    DIR *dir = opendir(root.c_str());
    if (!dir) return 0;
    uint64_t signature = 0;
    while (auto *entry = readdir(dir)) {
        const char *suffix = std::strrchr(entry->d_name, '.');
        if (!suffix || strcasecmp(suffix, ".mpq")) continue;
        struct stat st;
        if (stat((root + entry->d_name).c_str(), &st)) {
            signature = 0;
            break;
        }
        uint64_t tag = st.st_size;
        for (const char *c = entry->d_name; *c; ++c) tag = tag * 131 + (unsigned char)*c;
        signature += tag ^ (uint64_t(st.st_mtime) << 32);
    }
    closedir(dir);
    return signature;
}

void drain(void *)
{
    while (!stop.load()) {
        if (!rt::run_background()) LightEvent_Wait(&wake);
    }
}
}

namespace rt {
uint64_t read_clock_us() { return now_us(); }
bool on_frame_thread() { return frame_tls.load() == uintptr_t(getThreadLocalStorage()); }
void frame_thread_us(uint64_t *times)
{
    std::fill_n(times, kFrameThreadKinds, 0);
    times[6] = frame_read_us; // file I/O only. No cooperative scheduler waits here.
}
std::string read_cstr(d2rt::Cpu &cpu, uint32_t va, uint32_t max)
{
    if (!va || !cpu.hostptr(va, max)) return {};
    auto *s = reinterpret_cast<const char *>(va);
    return std::string(s, strnlen(s, max));
}
bool io_background(std::function<void()> task)
{
    if (!worker || !queue_background(std::move(task))) return false;
    LightEvent_Signal(&wake);
    return true;
}
}

namespace red {
void start_files(d2rt::Cpu &cpu)
{
    LightLock_Init(&archives);
    auto &k = settings::knobs();
    std::string detail;
    if (k.sd_model[0] && report::environment(detail) == "azahar") {
        rt::set_sd_model(k.sd_model[0], k.sd_model[1], k.sd_model[2]);
        rt::logf("sd model: %lu us plus %lu us/KiB, spread %lu%%", (unsigned long)k.sd_model[0],
                 (unsigned long)k.sd_model[1], (unsigned long)k.sd_model[2]);
    }
    game::install_frame_reads(cpu);
    game::set_class_ahead(k.class_ahead);
    game::install_draw_miss(cpu, k.draw_miss);
    const uint64_t signature = k.sprite_headers ? archive_signature() : 0;
    game::install_sprite_headers(cpu, signature ? "sdmc:/3ds/3ds-d2/red-sprite-headers.bin" : nullptr,
                                 signature, k.sprite_headers);
    const uint32_t bytes = k.sprite_keep_kib << 10;
    if (bytes) rt::set_sprite_keep(std::malloc(bytes), bytes);
    constexpr uint32_t size = 1u << 20;
    void *arena = std::malloc(size);
    if (arena) {
        rt::set_prefetch_arena(arena, size);
        LightEvent_Init(&wake, RESET_ONESHOT);
        s32 priority = 0x30;
        svcGetThreadPriority(&priority, CUR_THREAD_HANDLE);
        worker = threadCreate(drain, nullptr, 16 * 1024, priority - 1, 2, false);
    }
    game::set_sprites_ahead(worker && k.sprites_ahead);
    rt::logf("file reads: background worker %s", worker ? "started" : "unavailable");
}

void stop_files()
{
    if (!worker) return;
    stop.store(true);
    LightEvent_Signal(&wake);
    threadJoin(worker, UINT64_MAX);
    threadFree(worker);
    worker = nullptr;
}

void scan_files(bool tiles)
{
    frame_tls.store(uintptr_t(getThreadLocalStorage()));
    d2rt::Cpu cpu;
    game::set_tile_prefetch(worker && tiles);
    game::tiles_ahead_scan(cpu);
    // The shared poller borrows the area just below ESP for a description.
    alignas(16) uint32_t scratch[64];
    cpu.set_reg(d2rt::R_ESP, uintptr_t(scratch + 64));
    game::draw_miss_frame(cpu);
}

void file_lines()
{
    for (auto lines : {game::frame_reads_lines, game::tiles_ahead_lines,
                       game::sprites_ahead_lines, game::sprite_headers_lines, game::draw_miss_lines})
        for (const auto &line : lines()) std::puts(line.c_str());
}
}

extern "C" int RedArchive(const char *path)
{
    const char *suffix = std::strrchr(path, '.');
    if (!suffix || strcasecmp(suffix, ".mpq")) return -1;
    LightLock_Lock(&archives);
    const int id = rt::pf_register(path);
    LightLock_Unlock(&archives);
    return id;
}

// Zero means the entire request was served, including advancing a
// synchronous handle. Positional reads never change its file offset.
extern "C" unsigned long long RedReadStart(int id, int fd, long long pos, void *out, unsigned n)
{
    if (id < 0 || pos < 0 || !n) return 1;
    auto *dst = static_cast<uint8_t *>(out);
    if ((rt::pf_serve(id, pos, dst, n) || rt::keep_serve(id, pos, dst, n)) &&
        (fd < 0 || lseek(fd, pos + n, SEEK_SET) == pos + n)) return 0;
    return rt::read_clock_us();
}

extern "C" void RedReadEnd(int id, long long pos, void *out, unsigned n, unsigned long long start)
{
    if (pos < 0 || !n) return;
    rt::sd_model_wait(start, n);
    if (rt::on_frame_thread()) frame_read_us += rt::read_clock_us() - start;
    if (rt::keep_wanted(id, pos, n)) rt::keep_put(id, pos, static_cast<uint8_t *>(out), n);
}

extern "C" void RedFrameRead(void *file, void *out, unsigned n)
{
    if (!rt::on_frame_thread()) return;
    red::Frame frame;
    frame.cpu.set_reg(d2rt::R_EBP, 0);
    frame.stack[2] = uintptr_t(file);
    frame.stack[3] = uintptr_t(out);
    frame.stack[4] = n;
    frame.invoke("FrameRead");
}

extern "C" int RedHeader(char *name, void *record)
{
    red::Frame frame;
    frame.cpu.set_reg(d2rt::R_ECX, uintptr_t(name));
    frame.cpu.set_reg(d2rt::R_EDX, uintptr_t(record));
    return frame.invoke("SpriteHeader");
}

extern "C" int RedMiss(void *desc, unsigned site, unsigned mode)
{
    red::Frame frame;
    frame.cpu.set_reg(d2rt::R_ESI, uintptr_t(desc));
    // The caller's return address and its parent's second argument.
    frame.cpu.set_reg(d2rt::R_EBP, uintptr_t(frame.stack));
    frame.stack[0] = uintptr_t(frame.stack + 4);
    frame.stack[1] = site;
    frame.stack[7] = mode;
    return frame.invoke("SpriteMiss");
}
