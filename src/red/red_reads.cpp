// The register and caller values the shared natives see at their AOT sites.
#include "red/red_reads.h"
#include "red/red_native.h"
#include <cstring>

extern "C" unsigned RedSound(const char *site, void *record, unsigned value)
{
    red::Frame frame;
    auto &cpu = frame.cpu;
    cpu.set_reg(d2rt::R_ECX, value); // scan tick
    cpu.set_reg(d2rt::R_EAX, uintptr_t(record));
    cpu.set_reg(d2rt::R_ESI, !std::strcmp(site, "SoundBusy") ? value : uintptr_t(record));
    cpu.set_reg(d2rt::R_EDI, 1);
    // Only the scan asks with respect-recency set. The play path alone
    // completes a load synchronously. SoundAsked and SoundLoaded distinguish
    // those callers by [ebp+4] and the first stack argument respectively.
    cpu.set_reg(d2rt::R_EBP, uintptr_t(frame.stack));
    frame.stack[1] = value ? 0x482bd8 : 0;
    frame.stack[1] = !std::strcmp(site, "SoundLoaded") && value ? 0x4829de : frame.stack[1];
    return frame.invoke(site);
}

#include "game/storm_reads.h"
#include "runtime/guest_scratch.h"
#include <atomic>

namespace {
// Storm serializes the decisions under its lock. The worker clears its
// flag outside that lock, before running completion callbacks.
std::atomic<bool> reading{false};
uint32_t snapshot;
bool direct;
}

uint32_t wx86_scratch_alloc(uint32_t bytes)
{
    // StormDirectRead's one permanent word. Keep it outside the image
    // address range reserved for red's global mappings.
    static auto *word = new uint32_t{};
    if (bytes != sizeof(*word) || snapshot) return 0;
    return snapshot = uintptr_t(word);
}

namespace red {
void install_reads(d2rt::Cpu &cpu, bool enabled, bool sounds, uint32_t rate)
{
    game::set_storm_sound_first(sounds);
    game::install_storm_read_priority(cpu);
    game::set_storm_read_rate(cpu, rate);
    direct = enabled && game::install_storm_direct_reads(cpu);
}
}

extern "C" void RedReading(bool active) { reading.store(active); }

extern "C" bool RedQueue(void *archive, void *overlapped)
{
    if (!direct) {
        uint32_t type;
        std::memcpy(&type, static_cast<char *>(archive) + 0x110, sizeof type);
        return type != 0;
    }
    *reinterpret_cast<uint32_t *>(snapshot) = reading.load();
    red::Frame frame;
    frame.cpu.set_reg(d2rt::R_EDX, uintptr_t(archive));
    frame.cpu.set_reg(d2rt::R_EBP, uintptr_t(frame.stack));
    frame.stack[6] = uintptr_t(overlapped);
    frame.invoke("StormDirectRead");
    return frame.cpu.reg(d2rt::R_ECX);
}

extern "C" unsigned RedDeadline(void *file, void *overlapped)
{
    red::Frame frame;
    frame.cpu.set_reg(d2rt::R_EBX, uintptr_t(file));
    frame.cpu.set_reg(d2rt::R_EBP, uintptr_t(frame.stack));
    frame.stack[6] = uintptr_t(overlapped);
    return frame.invoke("StormDeadline");
}

extern "C" unsigned RedRate()
{
    red::Frame frame;
    return frame.invoke("StormRate", {game::kStormReadRate});
}
